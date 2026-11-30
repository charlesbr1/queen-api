"""Phone normalization and word ownership, independent of acoustic inference."""

import re
import json
from pathlib import Path
import unicodedata
import warnings

_DIGIT_READINGS = json.loads((Path(__file__).parent / "../dist/speech-digit-readings.json").read_text())


def source_word_key(value: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKC", value).casefold()
                   if c.isalnum() or unicodedata.category(c).startswith("M"))


def recover_source_word_spans(text: str, words: list[str]) -> list[dict]:
    """Recover exact source spelling, or refuse the entire projection.

    Offsets are Unicode code points, not audio time. Punctuation within a word
    is retained (e.g. Qwen's veuxtu maps to veux-tu). Number expansion or a
    substituted/missing word cannot be guessed from this sequential mapping.
    """
    normalized, offsets = "", []
    start = 0
    while start < len(text):
        end = start + 1
        while end < len(text) and unicodedata.category(text[end]).startswith("M"):
            end += 1
        value = source_word_key(text[start:end])
        normalized += value
        offsets.extend([(start, end)] * len(value))
        start = end
    cursor, spans = 0, []
    for word in words:
        label = source_word_key(word)
        if not label or normalized[cursor:cursor + len(label)] != label:
            raise ValueError("Source spelling mismatch: " + word)
        begin = offsets[cursor][0]
        cursor += len(label)
        end = offsets[cursor - 1][1]
        if spans and begin < spans[-1]["endOffset"]:
            raise ValueError("Source normalization crosses a word boundary")
        spans.append(dict(alignedLabel=word, startOffset=begin, endOffset=end,
                          sourceText=text[begin:end]))
    if cursor != len(normalized):
        raise ValueError("Incomplete source spelling coverage")
    return spans


def french_verbal_as_indexes(text: str, spans: list[dict]) -> list[int]:
    """Only contiguous tu + whitespace + as has the proven verbal reading."""
    return [index for index, span in enumerate(spans) if index
            and source_word_key(span["sourceText"]) == "as"
            and source_word_key(spans[index - 1]["sourceText"]) == "tu"
            and text[spans[index - 1]["endOffset"]:span["startOffset"]].isspace()]


def phonemizer_text(text: str, language: str = "French") -> str:
    """Present Unicode numerals/compatibility letters in readable form.

    Keep the caller's original transcript and word labels outside the G2P
    boundary. eSpeak otherwise silently drops Arabic-Indic decimal digits.
    """
    normalized = []
    for character in text:
        if character.isdecimal():
            normalized.append(str(unicodedata.decimal(character)))
        elif unicodedata.category(character) == "Nl" and unicodedata.numeric(character, -1.0).is_integer():
            normalized.append(str(int(unicodedata.numeric(character))))
        else:
            normalized.append(character)
    value = unicodedata.normalize("NFKC", "".join(normalized))
    return re.sub(r"[0-9]{10,}", lambda match: " ".join(_DIGIT_READINGS[language][int(digit)] for digit in match[0]), value)


def phone_key(phone: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", phone)
                   if not unicodedata.combining(c) and c not in "ˈˌːˑ͜͡")


def contextual_word_phones(isolated: list[list[str]], contextual: list[list[str]]) -> list[list[str]]:
    """Align phone edits, not separator counts; retain every contextual phone.

    eSpeak may merge 'I am' and expand '21' simultaneously. Identical group
    counts therefore provide no evidence of word ownership. A monotone edit
    path against each word's isolated phones also retains reduced vowels.
    """
    source = [(phone_key(phone), word) for word, phones in enumerate(isolated) for phone in phones]
    target = [phone for group in contextual for phone in group]
    if not source or not target:
        return [list(word) for word in isolated]
    keys = [phone_key(phone) for phone in target]
    columns = len(target) + 1
    previous = [2 * j for j in range(columns)]
    directions = [bytearray([2] * columns)]
    for i, (phone, _) in enumerate(source, 1):
        current = [2 * i] + [0] * len(target)
        direction = bytearray(columns)
        direction[0] = 1
        for j, other in enumerate(keys, 1):
            # Prefer a substitution to deleting one word and inserting its
            # reduced vowel into a neighbour. Exact matches remain strongest.
            choices = (previous[j - 1] + (0 if phone == other else 3),
                       previous[j] + 2, current[j - 1] + 2)
            best = min(range(3), key=choices.__getitem__)
            current[j] = choices[best]
            direction[j] = best
        directions.append(direction)
        previous = current
    owners = [0] * len(target)
    i, j = len(source), len(target)
    while i or j:
        direction = directions[i][j]
        if i and j and direction == 0:
            owners[j - 1] = source[i - 1][1]
            i -= 1
            j -= 1
        elif i and (not j or direction == 1):
            i -= 1
        else:
            owners[j - 1] = source[max(0, i - 1)][1]
            j -= 1
    result: list[list[str]] = [[] for _ in isolated]
    for phone, owner in zip(target, owners, strict=True):
        result[owner].append(phone)
    # A wholly elided/unknown word has no contextual pronunciation to place.
    # Limit the isolated form to that word; never reset the rest of a phrase.
    return [phones or list(isolated[i]) for i, phones in enumerate(result)]


def adapt_portuguese_phones(words: list[str], pronunciations: list[list[str]]) -> list[list[str]]:
    result = []
    for word, phones in zip(words, pronunciations, strict=True):
        lexeme = "".join(c for c in unicodedata.normalize("NFC", word).lower() if c.isalpha())
        # The installed pt-br dictionary incorrectly appends a bilabial /m/
        # to the nasal ending of pôr and its compounds. Keep the actual nasal
        # vowel/glide and all genuine /m/ elsewhere, including before /p b/.
        if lexeme.endswith("põem") and len(phones) >= 3 and phones[-1] == "m" and "̃" in "".join(phones[-3:-1]):
            phones = phones[:-1]
        result.append(list(phones))
    return result


ACOUSTIC_ALIASES = {
    "g": "ɡ", "ɱ": "m", "ʀ": "ʁ", "ɥ": "w", "ɦ": "h", "ɻ": "ɹ",
    "ɽ": "ɾ", "ɰ": "w", "ɞ": "ɜ", "ʏ": "y", "ɶ": "œ", "ʍ": "w",
    "ɮ": "l", "ʙ": "b", "ɓ": "b", "ɗ": "d", "ɠ": "ɡ", "ʄ": "ɟ",
    "ʛ": "ɡ", "ɢ": "ɡ", "ʜ": "ħ", "ʢ": "ʕ", "ʡ": "ʔ",
    "ǀ": "t", "ǁ": "l", "ǃ": "t", "ǂ": "k",
}


def acoustic_candidate(symbol: str, vocabulary: dict[str, int]) -> str | None:
    unstressed = symbol.replace("ˈ", "").replace("ˌ", "")
    for value in (unstressed, unicodedata.normalize("NFD", unstressed), unicodedata.normalize("NFC", unstressed), phone_key(unstressed)):
        # Preserve the model's established aliases before trying new variants.
        candidate = (ACOUSTIC_ALIASES.get(value, value) if value in ("g", "ɱ", "ʀ", "ɥ")
                     else value if value in vocabulary else ACOUSTIC_ALIASES.get(value, value))
        if candidate in vocabulary and candidate not in ("<pad>", "<s>", "</s>", "<unk>"):
            return candidate
    return None


def acoustic_phone_parts(symbol: str, vocabulary: dict[str, int]) -> list[str]:
    if acoustic_candidate(symbol, vocabulary) is not None:
        return [symbol]
    bare = re.sub(r"[ʰʱˠˤˀʼ˞ᵝ˥˦˧˨˩]", "", phone_key(symbol)).replace("ʷ", "w").replace("ʲ", "j")
    result = []
    while bare:
        for length in range(len(bare), 0, -1):
            part = bare[:length]
            if acoustic_candidate(part, vocabulary) is not None:
                result.append(part)
                bare = bare[length:]
                break
        else:
            # A provider extension cannot make an otherwise valid utterance
            # unavailable. Do not manufacture a bilabial closure as a proxy.
            warnings.warn(f"Acoustic approximation for external phone {symbol!r}", RuntimeWarning)
            return [symbol]
    return result or [symbol]
