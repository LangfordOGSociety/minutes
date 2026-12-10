# Voiceprints: naming the main speakers of each council

Goal: the people who speak at every meeting (mayor, councillors, staff) are named in the transcript without an admin typing
"Speaker 4 = Councillor Lee" each time. It is built up over time by the admins, a little at each meeting.

## What exists (built)

**Teach voice** (`src/voices.ts`, `transcriber/transcribe.py` `voice_step`, the speakers pane on `/admin`):

1. A roster per municipality (`scope` = a feed's slug prefix, "saanich"): people and their samples.
2. A sample is a stretch of a past recording where one person speaks. An admin gives it one of two ways:
   - **Teach this voice**: on a voice in the speakers pane, type the name and press the button. The voice's longest
     uninterrupted turns (up to three, 6 to 40 s each, `bestTurns`) become samples.
   - **A time range** ("12:30" to "13:10", or seconds), for a voice the transcriber merged with another or split.
3. The server writes `<recordings>/.voices/todo/<id>.json`. The transcriber (it has pyannote and the GPU) cuts the clip,
   runs the diarization pipeline on it alone as one speaker (the same embedding model, the same way a transcript's own
   per-voice embeddings are made, so they are comparable) and writes `.voices/done/<id>.json` (the embedding) or
   `.voices/failed/<id>.json` (why: "only 1.0 s of speech"). Requests wait while a transcript is being made.
4. The server stores the embedding (`voice_samples`, migration 21) and matches on demand: each voice in a transcript's
   `<slug>.embeddings.json` is compared (cosine) with the average of every taught person of that recording's scope.
5. The speakers pane shows "Sounds like Mayor Smith (72%)" or "Might be ..." with a Use button. **A suggestion is never applied
   by itself**: names go on public transcripts only when an admin saves them, as before (`speaker-names.json`).
6. The roster lists each person's samples with how well each fits the others ("fits 91%"): a low one is a bad clip, remove it.

Limits and honest status:

- Thresholds (`VOICE_MATCH_MIN` 0.6 to suggest, `VOICE_MATCH_MARGIN` 0.06 ahead of the next person, nothing under 0.35 shown):
  measured on ONE meeting (Langford 2026-11-24, real pyannote on the GPU): four clips of three people matched their own voice in
  the transcript at 0.94-0.96 (two clips of one person: 0.93), and the 78 pairs of different voices in that transcript scored
  0.01-0.47 (median 0.16). One person on a room mic and on Zoom may score lower: check on more meetings before lowering the bar.
- Matching needs the transcript's `<slug>.embeddings.json`, which the transcriber started keeping with diarization. Older
  transcripts have none: "Transcribe again" makes it (the panel says so).
- Clips are only as good as their purity. Teaching from a voice the transcriber merged from two people teaches a blend:
  use the time range and remove weak samples.
- Short turns ("Aye", "Seconded") are the least reliable to match. Remote and in-room audio of one person sound different:
  teach both.

Private data: an embedding is a voice biometric of a named person. It lives in the database (so in its backups), never in a
public file, the public model, an API response or a file route (a test greps for it). The roster is admin only. Forgetting a
person deletes their samples. If councillors change, forget the old ones.

### Lines named one by one

A voice's name covers every line the transcriber gave that voice, which is wrong when diarization merged several people into one voice.
An admin can name a single line ("Just this line"); `speaker-lines.json` keeps those, and they win over the voice's name. They are the
only labels that count as evidence of who spoke: "Teach from these lines" in the speakers pane (`POST .../speakers/teach-lines`) learns a
person from the longest runs (5-40 s) of the lines named that, and "Teach this voice" skips lines named on their own. A voice's name, a
suggestion or an accepted public suggestion never trains anything.

For a person already taught in the municipality, naming a line also keeps that person's samples in step by itself: the line's run (5-40 s, neighbouring lines of the same name joined) is added as a sample marked `auto:lines`, and renaming or clearing the line removes it again. Samples taught by hand are never touched. A name nobody has been taught under only gets a note, so a typo can't create a person; use "Teach from these lines" to start one.

## Planned: names from the agenda

The agenda already feeds the transcriber's vocabulary (`src/agendavocab.ts`, `vocab_extra`). The same text can suggest names
for voices. Neither of these is built; both would only SUGGEST, like a voice match.

1. **Roster from agendas and minutes.** Titled names ("Mayor Dean Murdock", "Councillor Zac de Vries", "Moved by Councillor
   X, seconded by Councillor Y", an attendance list) are found by pattern in the agenda text the server already fetches.
   Counted over a municipality's recent meetings, the names that recur are the council. Shown as candidates under "Taught
   voices" (an "Add" button each) and in the speakers pane's name list, so a name is picked, not typed.
2. **Delegations.** An agenda lists delegations in order ("Delegation: Jane Smith, re Quadra Street"). A delegation's voice is
   one that speaks for a few minutes shortly after that item opens and is not in the roster. With item times (the
   transcript's chapter or a motion "that we hear the delegation" in the text) the first unknown voice after the item is
   probably her. Shown as "Possibly Jane Smith (delegation, item 4)" and never public until accepted. A delegate speaks once,
   so they are not taught as voiceprints: the name is attached to that recording only.

Why only suggestions: a wrong name on a public transcript is worse than "Speaker 7". Once matches prove reliable on real
meetings, an auto-accept above a high score (with a "named automatically" flag) is the next step.

## Not built yet

- Applying names automatically (above a calibrated score) instead of suggesting.
- The agenda suggestions above.
- Re-running names for a whole archive in one go (matching is on demand per recording, so opening a recording's Speakers
  panel is already the "re-run").
- Teaching from the transcript lines of the replay (click a line, pick a name); the speakers pane does it per voice.
