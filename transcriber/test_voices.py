"""Voice requests ("Teach voice"): a clip in, an embedding or a reason out.

    python3 -m unittest discover -s transcriber -p 'test_*.py'

Only the standard library: the pyannote pipeline and the audio read are replaced.
"""
import json
import os
import tempfile
import unittest
from pathlib import Path

os.environ.setdefault("RECORDINGS", tempfile.mkdtemp(prefix="minutes-voices-"))
import transcribe  # noqa: E402  (after RECORDINGS is set; another test file may have imported it first)

ROOT = str(transcribe.ROOT)


class Row:
    def __init__(self, speaker, start, end):
        self.speaker, self.start, self.end = speaker, start, end


class Diar:
    def __init__(self, rows):
        self.rows = rows

    def itertuples(self):
        return iter(self.rows)


def request(vid, **kw):
    todo = Path(ROOT) / ".voices" / "todo"
    todo.mkdir(parents=True, exist_ok=True)
    (todo / f"{vid}.json").write_text(json.dumps({"id": vid, "slug": "saanich-x", "start": 10, "end": 40, **kw}))


class Voices(unittest.TestCase):
    def setUp(self):
        d = Path(ROOT) / "saanich-x"
        d.mkdir(exist_ok=True)
        (d / "manifest.json").write_text(json.dumps({"output": "saanich-x.mp4"}))
        (d / "saanich-x.mp4").write_text("x")
        for sub in ("todo", "done", "failed"):
            p = Path(ROOT) / ".voices" / sub
            if p.is_dir():
                for f in p.iterdir():
                    f.unlink()
        self.asked = []
        transcribe.part_audio = lambda f, start=0.0, dur=None: self.asked.append((start, dur)) or [0.0] * 16000 * 30
        self.pipe = lambda audio, **kw: (Diar([Row("SPEAKER_00", 0.0, 24.0)]), {"SPEAKER_00": [0.1, 0.2, 0.3]})
        transcribe.diarizer = lambda: self.pipe

    def result(self, sub, vid):
        return json.loads((Path(ROOT) / ".voices" / sub / f"{vid}.json").read_text())

    def test_a_clip_becomes_an_embedding_and_the_request_is_consumed(self):
        request("a1")
        self.assertTrue(transcribe.voice_step())
        self.assertEqual(self.result("done", "a1"), {"id": "a1", "embedding": [0.1, 0.2, 0.3], "speech_s": 24.0})
        self.assertEqual(self.asked, [(10.0, 30.0)])
        self.assertFalse((Path(ROOT) / ".voices" / "todo" / "a1.json").exists())
        self.assertFalse(transcribe.voice_step())

    def test_why_it_failed_is_written_for_the_admin(self):
        request("short")
        self.pipe = lambda audio, **kw: (Diar([Row("SPEAKER_00", 0.0, 1.0)]), {"SPEAKER_00": [1.0]})
        transcribe.diarizer = lambda: self.pipe
        transcribe.voice_step()
        self.assertIn("only 1.0 s of speech", self.result("failed", "short")["error"])
        request("silent")
        self.pipe = lambda audio, **kw: (Diar([]), {})
        transcribe.diarizer = lambda: self.pipe
        transcribe.voice_step()
        self.assertIn("no speech", self.result("failed", "silent")["error"])
        request("gone", slug="nothing-here")
        transcribe.voice_step()
        self.assertIn("no video", self.result("failed", "gone")["error"])
        request("far", start=10, end=200)
        transcribe.voice_step()
        self.assertIn("not a clip", self.result("failed", "far")["error"])
        request("up", slug="../etc")
        transcribe.voice_step()
        self.assertIn("not a clip", self.result("failed", "up")["error"])

    def test_no_separation_available_is_a_reason_not_a_crash(self):
        request("nopipe")
        transcribe.diarizer = lambda: "unavailable: no token"
        transcribe.voice_step()
        self.assertIn("unavailable: no token", self.result("failed", "nopipe")["error"])

    def test_a_bad_id_is_dropped(self):
        todo = Path(ROOT) / ".voices" / "todo"
        todo.mkdir(parents=True, exist_ok=True)
        (todo / "weird.json").write_text(json.dumps({"id": "../x", "slug": "saanich-x", "start": 1, "end": 9}))
        transcribe.voice_step()
        self.assertFalse((todo / "weird.json").exists())
        self.assertFalse((Path(ROOT) / ".voices" / "done").exists() and any((Path(ROOT) / ".voices" / "done").iterdir()))


if __name__ == "__main__":
    unittest.main()
