"""The live transcriber's decision to stop, without loading a model."""
import unittest

from transcribe import finish_tail


class FinishTail(unittest.TestCase):
    def test_a_short_closed_remainder_is_the_end(self):
        self.assertEqual(finish_tail(10.0, 10.4, True), (10.4, True))

    def test_a_second_or_more_is_still_a_chunk(self):
        self.assertIsNone(finish_tail(10.0, 12.0, True))

    def test_an_open_part_is_not_closed_out(self):
        self.assertIsNone(finish_tail(10.0, 10.4, False))


if __name__ == "__main__":
    unittest.main()
