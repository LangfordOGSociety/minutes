#!/usr/bin/env node
/**
 * Fills a DEV data folder with fictional meetings so the UI has something to show: three
 * municipalities with badge colors, past meetings with a placeholder video, transcript and
 * poster, one waiting on its transcript, a cancelled one, one that was never recorded, a
 * YouTube-embedded one (sound only, deleted), upcoming ones with a Zoom link and a Teams link,
 * one waiting for review, and some "recent updates". Nothing here is real data.
 *
 *   npm run build
 *   CAPTURE_OUT=./data node dist/index.js serve ...   # once, so data/minutes.db exists; stop it
 *   node scripts/seed-dev.mjs                         # --out <folder> if it isn't ./data (CAPTURE_OUT is read too)
 *   node dist/index.js serve ...        # start it again: the scheduler reads the jobs at start
 *
 * Safe to run again: meetings whose slug exists are skipped. Needs ffmpeg; python3 with Pillow
 * draws the title cards (without it the videos are ffmpeg's test pattern).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const dist = (p) => new URL(`../dist/${p}`, import.meta.url).href;
const { openDb } = await import(dist("db.js"));
const { Meetings } = await import(dist("meetings.js"));
const { Feeds } = await import(dist("feeds/store.js"));
await import(dist("feeds/parsers/index.js"));
const { localDate, zonedTime } = await import(dist("feeds/time.js"));

const { values: v } = parseArgs({ options: { out: { type: "string" }, tz: { type: "string" } } });
const out = path.resolve(v.out ?? process.env.CAPTURE_OUT ?? "data");
const TZ = v.tz ?? "America/Vancouver";
if (!existsSync(path.join(out, "minutes.db"))) { console.error(`${out}/minutes.db isn't there: start the server once against this folder, stop it, and run this again.`); process.exit(1); }
const db = openDb(path.join(out, "minutes.db"));
const meetings = new Meetings(db);
const feeds = new Feeds(db);

// --- when -------------------------------------------------------------------
const DAY = 86_400_000;
function at(days, h = 17, m = 30) {
  const [y, mo, d] = localDate(new Date(Date.now() + days * DAY), TZ).split("-").map(Number);
  return zonedTime(TZ, y, mo, d, h, m).toISOString();
}
const ymd = (iso) => localDate(new Date(iso), TZ);

// --- the municipalities -----------------------------------------------------
const MUNI = {
  Langford: { name: "Langford Council", prefix: "langford", color: "#e08a00" },
  Saanich: { name: "Saanich Council", prefix: "saanich", color: "#1a7f5a" },
  Colwood: { name: "Colwood Council", prefix: "colwood", color: "#1311ca" },
};
const feedId = {};
for (const [k, m] of Object.entries(MUNI)) {
  const have = feeds.list().find((f) => f.name === m.name);
  feedId[k] = have ? have.id : feeds.create({ name: m.name, parser: "ical", config: { url: `https://example.invalid/${m.prefix}.ics` }, slugPrefix: m.prefix, policy: "list_only", enabled: false, color: m.color }).id;
}

// --- placeholder words ------------------------------------------------------
const LINES = [
  "Good evening everyone, and welcome to tonight's meeting. I'll call the meeting to order.",
  "We acknowledge that we are gathered on the traditional territory of the local First Nations.",
  "Is there a motion to adopt the agenda as circulated? Moved and seconded. All in favour?",
  "Thank you. The minutes of the previous meeting are before us. Are there any corrections?",
  "Staff, please introduce the first item: the draft budget for next year.",
  "The budget proposes a modest tax increase, with most of it going to road repairs and public safety.",
  "Councillor, you have a question on the parks and trails allocation?",
  "Yes, I'd like to know how much of the parks money is for the new playground and how much is maintenance.",
  "About sixty percent is maintenance. The playground is a separate grant we are applying for.",
  "Next is the rezoning application for the lot on the corner. This is a public hearing item.",
  "Staff recommend approval, subject to the zoning bylaw amendment and a traffic study.",
  "We've heard from neighbours worried about parking and traffic on the side street.",
  "The applicant has agreed to add six visitor stalls and a crosswalk.",
  "Is there anyone else in the chamber who wishes to speak to this application? Seeing none, I'll close the hearing.",
  "I move that the bylaw be given first, second and third reading.",
  "The housing report shows we are on track for the target, with two projects starting this spring.",
  "On the question of affordable housing, we're asking the province for more support.",
  "Our public works team has finished the drainage repairs on the main road ahead of schedule.",
  "A reminder that the next committee meeting is open to the public, in person or online.",
  "Are there any items from the public? Thank you for your comments tonight.",
  "I move that we receive the staff report for information. Carried.",
  "That concludes our business. Is there a motion to adjourn? Carried. Thank you all.",
];
const SPEAKERS = ["Speaker 1", "Speaker 2", "Speaker 3", "Speaker 4"];
const hms = (s) => new Date(s * 1000).toISOString().slice(11, 19);
const vtt = (t) => `${hms(t).slice(0)}.000`;

// --- the meetings -----------------------------------------------------------
const doc = (title, type) => ({ title, type, url: `https://example.org/docs/${encodeURIComponent(title.toLowerCase().replace(/\W+/g, "-"))}.pdf` });
const SEED = [
  // past, recorded, with a transcript (this one has a gap in the recording, so chapters)
  { muni: "Langford", title: "Council Meeting", body: "Council Meeting", days: -4, kind: "ready", chapters: true, hue: 28, docs: [doc("Agenda (PDF)", "Agenda"), doc("Agenda Cover Page (PDF)", "AgendaCover")] },
  { muni: "Langford", title: "Committee of the Whole", body: "Committee of the Whole", days: -11, kind: "ready", hue: 28, docs: [doc("Agenda (PDF)", "Agenda")] },
  { muni: "Saanich", title: "Council Meeting and In-camera Meeting Notice", body: "Council", days: -5, kind: "ready", hue: 150, docs: [doc("Agenda (PDF)", "Agenda"), doc("Minutes (PDF)", "Minutes")] },
  // the video is there, the transcript is being made
  { muni: "Saanich", title: "Advisory Design Panel", body: "Advisory Design Panel", days: -2, kind: "processing", hue: 150, docs: [doc("Agenda (PDF)", "Agenda")] },
  // the video is on YouTube: embedded, only the transcript is ours
  { muni: "Colwood", title: "Council", body: "Council", days: -6, kind: "youtube", hue: 235, youtube: "jNQXAC9IVRw", docs: [doc("Agenda (PDF)", "Agenda"), doc("Agenda Package (PDF)", "Agenda")] },
  { muni: "Colwood", title: "Capital West Accessibility Advisory Committee", body: "Capital West Accessibility Advisory Committee", days: -3, kind: "cancelled", docs: [] },
  { muni: "Langford", title: "Special Council Meeting", body: "Special Council Meeting", days: -14, kind: "notrecorded", docs: [doc("Agenda (PDF)", "Agenda")] },
  // upcoming
  { muni: "Langford", title: "Council Meeting", body: "Council Meeting", days: 10, kind: "upcoming-zoom", docs: [doc("Agenda (PDF)", "Agenda")] },
  { muni: "Saanich", title: "Committee of the Whole Meeting", body: "Committee of the Whole", days: 2, hour: 18, kind: "upcoming-teams", docs: [{ title: "Join on Microsoft Teams", type: "Join link", url: "https://teams.microsoft.com/meet/287377366632373?p=demo" }] },
  { muni: "Colwood", title: "Council", body: "Council", days: 16, hour: 18, minute: 30, kind: "upcoming-review", docs: [] },
];

for (const m of SEED) {
  m.start = at(m.days, m.hour ?? 17, m.minute ?? 30);
  m.date = ymd(m.start);
  m.slug = `${MUNI[m.muni].prefix}-${m.body.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}-${m.date}`;
}

// --- placeholder videos -----------------------------------------------------
const work = path.join(tmpdir(), `minutes-seed-${process.pid}`);
mkdirSync(work, { recursive: true });
const cards = SEED.filter((m) => ["ready", "processing"].includes(m.kind)).map((m) => ({ id: m.slug, title: m.title, sub: `${MUNI[m.muni].name} · ${m.date}`, hue: m.hue, png: path.join(work, `${m.slug}.png`), jpg: path.join(work, `${m.slug}.jpg`) }));

function drawCards(list) {
  const py = `
import json, sys, colorsys
from PIL import Image, ImageDraw, ImageFont
def font(size):
    for f in ["/System/Library/Fonts/Helvetica.ttc", "/System/Library/Fonts/Supplemental/Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]:
        try: return ImageFont.truetype(f, size)
        except Exception: pass
    return ImageFont.load_default()
for c in json.load(sys.stdin):
    r, g, b = [int(x * 255) for x in colorsys.hsv_to_rgb(c["hue"] / 360, 0.55, 0.42)]
    im = Image.new("RGB", (640, 360), (r, g, b)); d = ImageDraw.Draw(im)
    d.rectangle([0, 270, 640, 360], fill=(max(r - 30, 0), max(g - 30, 0), max(b - 30, 0)))
    d.text((32, 96), c["title"], font=font(34), fill="white")
    d.text((32, 150), c["sub"], font=font(20), fill=(235, 235, 235))
    d.text((32, 300), "Placeholder video", font=font(18), fill=(235, 235, 235))
    im.save(c["png"]); im.save(c["jpg"], quality=82)
`;
  const r = spawnSync("python3", ["-c", py], { input: JSON.stringify(list), encoding: "utf8" });
  return r.status === 0;
}
const haveCards = cards.length ? drawCards(cards) : false;
if (cards.length && !haveCards) console.warn("python3 + Pillow isn't available: the videos are ffmpeg's test pattern.");

function makeVideo(m, dir, secs) {
  const mp4 = path.join(dir, `${m.slug}.mp4`);
  const src = haveCards ? ["-loop", "1", "-framerate", "30", "-i", path.join(work, `${m.slug}.png`)] : ["-f", "lavfi", "-i", `testsrc2=size=640x360:rate=30,hue=h=${m.hue}`];
  const common = ["-v", "error", "-y", ...src, "-f", "lavfi", "-i", "color=c=white:s=20x20:r=30", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=44100",
    "-filter_complex", `[0:v][1:v]overlay=x='(W-w)*t/${secs}':y='H-h-14',format=yuv420p[v]`, "-map", "[v]", "-map", "2:a", "-t", String(secs)];
  const enc = ["-c:v", "libx264", "-preset", "veryfast", "-g", "60", "-c:a", "aac", "-b:a", "48k", "-movflags", "+faststart"];
  execFileSync("ffmpeg", [...common, ...enc, mp4]);
  // a smaller copy, so the Quality menu has something to offer (the source is 360p)
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", mp4, "-vf", "scale=-2:240", "-c:v", "libx264", "-preset", "veryfast", "-b:v", "120k", "-c:a", "copy", "-movflags", "+faststart", path.join(dir, `${m.slug}.240p.mp4`)]);
  if (haveCards) execFileSync("cp", [path.join(work, `${m.slug}.jpg`), path.join(dir, `${m.slug}.jpg`)]);
}

function transcript(m, dir, secs, status) {
  const n = 18, step = secs / n;
  const segs = Array.from({ length: n }, (_, i) => {
    const sp = i % 5 === 4 ? SPEAKERS[1 + (i % 3)] : i % 7 === 3 ? SPEAKERS[2] : SPEAKERS[0];
    return { start: +(i * step).toFixed(2), end: +((i + 0.9) * step).toFixed(2), text: LINES[(i * 3 + m.title.length) % LINES.length], label: i < 5 || i % 4 ? sp : SPEAKERS[3] };
  });
  const base = path.join(dir, m.slug);
  writeFileSync(`${base}.transcript.json`, JSON.stringify({ model: "placeholder", diarization: { speakers_found: 4 }, segments: segs }, null, 1));
  writeFileSync(`${base}.vtt`, "WEBVTT\n\n" + segs.map((s, i) => `${i + 1}\n${vtt(s.start)} --> ${vtt(s.end)}\n${s.text}\n`).join("\n"));
  writeFileSync(`${base}.srt`, segs.map((s, i) => `${i + 1}\n${vtt(s.start).replace(".", ",")} --> ${vtt(s.end).replace(".", ",")}\n${s.text}\n`).join("\n"));
  writeFileSync(`${base}.txt`, segs.map((s) => `[${hms(s.start)}] ${s.label}: ${s.text}`).join("\n") + "\n");
  const now = new Date().toISOString();
  writeFileSync(path.join(dir, "transcript.status.json"), JSON.stringify(status ?? { status: "done", started: now, finished: now, updated: now }));
}

const insJob = db.prepare(`INSERT INTO jobs (id, meeting_id, link, start, slug, name, status, created_at, launched_at, ended_at, exit_code, outcome) VALUES (?, ?, ?, ?, ?, 'Recorder', ?, ?, ?, ?, ?, ?)`);
const insChange = db.prepare("INSERT INTO meeting_changes (meeting_id, feed_id, run_id, at, kind, before, after, effect) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)");
let made = 0, skipped = 0;
for (const m of SEED) {
  if (meetings.bySlug(m.slug)) { skipped++; continue; }
  const start = m.start;
  const zoom = m.kind === "upcoming-zoom" ? "https://zoom.us/j/84342909811?pwd=demo1234" : "";
  const row = meetings.create({
    title: m.title, body: m.body, platform: zoom ? "zoom" : m.youtube ? "youtube" : "", link: zoom || (m.youtube ? `https://www.youtube.com/watch?v=${m.youtube}` : ""),
    start, endEst: new Date(Date.parse(start) + 2 * 3600_000).toISOString(), slug: m.slug, feedId: feedId[m.muni], externalId: `seed-${m.slug}`,
    status: m.kind === "cancelled" ? "cancelled" : "scheduled", review: m.kind === "upcoming-review" ? "pending" : undefined,
    agendaUrl: m.docs.find((d) => d.type === "Agenda")?.url, pageUrl: `https://example.org/meetings/${m.slug}`, documents: m.docs,
    ...(m.youtube ? { streamUrl: `https://www.youtube.com/watch?v=${m.youtube}` } : {}),
  });
  const dir = path.join(out, m.slug);
  const when = (d) => new Date(Date.parse(start) + d).toISOString();
  if (m.kind === "ready" || m.kind === "processing") {
    mkdirSync(dir, { recursive: true });
    const secs = 60;
    makeVideo(m, dir, secs);
    const parts = m.chapters ? [{ index: 1, file: "part_001.mkv", started: when(0), ended: when(30_000), exitCode: 0 }, { index: 2, file: "part_002.mkv", started: when(42_000), ended: when(72_000), exitCode: 0 }] : [{ index: 1, file: "part_001.mkv", started: when(0), ended: when(60_000), exitCode: 0 }];
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ slug: m.slug, link: "", scheduledStart: start, outcome: "ended", parts, events: [],
      gaps: m.chapters ? [{ beforePart: 2, seconds: 12, atOffsetSeconds: 30 }] : [], offsets: m.chapters ? [{ part: 1, at: 0, dur: 30 }, { part: 2, at: 30, dur: 30 }] : [{ part: 1, at: 0, dur: secs }], output: `${m.slug}.mp4` }, null, 1));
    if (m.kind === "ready") transcript(m, dir, secs);
    else writeFileSync(path.join(dir, "transcript.status.json"), JSON.stringify({ status: "running", stage: "transcribing", progress: 42, started: new Date().toISOString(), updated: new Date().toISOString() }));
    insJob.run(`seed-${m.slug}`, row.id, "https://zoom.us/j/84342909811?pwd=demo", start, m.slug, "done", when(-3600_000), when(0), when(61_000), 0, "ended");
  } else if (m.kind === "youtube") {
    // The video is on YouTube: only the sound was kept, for the transcript, and it has been deleted since.
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ slug: m.slug, link: row.link, scheduledStart: start, outcome: "ended", audioOnly: true, parts: [{ index: 1, file: "part_001.mkv", started: when(0), ended: when(60_000), exitCode: 0 }],
      events: [], gaps: [], offsets: [{ part: 1, at: 0, dur: 60 }], output: `${m.slug}.mp4` }, null, 1));
    transcript(m, dir, 60);
    writeFileSync(path.join(dir, "audio.deleted"), new Date().toISOString() + "\n");
    insJob.run(`seed-${m.slug}`, row.id, row.link, start, m.slug, "done", when(-3600_000), when(0), when(61_000), 0, "ended");
  } else if (m.kind === "upcoming-zoom") {
    insJob.run(`seed-${m.slug}`, row.id, zoom, start, m.slug, "scheduled", new Date().toISOString(), null, null, null, null);
  }
  // What the home page's "Recent updates" show.
  const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();
  insChange.run(row.id, feedId[m.muni], ago(30 + (made % 5) * 9), "added", null, JSON.stringify({ start }), "announced");
  if (m.docs.length) insChange.run(row.id, feedId[m.muni], ago(20 + (made % 4) * 6), "document_added", null, JSON.stringify(m.docs[0]), "listed");
  if (m.kind === "ready") insChange.run(row.id, feedId[m.muni], ago(3 + made), "transcript_done", null, JSON.stringify({ recording: m.slug }), "transcript ready");
  if (m.kind === "cancelled") insChange.run(row.id, feedId[m.muni], ago(40), "cancelled", JSON.stringify({ status: "scheduled" }), JSON.stringify({ status: "cancelled" }), "listed as cancelled");
  made++;
}
rmSync(work, { recursive: true, force: true });
db.close();
console.log(`${made} meeting(s) made, ${skipped} already there. Start the server again so it reads the jobs.`);
