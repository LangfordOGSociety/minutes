"""The live transcriber's decision to stop, without loading a model.

Import transcribe only once the scan tests have pointed RECORDINGS at a temp dir.
A module-level import would lock the default /recordings path in first.
"""
import unittest


class FinishTail(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from transcribe import finish_tail
        cls.finish = staticmethod(finish_tail)

    def test_a_short_closed_remainder_is_the_end(self):
        self.assertEqual(self.finish(10.0, 10.4, True), (10.4, True))

    def test_a_second_or_more_is_still_a_chunk(self):
        self.assertIsNone(self.finish(10.0, 12.0, True))

    def test_an_open_part_is_not_closed_out(self):
        self.assertIsNone(self.finish(10.0, 10.4, False))


if __name__ == "__main__":
    unittest.main()
