#!/usr/bin/env python3
"""Local word and phone alignment service used by the Queens demo."""

from __future__ import annotations

import argparse
import json
import math
import warnings
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Lock
from typing import Any

import numpy as np
import soundfile as sf
import torch
from espeakng_loader import get_data_path, get_library_path
from mlx_audio.stt import load
from phonemizer.backend import EspeakBackend
from phonemizer.backend.espeak.wrapper import EspeakWrapper
from phonemizer.separator import Separator
from scipy.signal import resample_poly
from transformers import (
    Wav2Vec2FeatureExtractor,
    Wav2Vec2ForCTC,
    Wav2Vec2PhonemeCTCTokenizer,
)
from queens_pronunciation import (
    acoustic_candidate, acoustic_phone_parts, adapt_portuguese_phones,
    contextual_word_phones,
    phonemizer_text,
    recover_source_word_spans, french_verbal_as_indexes,
)


SPEECH_SAMPLE_RATE = 16_000
SPEECH_LANGUAGES = {"French": "fr-fr", "English": "en-us", "Portuguese": "pt-br", "Spanish": "es-419", "Italian": "it", "German": "de"}
# Contextual additions are retained unless the acoustic path favours their
# omission by more than 20:1. Phones from the isolated word are never optional.
OPTIONAL_PHONE_OMISSION_LOG_ODDS = math.log(20.0)
PRONUNCIATION_EXCEPTIONS = {
    "naruto": ["n", "a", "ʁ", "u", "t", "o"],
    # Exact name profile. The client spelling alias vès-père is readable
    # provenance, but eSpeak drops /s/ when that alias is submitted literally.
    "vesper": ["v", "ɛ", "s", "p", "ɛ", "ʁ"],
}
VISUALLY_EQUIVALENT_ACOUSTIC_SYMBOLS = (
    # These sets map to one pose each in french-pronunciation.ts.
    frozenset((
        "o", "ɔ", "ɔ̃", "u", "ʊ", "oʊ", "əʊ", "aʊ", "ʊə",
    )),
    frozenset(("y", "ø", "œ", "œ̃")),
)


class PhoneAligner:
    def __init__(self, model_name: str, model_revision: str) -> None:
        self.model_name = model_name
        self.model_revision = model_revision
        self.feature_extractor = Wav2Vec2FeatureExtractor.from_pretrained(
            model_name,
            revision=model_revision,
        )
        tokenizer = Wav2Vec2PhonemeCTCTokenizer.from_pretrained(
            model_name,
            revision=model_revision,
        )
        self.vocabulary = tokenizer.get_vocab()
        self.model = Wav2Vec2ForCTC.from_pretrained(
            model_name,
            revision=model_revision,
        ).eval()
        self.blank_id = self._ctc_blank_id(tokenizer, self.model.config)
        self.device = torch.device(
            "mps" if torch.backends.mps.is_available() else "cpu",
        )
        self.model.to(self.device)

    @staticmethod
    def _ctc_blank_id(tokenizer: Any, model_config: Any) -> int:
        tokenizer_id = tokenizer.pad_token_id
        model_id = model_config.pad_token_id
        if not isinstance(model_id, int) or model_id < 0:
            raise ValueError("phoneme model must expose a CTC blank/pad token")
        if tokenizer_id != model_id:
            raise ValueError(
                "phoneme tokenizer and model disagree on the CTC blank/pad token",
            )
        return model_id

    def align(
        self,
        audio_path: Path,
        pronunciations: list[list[str]],
        optional_phone_positions: list[tuple[int, int]] | None = None,
        language: str = "French",
    ) -> list[list[dict[str, Any]]]:
        pronunciations, optional_phone_positions = self._supported_pronunciations(
            pronunciations, optional_phone_positions or [],
        )
        audio = self._read_audio(audio_path)
        inputs = self.feature_extractor(
            audio,
            sampling_rate=SPEECH_SAMPLE_RATE,
            return_tensors="pt",
        )
        with torch.inference_mode():
            logits = self.model(
                inputs.input_values.to(self.device),
            ).logits[0]
            log_probabilities = logits.log_softmax(dim=-1).cpu().numpy()
        resolved_pronunciations, target, states = self._resolve_optional_phones(
            log_probabilities,
            pronunciations,
            optional_phone_positions or [],
        )
        symbols = [
            symbol
            for word in resolved_pronunciations
            for symbol in word
        ]
        acoustic_symbols = [self._acoustic_symbol(symbol) for symbol in symbols]
        aligned = self._phone_emissions(
            symbols,
            acoustic_symbols,
            target,
            states,
            log_probabilities,
            len(audio),
            use_visual_equivalents=language == "French",
        )
        return self._group_by_word(aligned, resolved_pronunciations)

    def _resolve_optional_phones(
        self,
        log_probabilities: np.ndarray,
        pronunciations: list[list[str]],
        optional_phone_positions: list[tuple[int, int]],
    ) -> tuple[list[list[str]], np.ndarray, np.ndarray]:
        resolved = [list(word) for word in pronunciations]
        target = self._target_ids(resolved)
        states = self._forced_ctc_path(
            log_probabilities,
            target,
            self.blank_id,
        )
        score = self._ctc_path_score(
            log_probabilities,
            target,
            states,
            self.blank_id,
        )

        positions = sorted(set(optional_phone_positions), reverse=True)
        for word_index, phone_index in positions:
            if (
                word_index < 0
                or word_index >= len(resolved)
                or phone_index < 0
                or phone_index >= len(resolved[word_index])
            ):
                raise ValueError("optional phone position is outside its pronunciation")
            candidate = [list(word) for word in resolved]
            del candidate[word_index][phone_index]
            if not candidate[word_index]:
                raise ValueError("an optional phone cannot empty a word pronunciation")
            candidate_target = self._target_ids(candidate)
            candidate_states = self._forced_ctc_path(
                log_probabilities,
                candidate_target,
                self.blank_id,
            )
            candidate_score = self._ctc_path_score(
                log_probabilities,
                candidate_target,
                candidate_states,
                self.blank_id,
            )
            if candidate_score - score <= OPTIONAL_PHONE_OMISSION_LOG_ODDS:
                continue
            resolved = candidate
            target = candidate_target
            states = candidate_states
            score = candidate_score

        return resolved, target, states

    def _target_ids(self, pronunciations: list[list[str]]) -> np.ndarray:
        symbols = [symbol for word in pronunciations for symbol in word]
        if not symbols:
            raise ValueError("phonetic transcript must not be empty")
        return np.asarray(
            [
                self.vocabulary[self._acoustic_symbol(symbol)]
                for symbol in symbols
            ],
            dtype=np.int32,
        )

    def _supported_pronunciations(self, pronunciations, optional_positions):
        optional = set(optional_positions)
        expanded, expanded_optional = [], []
        for word_index, word in enumerate(pronunciations):
            phones = []
            for phone_index, symbol in enumerate(word):
                parts = acoustic_phone_parts(symbol, self.vocabulary)
                if (word_index, phone_index) in optional:
                    expanded_optional.extend((word_index, len(phones) + i) for i in range(len(parts)))
                phones.extend(parts)
            expanded.append(phones)
        return expanded, expanded_optional

    def _acoustic_symbol(self, symbol: str) -> str:
        candidate = acoustic_candidate(symbol, self.vocabulary) or "ə"
        if candidate not in self.vocabulary:
            raise ValueError("acoustic target must be normalized before alignment")
        return candidate

    @staticmethod
    def _read_audio(path: Path) -> np.ndarray:
        audio, sample_rate = sf.read(path, dtype="float32", always_2d=True)
        mono = audio.mean(axis=1)
        if sample_rate != SPEECH_SAMPLE_RATE:
            divisor = math.gcd(sample_rate, SPEECH_SAMPLE_RATE)
            mono = resample_poly(
                mono,
                SPEECH_SAMPLE_RATE // divisor,
                sample_rate // divisor,
            ).astype(np.float32, copy=False)
        if mono.size == 0 or not np.isfinite(mono).all():
            raise ValueError("audio must contain finite samples")
        return np.ascontiguousarray(mono, dtype=np.float32)

    @staticmethod
    def _forced_ctc_path(
        log_probabilities: np.ndarray,
        target: np.ndarray,
        blank_id: int = 0,
    ) -> np.ndarray:
        frame_count = int(log_probabilities.shape[0])
        state_count = 2 * int(target.size) + 1
        minimum_frames = int(target.size) + int(np.sum(target[1:] == target[:-1]))
        if frame_count < minimum_frames:
            raise ValueError("audio is too short for the expected phone sequence")

        negative_infinity = np.float32(-np.inf)
        previous = np.full(state_count, negative_infinity, dtype=np.float32)
        predecessors = np.zeros((frame_count, state_count), dtype=np.uint8)
        if blank_id < 0 or blank_id >= log_probabilities.shape[1]:
            raise ValueError("CTC blank id is outside the acoustic vocabulary")
        if np.any(target == blank_id):
            raise ValueError("CTC phone targets must not contain the blank id")
        previous[0] = log_probabilities[0, blank_id]
        previous[1] = log_probabilities[0, target[0]]

        for frame in range(1, frame_count):
            current = np.full(state_count, negative_infinity, dtype=np.float32)
            for state in range(state_count):
                best_score = previous[state]
                predecessor_delta = 0
                if state > 0 and previous[state - 1] > best_score:
                    best_score = previous[state - 1]
                    predecessor_delta = 1
                if (
                    state > 1
                    and state & 1
                    and target[state // 2] != target[state // 2 - 1]
                    and previous[state - 2] > best_score
                ):
                    best_score = previous[state - 2]
                    predecessor_delta = 2
                label = blank_id if (state & 1) == 0 else target[state // 2]
                current[state] = best_score + log_probabilities[frame, label]
                predecessors[frame, state] = predecessor_delta
            previous = current

        state = state_count - 1
        if previous[state - 1] > previous[state]:
            state -= 1
        if not np.isfinite(previous[state]):
            raise ValueError("no finite CTC path covers every expected phone")
        states = np.empty(frame_count, dtype=np.int32)
        for frame in range(frame_count - 1, -1, -1):
            states[frame] = state
            state -= int(predecessors[frame, state])
        return states

    @staticmethod
    def _ctc_path_score(
        log_probabilities: np.ndarray,
        target: np.ndarray,
        states: np.ndarray,
        blank_id: int = 0,
    ) -> float:
        labels = np.full(states.size, blank_id, dtype=np.int32)
        phone_frames = (states & 1) == 1
        labels[phone_frames] = target[states[phone_frames] // 2]
        return float(np.sum(
            log_probabilities[np.arange(states.size), labels],
            dtype=np.float64,
        ))

    def _phone_emissions(
        self,
        symbols: list[str],
        acoustic_symbols: list[str],
        target: np.ndarray,
        states: np.ndarray,
        log_probabilities: np.ndarray,
        audio_sample_count: int,
        use_visual_equivalents: bool = True,
    ) -> list[dict[str, Any]]:
        frame_count = int(log_probabilities.shape[0])
        aligned: list[dict[str, Any]] = []
        for index, symbol in enumerate(symbols):
            frames = np.flatnonzero(states == 2 * index + 1)
            if frames.size == 0:
                raise RuntimeError(f"CTC path omitted phone {index}:{symbol}")
            start_frame = int(frames[0])
            end_frame = int(frames[-1]) + 1
            start_sample = round(start_frame * audio_sample_count / frame_count)
            end_sample = max(
                start_sample + 1,
                round(end_frame * audio_sample_count / frame_count),
            )
            confidence_ids = PhoneAligner._visually_equivalent_ids(
                acoustic_symbols[index],
                target[index],
                self.vocabulary,
            ) if use_visual_equivalents else np.asarray([target[index]], dtype=np.int32)
            confidence = float(np.exp(np.logaddexp.reduce(
                log_probabilities[np.ix_(frames, confidence_ids)],
                axis=1,
            ).mean()))
            if acoustic_candidate(symbol, self.vocabulary) is None:
                confidence = 0.0
            aligned.append({
                "symbol": symbol,
                "acoustic_symbol": acoustic_symbols[index],
                "start_sample": start_sample,
                "end_sample": min(audio_sample_count, end_sample),
                "confidence": max(0.0, min(1.0, confidence)),
            })
        return aligned

    @staticmethod
    def _visually_equivalent_ids(
        acoustic_symbol: str,
        target_id: int,
        vocabulary: dict[str, int],
    ) -> np.ndarray:
        group = next(
            (
                symbols
                for symbols in VISUALLY_EQUIVALENT_ACOUSTIC_SYMBOLS
                if acoustic_symbol in symbols
            ),
            None,
        )
        if group is None:
            return np.asarray([target_id], dtype=np.int32)
        return np.asarray(
            sorted({
                vocabulary[symbol]
                for symbol in group
                if symbol in vocabulary
            }),
            dtype=np.int32,
        )

    @staticmethod
    def _group_by_word(
        aligned: list[dict[str, Any]],
        pronunciations: list[list[str]],
    ) -> list[list[dict[str, Any]]]:
        grouped: list[list[dict[str, Any]]] = []
        cursor = 0
        for pronunciation in pronunciations:
            word: list[dict[str, Any]] = []
            for _ in pronunciation:
                phone = aligned[cursor]
                cursor += 1
                start = int(phone["start_sample"])
                end = int(phone["end_sample"])
                word.append({
                    "symbol": phone["symbol"],
                    "start": start / SPEECH_SAMPLE_RATE,
                    "end": end / SPEECH_SAMPLE_RATE,
                    "confidence": phone["confidence"],
                })
            grouped.append(word)
        if cursor != len(aligned):
            raise RuntimeError("phone grouping did not consume the complete CTC path")
        return grouped


class AlignerService:
    def __init__(
        self,
        model_name: str,
        model_revision: str,
        phoneme_model_name: str,
        phoneme_model_revision: str,
    ) -> None:
        self.model_name = model_name
        self.model_revision = model_revision
        EspeakWrapper.set_library(get_library_path())
        EspeakWrapper.set_data_path(get_data_path())
        self.model = load(model_name, revision=model_revision)
        self.phone_aligner = PhoneAligner(
            phoneme_model_name,
            phoneme_model_revision,
        )
        self.phonemizers: dict[str, EspeakBackend] = {}
        self.phone_separator = Separator(phone=" ", word="|", syllable="")
        self.lock = Lock()

    def _phonemizer_for(self, language: str) -> EspeakBackend:
        if language not in SPEECH_LANGUAGES:
            raise ValueError("unsupported speech language; expected " + ", ".join(SPEECH_LANGUAGES))
        if language not in self.phonemizers:
            self.phonemizers[language] = EspeakBackend(
                SPEECH_LANGUAGES[language],
                preserve_punctuation=language == "Spanish",
                with_stress=False,
                language_switch="remove-flags",
                words_mismatch="ignore",
            )
        return self.phonemizers[language]

    def align(self, audio_path: str, text: str, language: str) -> list[dict[str, Any]]:
        if language not in SPEECH_LANGUAGES:
            raise ValueError("unsupported speech language; expected " + ", ".join(SPEECH_LANGUAGES))
        path = Path(audio_path).resolve(strict=True)
        if not path.is_file():
            raise ValueError("audio_path must identify a file")
        if not text.strip():
            raise ValueError("text must not be empty")
        with self.lock:
            result = self.model.generate(
                audio=str(path),
                text=text,
                language=language,
            )
            pronunciations, optional_phone_positions = self._phonemize_words(
                text,
                [item.text for item in result],
                language,
            )
            aligned_phones = self.phone_aligner.align(
                path,
                pronunciations,
                optional_phone_positions,
                language=language,
            )
            pronunciations = [
                [phone["symbol"] for phone in word]
                for word in aligned_phones
            ]
            word_bounds = self._word_bounds_covering_phones(result, aligned_phones)
        return [
            {
                "text": item.text,
                "start": word_bounds[index][0],
                "end": word_bounds[index][1],
                **(
                    {"phonemes": pronunciations[index]}
                    if pronunciations[index]
                    else {}
                ),
                "phones": aligned_phones[index],
            }
            for index, item in enumerate(result)
        ]

    @staticmethod
    def _word_bounds_covering_phones(
        words: list[Any],
        aligned_phones: list[list[dict[str, Any]]],
    ) -> list[list[float]]:
        bounds = [
            [
                min(float(word.start_time), phones[0]["start"]),
                max(float(word.end_time), phones[-1]["end"]),
            ]
            for word, phones in zip(words, aligned_phones, strict=True)
        ]
        for index in range(len(bounds) - 1):
            if bounds[index][1] <= bounds[index + 1][0]:
                continue
            boundary = (
                aligned_phones[index][-1]["end"]
                + aligned_phones[index + 1][0]["start"]
            ) / 2
            bounds[index][1] = boundary
            bounds[index + 1][0] = boundary
        return bounds

    def _phonemize_words(
        self,
        text: str,
        aligned_words: list[str],
        language: str = "French",
    ) -> tuple[list[list[str]], list[tuple[int, int]]]:
        phonemizer = self._phonemizer_for(language)
        word_inputs = aligned_words
        spans = []
        diagnostic = {"sourceMapping": {"status": "not-applied", "language": language},
                      "adjustments": [], "groupCountFallback": False}
        self.last_g2p_diagnostics = diagnostic
        if language == "French":
            try:
                spans = recover_source_word_spans(text, aligned_words)
                word_inputs = [span["sourceText"] for span in spans]
                diagnostic["sourceMapping"] = {"status": "exact", "offsetUnits": "unicode-code-points", "spans": spans}
            except ValueError as error:
                # Keep the established isolated-label path for Qwen number
                # expansion; do not invent a source span or contextual rule.
                diagnostic["sourceMapping"] = {"status": "fallback-aligned-labels", "reason": str(error), "spans": None}
                warnings.warn("French G2P source mapping fallback: " + str(error), RuntimeWarning)
        separate = phonemizer.phonemize(
            [phonemizer_text(word, language) for word in word_inputs],
            separator=self.phone_separator,
            strip=True,
            njobs=1,
        )
        if language == "Spanish":
            from phonemizer.punctuation import Punctuation
            separate = Punctuation().remove(separate)
        mandatory = [
            self._phones(value.replace("|", " "))
            for value in separate
        ]
        if language == "French":
            mandatory = self._apply_pronunciation_exceptions(mandatory, aligned_words)
            for index in french_verbal_as_indexes(text, spans):
                mandatory[index] = ["a"]
                diagnostic["adjustments"].append({"wordIndex": index, "rule": "contiguous-tu-as-verbal-context"})
        if not mandatory or len(mandatory) != len(aligned_words) or not all(mandatory):
            raise ValueError("every aligned word must have a pronunciation")

        utterance = phonemizer.phonemize(
            [phonemizer_text(text, language)],
            separator=self.phone_separator,
            strip=True,
            njobs=1,
        )[0]
        if language == "Spanish":
            # Let punctuation delimit eSpeak's allophonic context, then remove
            # only the restored punctuation, never submit it as an IPA phone.
            from phonemizer.punctuation import Punctuation
            utterance = Punctuation().remove(utterance)
        contextual = [self._phones(value) for value in utterance.split("|")]
        if language in ("English", "Portuguese", "Spanish", "Italian", "German"):
            connected = contextual_word_phones(mandatory, contextual)
            if language == "Portuguese":
                connected = adapt_portuguese_phones(aligned_words, connected)
            return connected, []
        if len(contextual) != len(aligned_words) or not all(contextual):
            diagnostic["groupCountFallback"] = True
            return mandatory, []
        if language == "French":
            contextual = self._apply_pronunciation_exceptions(contextual, aligned_words)

        pronunciations: list[list[str]] = []
        optional_positions: list[tuple[int, int]] = []
        for word_index, (required, candidate) in enumerate(
            zip(mandatory, contextual, strict=True),
        ):
            merged, optional = self._contextual_phone_additions(
                required,
                candidate,
            )
            pronunciations.append(merged)
            optional_positions.extend(
                (word_index, phone_index)
                for phone_index in optional
            )
        return pronunciations, optional_positions

    @staticmethod
    def _contextual_phone_additions(
        mandatory: list[str],
        contextual: list[str],
    ) -> tuple[list[str], list[int]]:
        # Accept the contextual sequence only when its LCS contains the entire
        # isolated pronunciation. Unmatched contextual phones are then the only
        # candidates that acoustic evidence is allowed to remove.
        row_count = len(mandatory) + 1
        column_count = len(contextual) + 1
        lengths = [
            [0] * column_count
            for _ in range(row_count)
        ]
        for required_index in range(len(mandatory) - 1, -1, -1):
            for contextual_index in range(len(contextual) - 1, -1, -1):
                if mandatory[required_index] == contextual[contextual_index]:
                    lengths[required_index][contextual_index] = (
                        lengths[required_index + 1][contextual_index + 1] + 1
                    )
                else:
                    lengths[required_index][contextual_index] = max(
                        lengths[required_index + 1][contextual_index],
                        lengths[required_index][contextual_index + 1],
                    )
        if lengths[0][0] != len(mandatory):
            return list(mandatory), []

        matched_contextual: set[int] = set()
        required_index = 0
        contextual_index = 0
        while (
            required_index < len(mandatory)
            and contextual_index < len(contextual)
        ):
            if (
                contextual_index < len(contextual)
                and mandatory[required_index] == contextual[contextual_index]
                and lengths[required_index][contextual_index]
                    == lengths[required_index + 1][contextual_index + 1] + 1
            ):
                matched_contextual.add(contextual_index)
                required_index += 1
                contextual_index += 1
            else:
                contextual_index += 1
        if required_index != len(mandatory):
            raise RuntimeError("failed to recover a complete pronunciation subsequence")
        return list(contextual), [
            index
            for index in range(len(contextual))
            if index not in matched_contextual
        ]

    @staticmethod
    def _apply_pronunciation_exceptions(
        pronunciations: list[list[str]],
        aligned_words: list[str],
    ) -> list[list[str]]:
        return [
            PRONUNCIATION_EXCEPTIONS.get(
                "".join(character for character in word.casefold() if character.isalnum()),
                pronunciation,
            )
            for pronunciation, word in zip(pronunciations, aligned_words, strict=True)
        ]

    @staticmethod
    def _phones(value: str) -> list[str]:
        return [phone for phone in value.split() if phone]


def handler_for(service: AlignerService) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "QueensAligner/1"

        def do_GET(self) -> None:  # noqa: N802
            if self.path != "/health":
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            self._json(HTTPStatus.OK, {
                "ready": True,
                "languages": list(SPEECH_LANGUAGES),
                "word_model": service.model_name,
                "word_model_revision": service.model_revision,
                "phone_model": service.phone_aligner.model_name,
                "phone_model_revision": service.phone_aligner.model_revision,
            })

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/align":
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > 32_768:
                    raise ValueError("invalid request size")
                payload = json.loads(self.rfile.read(length))
                items = service.align(
                    str(payload["audio_path"]),
                    str(payload["text"]),
                    str(payload.get("language", "French")),
                )
                self._json(HTTPStatus.OK, {"items": items})
            except Exception as error:  # local developer service boundary
                self._json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": type(error).__name__, "message": str(error)},
                )

        def log_message(self, format: str, *args: object) -> None:
            print(f"[queens-aligner] {format % args}", flush=True)

        def _json(self, status: HTTPStatus, payload: object) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return Handler


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument(
        "--model",
        default="mlx-community/Qwen3-ForcedAligner-0.6B-8bit",
    )
    parser.add_argument("--model-revision", required=True)
    parser.add_argument(
        "--phoneme-model",
        default="facebook/wav2vec2-xlsr-53-espeak-cv-ft",
    )
    parser.add_argument("--phoneme-model-revision", required=True)
    options = parser.parse_args()
    service = AlignerService(
        options.model,
        options.model_revision,
        options.phoneme_model,
        options.phoneme_model_revision,
    )
    # MLX command buffers are thread-affine. A single-request server keeps
    # model creation and inference on the same thread; the explicit service
    # lock remains documentation of the one-inference-at-a-time contract.
    server = HTTPServer(
        (options.host, options.port),
        handler_for(service),
    )
    try:
        server.serve_forever(poll_interval=0.1)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
