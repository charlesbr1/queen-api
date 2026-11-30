"""Caption decoding must finish, remain bounded and preserve the instruction."""
import sys, unittest
from pathlib import Path
from unittest.mock import Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from flux3_mlx_prompt import greedy_tokens, finish_caption, MAX_CAPTION_CHARS

class GreedyCaption(unittest.TestCase):
    def test_greedy_sequence_stops_exactly_at_eos(self):
        first=Mock(return_value=10);advance=Mock(side_effect=[20,99]);progress=[]
        self.assertEqual(greedy_tokens(first,advance,[99],maximum=4,progress=progress.append),[10,20,99])
        first.assert_called_once_with();self.assertEqual([c.args for c in advance.call_args_list],[(10,),(20,)])
        self.assertEqual(progress,[1,2,3])
    def test_exhaustion_never_returns_a_partial_caption(self):
        first=Mock(return_value=10);advance=Mock(return_value=20)
        with self.assertRaisesRegex(ValueError,'token budget'):greedy_tokens(first,advance,[99],maximum=3)
        self.assertEqual(advance.call_count,2)
    def test_invalid_budget_and_stop_tokens_fail_before_model_calls(self):
        first=Mock();advance=Mock()
        for maximum,eos in [(0,[99]),(3585,[99]),(True,[99]),(3,[]),(3,[True])]:
            with self.assertRaises(ValueError):greedy_tokens(first,advance,eos,maximum=maximum)
        first.assert_not_called();advance.assert_not_called()
    def test_first_pass_error_does_not_claim_completed_progress(self):
        progress=Mock();advance=Mock()
        with self.assertRaises(RuntimeError):greedy_tokens(Mock(side_effect=RuntimeError('forward failed')),advance,[99],progress=progress)
        progress.assert_not_called();advance.assert_not_called()
    def test_caption_contract_rejects_truncation_empty_and_excessive_text(self):
        decode=Mock(return_value=' A complete scene. ')
        self.assertEqual(finish_caption([10,99],[99],decode),'A complete scene.')
        for tokens in [[],[10]]:
            with self.assertRaisesRegex(ValueError,'token budget'):finish_caption(tokens,[99],decode)
        for text in [' ', 'x'*(MAX_CAPTION_CHARS+1)]:
            with self.assertRaisesRegex(ValueError,'caption'):finish_caption([10,99],[99],lambda _:text)

if __name__=='__main__':unittest.main()
