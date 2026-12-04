"""Whisper's loops on applause: runs of identical segments and one phrase repeated inside a segment.

    python3 -m unittest discover -s transcriber -p 'test_*.py'
"""
import importlib.util
import os
import tempfile
import unittest
from pathlib import Path

# Its own copy of the module: test_scan sets RECORDINGS before importing the shared one, and import order must not matter.
os.environ.setdefault("RECORDINGS", tempfile.mkdtemp(prefix="minutes-repeats-"))
_spec = importlib.util.spec_from_file_location("transcribe_repeats", Path(__file__).with_name("transcribe.py"))
transcribe = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(transcribe)


def seg(t, start, text):
    return {"start": float(start), "end": start + 0.4, "text": text}


class Repeats(unittest.TestCase):
    def test_a_long_run_keeps_only_its_first(self):
        segs = [seg(0, 0, "Welcome."), *[seg(0, 2 + i * 0.5, " Mayor Goodmanson.") for i in range(40)], seg(0, 30, "Thank you.")]
        kept, dropped = transcribe.drop_repeats(segs)
        self.assertEqual([s["text"].strip() for s in kept], ["Welcome.", "Mayor Goodmanson.", "Thank you."])
        self.assertEqual(len(dropped), 39)

    def test_a_short_run_of_real_repeats_stays(self):
        # Three councillors reading one oath, a speaker thanking someone three times.
        segs = [seg(0, i * 5, "I do solemnly affirm that I will faithfully perform my duties.") for i in range(3)]
        kept, dropped = transcribe.drop_repeats(segs)
        self.assertEqual(len(kept), 3)
        self.assertEqual(dropped, [])
        kept, _ = transcribe.drop_repeats([seg(0, i, "Thank you.") for i in range(4)])
        self.assertEqual(len(kept), 4)

    def test_case_and_punctuation_do_not_hide_a_run(self):
        segs = [seg(0, i, t) for i, t in enumerate(["Maybe it's in one.", "maybe its in one", "Maybe it's in one!", "Maybe it's in one.", "MAYBE ITS IN ONE."])]
        kept, dropped = transcribe.drop_repeats(segs)
        self.assertEqual((len(kept), len(dropped)), (1, 4))

    def test_a_segment_that_is_one_phrase_looped(self):
        loop = "Mayor, " * 60
        self.assertTrue(transcribe.loops_inside(loop))
        self.assertTrue(transcribe.loops_inside("you know what I mean " * 12))
        self.assertTrue(transcribe.loops_inside("yeah yeah yeah yeah yeah yeah yeah yeah yeah yeah"))
        self.assertFalse(transcribe.loops_inside("Thank you, thank you very much, thank you all for coming tonight."))
        self.assertFalse(transcribe.loops_inside("no no no"))
        self.assertFalse(transcribe.loops_inside("I think we should go. I think we should go. Yes."))
        kept, dropped = transcribe.drop_repeats([seg(0, 0, "Before."), seg(0, 1, loop), seg(0, 2, "After.")])
        self.assertEqual([s["text"] for s in kept], ["Before.", "After."])
        self.assertEqual(len(dropped), 1)

    def test_ordinary_speech_is_untouched(self):
        text = "We will also work toward the final build-out of Starlight Stadium. " * 1
        segs = [seg(0, i * 4, f"{text} Item {i}.") for i in range(20)]
        kept, dropped = transcribe.drop_repeats(segs)
        self.assertEqual((len(kept), dropped), (20, []))

    def test_an_empty_segment_is_not_a_run(self):
        kept, dropped = transcribe.drop_repeats([seg(0, i, "") for i in range(8)])
        self.assertEqual((len(kept), dropped), (8, []))


if __name__ == "__main__":
    unittest.main()
