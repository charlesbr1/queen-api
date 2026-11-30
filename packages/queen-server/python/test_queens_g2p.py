"""Run real ESpeak tests offline without loading the word/acoustic models."""
import __future__
import ast
import copy
import json
import os
from pathlib import Path
import warnings

from queens_pronunciation import (
    phonemizer_text, contextual_word_phones, adapt_portuguese_phones,
    recover_source_word_spans, french_verbal_as_indexes,
)


def make_probe():
    from espeakng_loader import get_library_path, get_data_path
    from phonemizer.backend import EspeakBackend
    from phonemizer.backend.espeak.wrapper import EspeakWrapper
    from phonemizer.separator import Separator
    EspeakWrapper.set_library(get_library_path())
    EspeakWrapper.set_data_path(get_data_path())
    source = Path(__file__).with_name('queens_forced_aligner_server.py')
    tree = ast.parse(source.read_text())
    constants = {node.targets[0].id: ast.literal_eval(node.value) for node in tree.body
                 if isinstance(node, ast.Assign) and len(node.targets) == 1
                 and isinstance(node.targets[0], ast.Name)
                 and node.targets[0].id in ('SPEECH_LANGUAGES', 'PRONUNCIATION_EXCEPTIONS')}
    original = next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == 'AlignerService')
    names = {'_phonemizer_for', '_phonemize_words', '_contextual_phone_additions', '_apply_pronunciation_exceptions', '_phones'}
    service = ast.ClassDef(name='G2POnlyService', bases=[], keywords=[],
        body=[copy.deepcopy(node) for node in original.body if isinstance(node, ast.FunctionDef) and node.name in names], decorator_list=[])
    module = ast.fix_missing_locations(ast.Module(body=[service], type_ignores=[]))
    namespace = dict(constants, EspeakBackend=EspeakBackend, phonemizer_text=phonemizer_text,
        contextual_word_phones=contextual_word_phones, adapt_portuguese_phones=adapt_portuguese_phones,
        recover_source_word_spans=recover_source_word_spans, french_verbal_as_indexes=french_verbal_as_indexes, warnings=warnings)
    exec(compile(module, str(source), 'exec', flags=__future__.annotations.compiler_flag), namespace)
    probe = namespace['G2POnlyService']()
    probe.phonemizers = {}
    probe.phone_separator = Separator(phone=' ', word='|', syllable='')
    return probe


def run():
    assert os.environ.get('HF_HUB_OFFLINE') == os.environ.get('TRANSFORMERS_OFFLINE') == '1'
    probe, cases = make_probe(), []

    def equal(a, b):
        assert a == b, (a, b)

    def check(name, function):
        try:
            function()
            cases.append(dict(name=name, passed=True))
        except Exception as error:
            cases.append(dict(name=name, passed=False, error=repr(error)))

    def phones(text, words):
        return probe._phonemize_words(text, words)[0]

    def refused(text, words):
        try:
            recover_source_word_spans(text, words)
        except ValueError:
            return
        raise AssertionError('Unmatched source accepted')

    check('restored-ascii-hyphen', lambda: equal(phones('veux-tu', ['veuxtu']), [['v', 'ø', 't', 'y']]))
    check('restored-nonbreaking-hyphen', lambda: equal(phones('veux‑tu', ['veuxtu']), [['v', 'ø', 't', 'y']]))
    check('preserves-aligned-label', lambda: equal(recover_source_word_spans('veux-tu', ['veuxtu']), [dict(alignedLabel='veuxtu', startOffset=0, endOffset=7, sourceText='veux-tu')]))
    check('curly-apostrophe', lambda: equal(recover_source_word_spans('Tu n’as rien.', ['Tu', 'nas', 'rien'])[1]['sourceText'], 'n’as'))
    check('decomposed-accent', lambda: equal(recover_source_word_spans('Le\u0301a a', ['Léa', 'a'])[0]['sourceText'], 'Le\u0301a'))
    check('reject-substituted-word', lambda: refused('Tu as', ['Tu', 'avais']))
    check('reject-missing-word', lambda: refused('Tu as été', ['Tu', 'as']))
    check('reject-normalization-split', lambda: refused('ﬁ', ['f', 'i']))
    check('verbal-as-z-is-optional', lambda: equal(probe._phonemize_words('Tu as été.', ['Tu', 'as', 'été']), ([['t', 'y'], ['a', 'z'], ['e', 't', 'e']], [(1, 1)])))
    check('noun-as-keeps-s', lambda: equal(phones('un as de pique', ['un', 'as', 'de', 'pique'])[1], ['a', 's']))
    check('verb-and-noun', lambda: equal(phones('Tu as un as.', ['Tu', 'as', 'un', 'as'])[1::2], [['a', 'z'], ['a', 's']]))
    check('verbal-rule-no-punctuation-crossing', lambda: equal(phones('Tu. As de pique.', ['Tu', 'As', 'de', 'pique'])[1], ['a', 's']))
    check('as-tu-hyphen', lambda: equal(phones('As-tu été là ?', ['Astu', 'été', 'là'])[0], ['a', 't', 'y']))
    vesper = ['v', 'ɛ', 's', 'p', 'ɛ', 'ʁ']
    check('exact-vesper-profile', lambda: equal(phones('Vesper', ['Vesper']), [vesper]))
    check('vesper-casefold', lambda: equal(phones('VESPER', ['VESPER']), [vesper]))
    check('vesper-suffix-not-an-exception', lambda: equal(probe._apply_pronunciation_exceptions([['x']], ['Vespers']), [['x']]))
    check('naruto-exception-preserved', lambda: equal(phones('Naruto', ['Naruto']), [['n', 'a', 'ʁ', 'u', 't', 'o']]))
    check('existing-lcs-guard', lambda: equal(probe._contextual_phone_additions(['a', 's'], ['a', 'z']), (['a', 's'], [])))

    def fallback():
        with warnings.catch_warnings(record=True) as emitted:
            warnings.simplefilter('always')
            phones('21 ans', ['vingt', 'et', 'un', 'ans'])
        diagnostic = probe.last_g2p_diagnostics
        equal(diagnostic['sourceMapping']['status'], 'fallback-aligned-labels')
        equal(diagnostic['sourceMapping']['spans'], None)
        assert any('source mapping fallback' in str(row.message) for row in emitted)
        equal(diagnostic['adjustments'], [])
    check('number-expansion-explicit-fallback-no-guessed-spans', fallback)

    baseline = os.environ.get('QUEEN_G2P_BASELINE')
    if baseline:
        def corpus():
            from hashlib import sha256
            rows = json.loads(Path(baseline).read_text())['regression']
            equal(len(rows), 22)
            for row in rows:
                parent = row['sourceAlignment']
                raw = Path(parent['path']).read_bytes()
                equal(sha256(raw).hexdigest(), parent['sha256'])
                alignment = json.loads(raw)
                words = [word['text'] for word in alignment['words']]
                spans = row['candidate']['sourceSpans']
                # Original transcript is retrieved from the same immutable catalogue.
                inventory = json.loads((Path(baseline).parents[2] / 'diction-context-coverage.json').read_text())
                text = next(p['transcript'] for p in inventory['phrases'] if p['id'] == row['phraseId'])
                actual, optional = probe._phonemize_words(text, words)
                equal(actual, row['candidate']['planned'])
                equal([list(x) for x in optional], row['candidate']['optional'])
                equal(probe.last_g2p_diagnostics['sourceMapping']['spans'], spans)
        check('canonical22-match-reviewed-candidate-only-three-words-change', corpus)
    result = dict(total=len(cases), passed=sum(c['passed'] for c in cases), failed=sum(not c['passed'] for c in cases), cases=cases, acousticModelLoaded=False)
    print(json.dumps(result, ensure_ascii=False))
    return bool(result['failed'])


if __name__ == '__main__':
    raise SystemExit(run())
