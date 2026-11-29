# Architecture review

28 Nov 2026. The public request path is in good shape at a few thousand meetings. The limits that show up next are disk, Ceph metadata on the main thread, and one GPU doing both transcription and the quality ladder.

Read with `docs/scaling.md`. That note is the measured request path. This one is what that measurement does not cover.

| | figure | source |
|---|---|---|
| warm public listing at 3000 meetings | 1-5 ms | `test/scale.test.ts`, local disk |
| full public-model rebuild | ~50 ms | same test, local disk |
| 3000 meetings of 2 hours | ~4 TB with parts pruned, ~6 TB with parts kept | extrapolated, see below |
| GPU backfill of that set | ~25 days of encode, then ~11 days of transcription | published speeds, no contention |

The scale test seeds 3000 folders and times the web server on a laptop disk. Production media is a Ceph volume, and `listRecordings`, the encoder and the transcriber all stat that volume on a timer. Those Ceph numbers are not in the test. Measure them before treating 50 ms as the production cost.

## Where the bytes go

Estimated terabytes for 3000 meetings of two hours, scaled from the 24 Nov 2026 council file in `docs/streaming-quality.md` (46 min, 309 MB, about 0.9 Mbps at 1080p, about 400 MB/hour). Ladder sizes use the encoder targets in `renditions.ts`: 350 kbps at 720p, scaled by the square of height. Audio on the copies is extra and small. Raw parts are assumed the same size as the original.

| kept file | TB for 3000 meetings |
|---|---|
| original 1080p | 2.4 |
| 720p copy | 0.9 |
| 480p copy | 0.4 |
| 360p copy | 0.23 |
| raw parts, if kept | 2.4 |

A 2.5 Mbps Granicus import is larger. A short committee is smaller. GPU days assume about 30x realtime for VAAPI encode and about 23x for transcription, and that the two never overlap.

## What already holds

The work in `docs/scaling.md` is the right shape and it is tested. Snapshots keep the recordings list and the public model until a meeting, a capture, a write, or five seconds pass. Folder reads are remembered by mtime. The scheduler indexes jobs by meeting and by folder instead of scanning. Admin lists are SQL with a limit. Search indexing yields the event loop in 40 ms slices while it is actually writing. Renditions are off the web pod (`RENDITIONS=off`) and onto the GPU worker. Public JSON has no join link, and a test greps for that. One process owns `minutes.db`; capture children write only their own manifest. Those choices should stay.

At a few thousand meetings the in-memory job list is noise (kilobytes each), and filtering the public list in memory is noise too. SQLite FTS5 at about a million passages is a normal size. None of that needs a new database or a second web tier yet.

## Findings

### Do next

**Disk, `recordings/`.** A finished capture is never deleted. `KEEP_PARTS_DAYS` defaults off, so raw MKV parts stay beside the MP4. The original plus the 720p, 480p and 360p copies all stay. From the sample above, a 2-hour meeting is about 0.8 GB original, about 0.5 GB of ladder copies, and another 0.8 GB of parts until someone turns pruning on. Ceph only grows.

Turn on part pruning for finished stitches whose length and size match the manifest. Decide a retention rule for failed attempts (`slug-2`, `slug-3`) and for the original once the ladder exists. The player still offers Original, so dropping it is a product choice.

**`serve.ts` snapshot, every 5 s.** `listRecordings` walks the volume with `readdirSync` and three `statSync` calls per folder, on the HTTP thread. The public model is rebuilt from that, from every meeting row (including the secret link and the documents JSON), and from every stored document copy. A warm listing is 1-5 ms once the snapshot is built. The rebuild cost on CephFS is unmeasured. A multi-second stall every five seconds would freeze Range playback for everyone, because the server is one thread.

Measure one full `listRecordings` on the Ceph volume before redesigning it. Then stop polling: keep the mtime signature, and refresh a folder when its mtime moves or on a watcher event. Rebuild stage only for meetings whose live or upcoming boundary falls inside the next window, so the clock does not expire the whole model.

**`encoder.ts` and `transcribe.py`.** The web server caches folder reads. The other two processes do not. The encoder, every 120 s, reads every manifest, readdirs every folder, and stats every video. The transcriber, every 60 s, reads every manifest and status file, oldest first. At a few thousand folders that is a second metadata storm on the same Ceph volume, from the GPU node, overlapping the web server's scan.

Give both workers the same signature the web server uses (folder mtime, manifest mtime, status mtime) and skip unchanged folders. A small queue table written when a stitch or a status file finishes would remove the scan as the work queue.

### Soon

**k3s-07, one GPU.** WhisperX and the VAAPI encoder are both pinned to the Radeon on k3s-07 (`deploy/k8s/minutes.yaml`), with no shared queue. Three rungs of a 2-hour file are about 12 minutes at ~30x. Transcription of the same file is about 5 minutes at ~23x. A backfill of 3000 two-hour meetings is on the order of 25 days of encode plus 11 days of transcription if they never overlap, and longer when they do. The encoder takes newest first. The transcriber takes oldest first, so a historical import sits in front of tonight's transcript.

One worker queue with an explicit priority: a meeting that ended today before any archive import. Run encode and transcription so they do not both own the GPU. Surface the backlog on the admin overview (counts, oldest waiting, GPU busy).

**`search.ts`.** Visibility is decided in process, then every eligible meeting id is sent as JSON into `meeting_id IN (json_each(?))`, plus a `count(*)`. That hides a meeting immediately, and a few thousand ids are cheap. The cliff is a common word across a few million passages (a 2-hour transcript is several hundred passages; 3000 of them are on the order of a million rows) while the id list is rebuilt on every query. Steady-state sync also stats every transcript in one turn: the 40 ms budget applies only after a file is actually reindexed.

Store listed, body, source and start on `transcript_index`, maintained when a meeting is hidden, shown or edited, and filter there. Yield the stat loop the same way the reindex loop yields.

**One pod, `node:http`, `/media`.** One process owns SQLite, the scheduler, feeds, the document browser, the Zoom session check, alerts, and every video byte. Jobs and the public model live in that process. A second web pod cannot serve `/media` correctly while stage and the file list are derived in memory, and it must not open `minutes.db` for writes. Playback is unthrottled and comes off Ceph through Node. Token downloads are throttled. A CDN and storage tiers were left out of the modularization plan on purpose.

Put immutable renditions and posters behind a cache with a long max-age. The file name changes only when the copy is replaced, so a short revalidation is enough. Leave the SQLite owner as one pod. Split a read-only media pod only after the file list is durable.

### Later

**`Meetings.list()` inside the snapshot.** Every public rebuild loads every meeting column, secret link included, and `copiesAll()` loads every stored document row. At a few thousand meetings the memory is small (megabytes). It becomes awkward once document JSON and the FTS index share the same database file as the hot path, and the backup is a `VACUUM` of all of it, transcript text included.

Select the public columns only for the snapshot. Keep links in `get()` for the scheduler. A separate SQLite file for `transcript_search` would keep the nightly backup of `minutes.db` to the operational data.

**`serve.ts`.** The composition root is about 1600 lines: routing, snapshots, and every background pass. `docs/modularization-plan.md` (24 Nov) still describes a `zoom-capture` namespace and a Teams platform, and it predates search, alerts, renditions and the document mirror. That drift makes the next cache change easy to get wrong. It is not a throughput problem today.

Extract the timers (search, transcripts, thumbs, renditions, parts, audio) into one pass that shares a single folder scan. Update the plan so it matches the code, or drop the stale sections.

**`sitemap.xml` and `/api/recordings`.** The sitemap is built from the full public model on every request, capped at 40,000 URLs, with a one-hour client cache and no server cache. `/api/recordings` returns every public recording. Both are fine at 3000 and both become large responses before they become slow queries.

Cache the sitemap on the snapshot. Page `/api/recordings` the way the admin lists already are.

## Order of work

1. **Measure the volume.** Time one `listRecordings` and one encoder scan against the Ceph mount at today's folder count, and again with a copy of the scale-test tree if the live set is still small. That number decides whether the five-second snapshot is urgent.
2. **One scan, three readers.** Share the mtime signature with the encoder and the transcriber. Point the background timers in `serve.ts` at the snapshot instead of calling `listRecordings` on their own (transcript history, operator messages, thumbnails, audio deletion).
3. **Stop keeping every byte.** Enable `KEEP_PARTS_DAYS` for stitches whose length and size match the manifest. Add a visible backlog for encode and transcription, newest finished meeting first, so an archive import cannot sit in front of tonight.
4. **Then the query shape.** Denormalize search visibility. Cache the sitemap on the snapshot. A CDN in front of `/media` matters once more than a handful of people watch at once. A second web pod does not, until the file list lives somewhere other than this process.

Sources: `src/serve.ts`, `src/recordings.ts`, `src/search.ts`, `src/jobs.ts`, `src/meetings.ts`, `src/encoder.ts`, `src/renditions.ts`, `transcriber/transcribe.py`, `deploy/k8s/minutes.yaml`, `docs/scaling.md`, `docs/streaming-quality.md`, `test/scale.test.ts`.

## Status

Worked through on 28 Nov 2026.

**Done**
- One scan, three readers: the encoder's `Scanner` (`src/encoder.ts`) and the transcriber's `pending()` skip a folder whose folder, manifest and status mtimes are unchanged, without reading it. Locally, for 1000 folders, an encoder pass went from about 43 ms to about 5 ms. The transcriber's `live_candidates()` no longer stats every folder on each poll. `transcriber/test_scan.py` covers it and runs in CI.
- The timers in `serve.ts` (transcript history, operator messages, posters, copies, audio) read the snapshot instead of scanning on their own.
- The snapshot lasts `max(5 s, 20 x the last rebuild)`, so a slow volume costs about 5% of the time at any size.
- The transcriber is newest first and asks again after each transcript. The encoder was already newest first.
- Public `/media` sends validators (304) and `public, max-age=3600` for videos, copies and posters. Transcripts and the admin's media stay `no-cache`.
- The sitemap is built once per snapshot; `/api/recordings` pages with `?limit=` and `X-Total-Count`.
- The admin overview shows the backlog (`/api/admin/backlog`).
- `KEEP_PARTS_DAYS=14` is in `deploy/k8s/minutes.yaml`.

- Ceph measured (28 Nov 2026, web pod, the `backups` CephFS volume, 1000 folders of 11 files each): `listRecordings` cold 2.8 s, warm (3 stats a folder) 47-126 ms; one `stat` per folder 12 ms; encoder `scan()` 150-220 ms without memory, 171 ms cold. The laptop's disk did the same cold read in about 120 ms, so CephFS is about 20x slower for reading and about 10x for stats. The design holds: a quiet pass costs a few stats, never the 2.8 s read, and the snapshot lifetime (20 x rebuild) keeps a 3 s rebuild to about one in 20 seconds. Creating and removing the 11,000 test files took 18 s and 46 s: writes and deletes are the slow part, so retention passes stay hourly and small.
- Search visibility is stored on the index rows (migration 19: `listed`, `body`, `source`, `start_at` on `transcript_index`). `Search.setListing` is called with the public model when it was rebuilt and writes only what changed; `Search.searchListed` joins on it. A search no longer sends the list of eligible meeting ids (thousands of them at scale). A hidden meeting is unlisted at the next search.
- The snapshot's meetings carry no join link or feed id (`link` is blanked after the public model reads it), so nothing later in a request can leak one.
- The GPU is shared in order: the transcriber touches `<recordings>/.transcriber-busy` while it makes a final transcript; the encoder skips recordings older than 36 hours while that mark is under ten minutes old (tonight's meeting is still encoded). Transcripts first, copies fill the gaps, no coordination service.
- Failed attempts: `KEEP_FAILED_DAYS=30` (set in `deploy/k8s/minutes.yaml`) removes the folder of a failed, interrupted or stopped attempt with no stitched video when it recorded under 1 MB or another attempt of the meeting succeeded. Real parts with no good sibling are kept. Audited as `recording.failed.prune`.
- The periodic passes moved out of `serve.ts` into `src/background.ts` (`startBackground`), and `docs/modularization-plan.md` is brought up to date.

**Decided, not built**
- Originals stay. The Original choice and the Video download are part of the product, so nothing deletes a recording's original once copies exist.
- A CDN in front of `/media` is infrastructure, not code. The headers (ETag, Last-Modified, `public, max-age=3600` for videos, copies and posters) are ready for one. Transcripts and anything with a session stay `no-cache`.
