"""The transcriber's scan of the recordings volume (pending): newest first, unchanged folders skipped without being read.

    python3 -m unittest discover -s transcriber -p 'test_*.py'

Only the standard library: transcribe.py imports the models lazily.
"""
import json
import os
import tempfile
import time
import unittest
from pathlib import Path

ROOT = tempfile.mkdtemp(prefix="minutes-scan-")
os.environ["RECORDINGS"] = ROOT
import transcribe  # noqa: E402  (after RECORDINGS is set)


def recording(slug, age_s=0, output=True, status=None, outcome="ended"):
    d = Path(ROOT) / slug
    d.mkdir(exist_ok=True)
    (d / "manifest.json").write_text(json.dumps({"slug": slug, "outcome": outcome, "output": f"{slug}.mp4" if output else None}))
    t = time.time() - age_s
    os.utime(d / "manifest.json", (t, t))
    if output:
        (d / f"{slug}.mp4").write_text("x")
    if status is not None:
        (d / "transcript.status.json").write_text(json.dumps(status))
    return d


class Scan(unittest.TestCase):
    def setUp(self):
        for p in Path(ROOT).iterdir():
            if not p.is_dir():
                p.unlink()
                continue
            for f in p.iterdir():
                f.unlink()
            p.rmdir()
        transcribe._PENDING_SEEN.clear()

    def test_newest_first_and_only_what_needs_a_transcript(self):
        recording("old", age_s=5000)
        recording("new", age_s=10)
        recording("mid", age_s=500)
        d = recording("finished", age_s=100)
        (d / "transcript.status.json").write_text(json.dumps({"status": "done", "source_mtime": (d / "finished.mp4").stat().st_mtime}))
        recording("failed", status={"status": "failed"})
        recording("novideo", output=False)
        recording("live", outcome="pending")
        names = [p.name for p in transcribe.pending()]
        self.assertEqual([n for n in names if n in ("new", "mid", "old")], ["new", "mid", "old"])
        self.assertNotIn("finished", names)
        self.assertNotIn("failed", names)
        self.assertNotIn("novideo", names)
        self.assertNotIn("live", names)

    def test_a_folder_that_wants_nothing_is_not_read_again(self):
        d = recording("quiet", status={"status": "failed"})
        self.assertEqual(transcribe.pending(), [])
        calls = []
        real = transcribe.read_json
        transcribe.read_json = lambda p: (calls.append(p), real(p))[1]
        try:
            self.assertEqual(transcribe.pending(), [])
            self.assertEqual(calls, [], "an unchanged folder that wanted nothing was read again")
            # A change to it (the status file deleted: a retry) is seen.
            (d / "transcript.status.json").unlink()
            self.assertEqual([p.name for p in transcribe.pending()], ["quiet"])
            self.assertTrue(calls)
        finally:
            transcribe.read_json = real

    def test_new_and_vanished_folders(self):
        recording("a")
        self.assertEqual([p.name for p in transcribe.pending()], ["a"])
        recording("b")
        self.assertEqual({p.name for p in transcribe.pending()}, {"a", "b"})
        for f in (Path(ROOT) / "a").iterdir():
            f.unlink()
        (Path(ROOT) / "a").rmdir()
        self.assertEqual([p.name for p in transcribe.pending()], ["b"])
        self.assertNotIn("a", transcribe._PENDING_SEEN)

    def test_live_candidates_look_only_at_the_running_captures(self):
        transcribe.LIVE = True
        transcribe.active_captures = lambda: [{"slug": "now"}]
        d = recording("now", outcome="pending")
        m = json.loads((d / "manifest.json").read_text())
        m["parts"] = [{"index": 1, "file": "part_001.mkv"}]
        (d / "manifest.json").write_text(json.dumps(m))
        recording("other", outcome="pending")
        self.assertEqual([p.name for p in transcribe.live_candidates()], ["now"])


class Busy(unittest.TestCase):
    def test_a_running_transcript_marks_the_gpu_busy_and_finishing_clears_it(self):
        d = recording("tonight")
        transcribe.BUSY.unlink(missing_ok=True)
        transcribe.set_status(d, status="running", stage="transcribing", progress=5)
        self.assertEqual(json.loads(transcribe.BUSY.read_text())["slug"], "tonight")
        # Another recording finishing does not clear the mark of the one still running.
        other = recording("other")
        transcribe.set_status(other, status="done")
        self.assertTrue(transcribe.BUSY.exists())
        transcribe.set_status(d, status="done")
        self.assertFalse(transcribe.BUSY.exists())
        # Failing clears it too; a queued status (waiting for a capture) is not busy.
        transcribe.set_status(d, status="running")
        transcribe.set_status(d, status="failed", error="x")
        self.assertFalse(transcribe.BUSY.exists())
        transcribe.set_status(d, status="queued", stage="waiting for live captures")
        self.assertFalse(transcribe.BUSY.exists())


if __name__ == "__main__":
    unittest.main()
