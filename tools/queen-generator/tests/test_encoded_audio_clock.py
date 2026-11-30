import importlib.util
import pathlib
import tempfile
import unittest
from unittest.mock import patch
import numpy as np

file = pathlib.Path(__file__).resolve().parents[1] / 'lib/portrait-review/python/encoded_phone_occurrences.py'
spec = importlib.util.spec_from_file_location('encoded_occurrences', file)
qa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qa)


class AudioClockTests(unittest.TestCase):
    def test_requested_subset_keeps_exact_context_rows_and_refuses_missing_or_unknown(self):
        phrases = {'main': {}, 'supplement': {}}
        contexts = {'main:000': {'phraseId': 'main', 'time': [1, 2]},
                    'supplement:000': {'phraseId': 'supplement', 'time': [3, 4]}}
        selected = qa.requested_contexts(['main'], phrases, contexts)
        self.assertEqual(list(selected), ['main:000'])
        self.assertIs(selected['main:000'], contexts['main:000'])
        for ids, rows in [([], contexts), (['main', 'main'], contexts),
                (['unknown'], contexts), (['main', 'supplement'], selected),
                (['main'], {**contexts, 'unknown:000': {'phraseId': 'unknown'}})]:
            with self.assertRaises(ValueError):
                qa.requested_contexts(ids, phrases, rows)

    def test_capture_origin_changes_presentation_not_raw_lag(self):
        r = qa.presentation_audio_lag(92.5, 0, .041, 80)
        self.assertAlmostEqual(r['presentationAudioLagMs'], 133.5)
        self.assertAlmostEqual(r['presentationLagMinusRecordedOffsetMs'], 53.5)

    def test_common_origin_shift_cancels_and_negative_source_origin_is_valid(self):
        a = qa.presentation_audio_lag(90, -.0065, .04, 80)
        b = qa.presentation_audio_lag(90, 9.9935, 10.04, 80)
        self.assertAlmostEqual(a['presentationAudioLagMs'], 136.5)
        self.assertAlmostEqual(a['presentationAudioLagMs'], b['presentationAudioLagMs'])
        self.assertAlmostEqual(a['sourceBufferStartInCaptureMs'], 130)
        for value in [float('nan'), float('inf')]:
            with self.assertRaises(ValueError):
                qa.presentation_audio_lag(value, 0, 0, 80)

    def test_nonzero_source_pts_does_not_move_audiobuffer_schedule(self):
        r = qa.presentation_audio_lag(39, 10, .041, 80)
        self.assertEqual(r['sourceBufferStartInCaptureMs'], 80)
        self.assertEqual(r['presentationLagMinusRecordedOffsetMs'], 0)
        self.assertEqual(r['mediaToMediaAudioLagMs'], -9920)
        # A common media-origin shift preserves media displacement; changing
        # the recorder clock also requires shifting its declared buffer start.
        shifted = qa.presentation_audio_lag(39, 20, 10.041, 10080)
        self.assertAlmostEqual(shifted['mediaToMediaAudioLagMs'], r['mediaToMediaAudioLagMs'])
        self.assertAlmostEqual(shifted['presentationLagMinusRecordedOffsetMs'], 0)

    def test_decoded_clock_uses_frame_pts_not_stream_start(self):
        r = qa.audio_presentation_clock({'streams': [{'sample_rate': '48000', 'start_time': '0'}],
            'frames': [{'best_effort_timestamp_time': '.041', 'nb_samples': 2880},
                       {'best_effort_timestamp_time': '.102', 'nb_samples': 2880}]})
        self.assertEqual(r['firstDecodedPTSSeconds'], .041)
        self.assertAlmostEqual(r['maximumFrameGapErrorMs'], 1)
        self.assertEqual(r['decodedSamples'], 5760)
        for frames in [[], [{'nb_samples': 10}],
                [{'best_effort_timestamp_time': 'NaN', 'nb_samples': 10}],
                [{'best_effort_timestamp_time': '0', 'nb_samples': 0}],
                [{'best_effort_timestamp_time': '1', 'nb_samples': 10},
                 {'best_effort_timestamp_time': '0', 'nb_samples': 10}]]:
            with self.assertRaises((ValueError, KeyError)):
                qa.audio_presentation_clock({'streams': [{'sample_rate': 48000}], 'frames': frames})

    def test_audio_check_retains_warning_raw_lag_and_pcm_without_retiming(self):
        x = np.random.default_rng(42).normal(0, .1, 3200)
        y = np.concatenate([np.zeros(160), x, np.zeros(320)])
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(qa, 'decode_audio', side_effect=[(x, ''), (y, 'retained decoder warning')]), \
                patch.object(qa, 'probe_audio_clock', side_effect=[
                    {'firstDecodedPTSSeconds': 0}, {'firstDecodedPTSSeconds': .041}]):
            r = qa.audio_check('source', 'capture', 80, pathlib.Path(directory))
            self.assertEqual(r['audioLagMs'], 10)
            self.assertEqual(r['lagMinusRecordedOffsetMs'], -70)
            self.assertEqual(r['presentationAudioLagMs'], 51)
            self.assertEqual(r['presentationLagMinusRecordedOffsetMs'], -29)
            self.assertEqual(r['captureWarnings'], 'retained decoder warning')
            self.assertEqual(r['captureDecodedFrames'], len(y))
            self.assertEqual(r['overlapFraction'], 1)
            self.assertFalse(r['frameRetimingApplied'])

    def test_video_frame_selection_stays_on_declared_clock(self):
        occurrence = dict(id='p:000', occurrenceIndex=0, wordIndex=0, phoneIndexInWord=0,
            alignedWord='tu', phone={'symbol': 'y'}, time={'startSeconds': 1, 'endSeconds': 1.02},
            grapheme=None, graphemeUncertainty=None, context={}, articulation={})
        pts = [1.07, 1.09, 1.13, 1.15]
        nominal = qa.select_occurrence(occurrence, pts, .08)
        measured = qa.presentation_audio_lag(92.5, 0, .041, 80)
        self.assertEqual(nominal['selections'][1]['ptsSeconds'], 1.09)
        self.assertAlmostEqual(measured['presentationAudioLagMs'], 133.5)
        self.assertEqual(nominal['encodedPhoneInterval'], [1.08, 1.1])
        self.assertFalse(nominal['visualAccepted'])


if __name__ == '__main__':
    unittest.main()
