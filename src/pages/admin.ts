/**
 * /admin: schedule and run captures, watch the bot's screen and log, the
 * Zoom login banner, every recording (incl. failed attempts), webhooks. Admin only;
 * its APIs are under /api/admin and its files under /admin/media, so a
 * proxy can restrict all of it by path.
 *
 * Kept as a TS string so `tsc` ships it in dist/. The script must not use
 * backticks or dollar-brace: it lives inside a template literal. Server
 * data only via textContent. __TZ__ is replaced with the server's timezone.
 */
import { ADMIN_HEADER, ADMIN_CSS, ADMIN_JS } from "./adminNav.js";
import { BASE_CSS, BASE_JS, PLAYER_JS, SPEAKER_JS } from "./common.js";

export const ADMIN_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Admin · minutes</title>
<link rel="icon" href="data:,">
<style>
${BASE_CSS}
${ADMIN_CSS}
main { padding: 16px 24px 40px; max-width: 1200px; margin: 0 auto; }
main[hidden] { display: none !important; }
main.two { display: grid; grid-template-columns: minmax(320px, 420px) minmax(0, 1fr); gap: 20px; align-items: start; }
main.two > div > section + section { margin-top: 20px; }
main.cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; align-items: start; }
main.cols > div > section + section { margin-top: 20px; }
@media (max-width: 900px) { main, main.two, main.cols { grid-template-columns: 1fr; padding: 12px 16px 32px; } }
.settings-grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(min(290px, 100%), 1fr)); }
.settings-grid a { padding: 14px 0; display: block; border-top: 1px solid var(--line); font-weight: 600; }
.settings-grid h2 { margin-bottom: 14px; }
.today { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.today h1 { margin: 0; font-size: 28px; }
.ov { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 20px; align-items: start; }
.ov > div > section + section { margin-top: 20px; }
.row .sub.small { font-size: 12px; opacity: .85; }
.row .actions button.quiet { background: none; border-color: transparent; color: var(--muted); }
.row .actions button.quiet:hover { color: var(--ink); }
.ovmeta { grid-column: 1 / -1; margin: 0; display: flex; flex-wrap: wrap; gap: 4px 16px; }
details.moreopts > summary { cursor: pointer; font-size: 14px; color: var(--muted); margin: 12px 0 4px; }
.change-detail summary { cursor: pointer; font-size: 13px; color: var(--muted); }
.audit-who { color: var(--muted); }
@media (max-width: 900px) {
  .ov { grid-template-columns: 1fr; }
  /* One column on a phone, in the order that matters: what needs a person, what is happening, what is next. */
  .ov > div:not(.ovmeta, .today) { display: contents; }   /* not the settings line: it is one flex row, ordered last */
  .ov > div > section + section { margin-top: 0; }
  .ov .o-attn { order: 1; } .ov .o-now { order: 2; } .ov .o-next { order: 3; } .ov .o-feeds { order: 4; } .ov .o-recent { order: 5; } .ovmeta { order: 6; }
}
.ok-line { color: var(--ok); font-weight: 600; }
.bar { height: 6px; background: var(--line); border-radius: 3px; overflow: hidden; margin-top: 6px; grid-column: 1 / -1; }
.bar > i { display: block; height: 100%; background: var(--accent); }
.kv { display: flex; gap: 8px 18px; flex-wrap: wrap; font-size: 13px; color: var(--muted); margin-bottom: 10px; }
.kv b { color: var(--ink); }
form .actions { display: flex; gap: 8px; align-items: stretch; }
form .actions button.primary { flex: 1; }
#editcancel { margin-top: 14px; }
#editcancel[hidden] { display: none; }
#login { margin: 4px 24px 0; padding: 8px 12px; border-radius: 8px; font-size: 13px; color: var(--muted);
  display: flex; gap: 10px; align-items: center; flex-wrap: wrap; border: 1px solid transparent; }
#login[hidden] { display: none; }
#login.bad { color: var(--ink); background: color-mix(in srgb, var(--bad) 12%, transparent); border-color: var(--bad); }
#login.bad b { color: var(--bad); }
#login button { padding: 3px 10px; font-size: 13px; }
@media (max-width: 900px) { #login { margin: 4px 16px 0; } }
.live img { width: 100%; border-radius: 8px; background: #000; display: block; min-height: 120px; }
label.check { display: flex; align-items: center; gap: 8px; font-weight: normal; }
label.check input { width: auto; margin: 0; }
label.check[hidden] { display: none; }
.hint code { font-size: 12px; }
.auditf { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)) 1fr; gap: 6px; margin-bottom: 10px; }
@media (max-width: 600px) { .auditf { grid-template-columns: 1fr; } }
.change { font-size: 13px; overflow-wrap: anywhere; }
.change b { font-weight: 600; }
#amore[hidden] { display: none; }
</style>
</head>
<body>
${ADMIN_HEADER}
<div id="login" role="status"></div>

<main id="t-settings" hidden>
  <h1>Settings</h1>
  <div class="settings-grid">
    <section>
      <h2>Recording</h2>
      <a href="/admin/feeds">Meeting sources</a>
      <a href="#signins">Recorder sign-ins <span class="badge" id="b-sign" hidden></span></a>
    </section>
    <section>
      <h2>Access and activity</h2>
      <a href="#people">People and API keys</a>
      <a href="#webhooks">Webhooks</a>
      <a href="#audit">Audit log</a>
    </section>
    <section>
      <h2>Transcription</h2>
      <a href="/admin/training">Speaker training</a>
      <a href="/admin/words">Word corrections</a>
    </section>
  </div>
</main>

<main id="t-signins" hidden>
  <section>
    <h2>Sign-ins</h2>
    <p class="hint">Accounts the recorder can use to join meetings. A sign-in is a saved browser session, so treat the file like a password: it is kept private on the server and is never shown here, only whether it still works.</p>
    <div id="signlist"><div class="empty">Loading...</div></div>
  </section>
</main>

<main id="t-overview" class="ov">
  <div class="today"><h1>Today</h1><a class="action primary" href="#captures">Schedule a recording</a></div>
  <div>
    <section class="o-now">
      <h2>Right now</h2>
      <div class="kv" id="backlog"></div>
      <div class="list" id="now"><div class="empty">Loading...</div></div>
    </section>
    <section class="o-next">
      <h2>Next recordings</h2>
      <p class="hint"><a href="/admin/feeds#upcoming">View upcoming meetings and link availability</a></p>
      <div class="list" id="next"><div class="empty">Loading...</div></div>
    </section>
    <section class="o-feeds">
      <h2>Feeds</h2>
      <div class="list" id="feedsum"><div class="empty">Loading...</div></div>
      <p class="hint"><a href="/admin/feeds">Manage meeting sources</a></p>
    </section>
  </div>
  <div>
    <section class="o-attn">
      <h2>Needs attention</h2>
      <div class="list" id="attn"><div class="empty">Loading...</div></div>
    </section>
    <section class="o-recent">
      <h2>Recent activity</h2>
      <div class="list" id="recent"><div class="empty">Loading...</div></div>
      <p class="hint"><a href="#audit">Full audit log</a></p>
    </section>
  </div>
  <div class="kv ovmeta" id="meta"></div>
</main>

<main id="t-captures" class="two" hidden>
  <div>
    <section>
      <h2 id="formtitle">Schedule a recording</h2>
      <form id="form" autocomplete="off">
        <label for="link">Meeting link (Zoom, YouTube or a Granicus video) or Zoom ID</label>
        <input id="link" name="link" required placeholder="https://us06web.zoom.us/j/123456789?pwd=... or https://www.youtube.com/watch?v=...">
        <details class="moreopts">
          <summary>Which link should I use?</summary>
          <small>For Zoom, paste the invitation link with its passcode. For YouTube or Granicus, use the stream link.
          An archived Granicus clip imports immediately. Enter the original meeting date below.</small>
        </details>
        <label for="start">Start time <small id="tzlabel"></small></label>
        <input id="start" name="start" type="datetime-local" required>
        <details id="moreopts" class="moreopts"><summary>More options</summary>
          <label for="slug">Name <small>(folder and file name, optional)</small></label>
          <input id="slug" name="slug" placeholder="council-2026-11-16" pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,79}">
          <label for="name">Shown in Zoom as <small>(optional)</small></label>
          <input id="name" name="name" placeholder="Recorder" maxlength="64">
          <label for="email">Email <small>(optional, typed only if the host requires one; the host sees it)</small></label>
          <input id="email" name="email" type="email" maxlength="254" placeholder="Only used if Zoom asks">
          <label class="check" id="clearemailrow" hidden><input type="checkbox" id="clearemail" name="clearemail"> Remove the saved email</label>
        </details>
        <div class="actions">
          <button class="primary" type="submit" id="submitbtn">Schedule recording</button>
          <button type="button" id="editcancel" hidden>Cancel edit</button>
        </div>
        <div class="msg" id="formmsg" role="status"></div>
      </form>
    </section>
  </div>
  <div>
    <section>
      <h2>Captures</h2>
      <div class="list" id="jobs"><div class="empty">Loading...</div></div>
    </section>
  </div>
</main>

<main id="t-recordings" hidden>
  <section id="viewer">
    <h2 id="viewer-h">Recordings</h2>
    <div id="player" hidden></div>
    <div id="live" class="live" hidden></div>
    <div class="list" id="recs"><div class="empty">Loading...</div></div>
  </section>
</main>

<main id="t-people" class="cols" hidden>
  <div>
    <section>
      <h2>Users</h2>
      <div class="list" id="users"><div class="empty">Loading...</div></div>
      <p class="hint">To add an admin, choose "Make admin" on a user here, or run <code>minutes user add --admin &lt;email&gt;</code> on the server.</p>
    </section>
  </div>
  <div>
    <section>
      <h2>API tokens</h2>
      <div class="list" id="tokens"><div class="empty">Loading...</div></div>
      <div class="hint" id="tokusage"></div>
    </section>
  </div>
</main>

<main id="t-webhooks" hidden>
  <section>
    <h2>Webhooks</h2>
    <p class="hint">minutes sends a JSON POST when the events you pick happen. The body is the public meeting (title, time, page, embed address with the transcript on) and what the capture or recording did. It never includes the join link or passcode. Each request is signed: the X-Minutes-Signature header is <code>t=unix time,v1=hmac</code>, and the hmac is SHA-256 of that time, a dot, and the raw body, using the secret shown once when the webhook is created. A redirect is refused. Smaller copies can send again when another size is ready. The test button sends <code>webhook.test</code>.</p>
    <form id="whform" autocomplete="off">
      <label for="whlabel">Name</label>
      <input id="whlabel" maxlength="80" required placeholder="Council notifications">
      <label for="whurl">Address</label>
      <input id="whurl" type="url" required placeholder="https://example.com/minutes" maxlength="2000">
      <div class="hint">Events</div>
      <label class="check"><input type="checkbox" value="meeting.scheduled" checked> Meeting scheduled</label>
      <label class="check"><input type="checkbox" value="recording.started" checked> Recording started</label>
      <label class="check"><input type="checkbox" value="recording.ended" checked> Recording ended</label>
      <label class="check"><input type="checkbox" value="stitch.started" checked> Stitching started</label>
      <label class="check"><input type="checkbox" value="stitch.ended" checked> Stitching ended (video ready)</label>
      <label class="check"><input type="checkbox" value="encoding.started" checked> Smaller copies started</label>
      <label class="check"><input type="checkbox" value="encoding.ended" checked> Smaller copies ready</label>
      <label class="check"><input type="checkbox" value="transcription.started" checked> Transcription started</label>
      <label class="check"><input type="checkbox" value="transcription.ended" checked> Transcript ready</label>
      <label class="check"><input type="checkbox" value="diarization.ended" checked> Speakers separated</label>
      <div class="actions"><button class="primary" type="submit">Add webhook</button></div>
      <div class="msg" id="whmsg" role="status"></div>
    </form>
    <div class="list" id="whlist"><div class="empty">Loading...</div></div>
  </section>
</main>

<main id="t-audit" hidden>
  <section>
    <h2>Audit log</h2>
    <form id="auditf" class="auditf" autocomplete="off">
      <select id="aaction" aria-label="Action"><option value="">All actions</option></select>
      <input id="aactor" placeholder="Who" aria-label="Who">
      <input id="atarget" placeholder="What (name, email)" aria-label="What">
    </form>
    <div class="list" id="audit"><div class="empty">Loading...</div></div>
    <button type="button" id="amore" hidden>Older</button>
  </section>
</main>
<script>
"use strict";
var TZ = __TZ__;
${BASE_JS}
${ADMIN_JS}
${PLAYER_JS}
${SPEAKER_JS}
var selectedRec = null, watching = null, liveTimer = null, stopLive = null, lastJobs = [];
var MEDIA = "/admin/media/";
function aapi(method, url, body) { return api(method, url, body, true); }

// A capture or recording by what it is (municipality and title), not its folder name; the folder name stays as small text.
/** A meeting number the way people read it: 843 4290 9811. */
function groupId(id) {
  var d = String(id || "").replace(/\s+/g, "");
  if (!/^\d{9,11}$/.test(d)) return String(id || "");
  return d.length === 9 ? d.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3") : d.length === 10 ? d.replace(/(\d{3})(\d{3})(\d{4})/, "$1 $2 $3") : d.replace(/(\d{3})(\d{4})(\d{4})/, "$1 $2 $3");
}
/** One short word or two for where a recording's transcript is: the state once, no stage in brackets. */
function recTranscript(r) {
  var t = r.transcript;
  if (r.files && r.files.transcript) return "transcript";
  if (!r.video) return "";
  if (!t) return "waiting for the transcriber";
  if (t.status === "failed") return "transcript failed";
  if (t.status === "done") return "transcript";
  return "transcribing" + (t.progress !== null && t.progress !== undefined ? " " + t.progress + "%" : "");
}
function jobName(j) { return (j.source ? j.source + ": " : "") + (j.title || j.slug); }
var REC_STATUS = { ended: "recorded", stopped: "stopped", running: "recording", blocked: "blocked", not_started: "never started", failed: "failed", archive_failed: "import failed", unknown: "no result", ended_after_interruption: "recorded, with a gap" };
function recName(r) { return (r.source ? r.source + ": " : "") + (r.title && r.title !== r.slug ? r.title : r.slug); }
var OUTCOME_TEXT = { ended: "recorded", stopped: "stopped by an admin", not_started: "the meeting never started", blocked: "the platform wouldn't let the recorder in",
  invalid_link: "the link isn't a meeting", email_required: "the platform asked for an email address", ended_after_interruption: "recorded, with a gap",
  failed: "failed", archive_failed: "the finished video couldn't be imported", unknown: "no result yet" };
var ACTIVE = { running: 0, stopping: 1, queued: 2, scheduled: 3 };
function renderJobs(jobs) {
  lastJobs = jobs;
  var box = document.getElementById("jobs");
  fill(box);
  var active = jobs.filter(function (j) { return j.status in ACTIVE; })
    .sort(function (a, b) { return ACTIVE[a.status] - ACTIVE[b.status] || a.start.localeCompare(b.start); });
  var past = jobs.filter(function (j) { return !(j.status in ACTIVE); })
    .sort(function (a, b) { return (b.endedAt || b.start).localeCompare(a.endedAt || a.start); }).slice(0, 10);
  if (!active.length && !past.length) { box.appendChild(el("div", { "class": "empty", text: "Nothing scheduled yet." })); return; }
  var target = jobs.find(function (j) { return "job-" + j.id === rowTarget; });
  if (target && !active.includes(target) && !past.includes(target)) past.push(target);
  active.concat(past).forEach(function (j) {
    var actions = el("div", { "class": "actions" });
    if (j.status === "running") {
      actions.appendChild(el("button", { text: watching === j.id ? "Watching" : "Watch", on: { click: function () { watch(j.id); } } }));
      actions.appendChild(el("button", { "class": "danger", text: "Stop", on: { click: function () {
        if (confirm("Stop recording " + jobName(j) + "? What's been recorded so far is kept and stitched.")) cancel(j.id);
      } } }));
    } else if (j.status === "scheduled" || j.status === "queued") {
      actions.appendChild(el("button", { text: editing && editing.id === j.id ? "Editing" : "Edit", on: { click: function () { startEdit(j); } } }));
      actions.appendChild(el("button", { "class": "danger", text: "Cancel", on: { click: function () {
        if (confirm("Cancel the capture of " + jobName(j) + "?")) cancel(j.id);
      } } }));
    } else if (j.status !== "cancelled" && !jobs.some(function (o) { return o.meetingRef === j.meetingRef && o.status in ACTIVE; })) {
      actions.appendChild(el("button", { "class": "quiet", text: "Record again", on: { click: function () {
        if (confirm("Record this meeting again? A new capture starts now (or at the meeting's time if that's still ahead), in a new folder.")) {
          aapi("POST", "/api/admin/jobs/" + j.id + "/retry").then(refresh, function (e) { alert(e.message); });
        }
      } } }));
    }
    // The time and what became of it; the number, the recorder's name and the folder are the small line below.
    var sub = fmt(j.start);
    if (j.outcome) sub += " · " + (OUTCOME_TEXT[j.outcome] || j.outcome.replace(/_/g, " "));
    if (j.error) sub += " · " + j.error;
    var small = "Meeting " + groupId(j.meetingId) + " · joins as “" + j.name + "”" + (j.hasEmail ? " · email set" : "") + " · folder " + j.slug;
    box.appendChild(el("div", { id: "job-" + j.id, tabindex: "-1", "class": "row" + (rowTarget === "job-" + j.id || watching === j.id || (editing && editing.id === j.id) ? " selected" : "") },
      el("div", { "class": "title", title: j.slug }, pill(j.status), jobName(j)), actions, el("div", { "class": "sub", text: sub }), el("div", { "class": "sub small", text: small })));
  });
}

function renderRecs(recs) {
  var box = document.getElementById("recs");
  fill(box);
  // Attempts that never got into a meeting have nothing to replay.
  recs = recs.filter(function (r) { return r.video || r.active || r.parts.length; });
  if (!recs.length) { box.appendChild(el("div", { "class": "empty", text: "No recordings yet." })); return; }
  recs.forEach(function (r) {
    var status = r.active ? "running" : r.outcome;
    var statusPill = el("span", { "class": "pill s-" + status, text: REC_STATUS[status] || String(status).replace(/_/g, " ") });
    var parts = r.parts.length + (r.parts.length === 1 ? " part" : " parts");
    var sub = fmt(r.scheduledStart) + " · " + parts + (r.chapters.length > 1 ? " · " + (r.chapters.length - 1) + " gap(s)" : "") +
      (r.videoBytes ? " · " + mb(r.videoBytes) : "") + (r.audioGone ? " · sound deleted after the transcript (the video is on YouTube)" : r.audioOnly ? " · sound only (the video is on YouTube)" : "") + (r.video ? "" : r.active ? " · recording now" : " · no video") +
      (recTranscript(r) ? " · " + recTranscript(r) : "") +
      (r.public ? "" : " · not public");
    var liveJob = r.active ? lastJobs.filter(function (j) { return j.slug === r.slug && (j.status === "running" || j.status === "stopping"); })[0] : null;
    var actions = el("div", { "class": "actions" },
      liveJob ? el("button", { text: watching === liveJob.id ? "Watching" : "Watch", on: { click: function () { watch(liveJob.id); } } }) : null,
      r.video ? el("button", { text: selectedRec === r.slug ? "Playing" : "Play", on: { click: function () { playRec(r); } } }) : null,
      r.video && r.transcript && (r.transcript.status === "done" || r.transcript.status === "failed") ? el("button", { text: r.transcript.status === "failed" ? "Retry transcript" : "Transcribe again", on: { click: function () {
        if (!confirm("Ask the transcriber to do " + recName(r) + " again? The current transcript stays until the new one replaces it.")) return;
        aapi("POST", "/api/admin/recordings/" + encodeURIComponent(r.slug) + "/retranscribe", {}).then(function () { refresh(); }, function (e) { alert(e.message); });
      } } }) : null,
      r.public ? el("a", { href: "/m/" + encodeURIComponent(r.slug), target: "_blank", rel: "noopener", text: "Public page" }) : null);
    box.appendChild(el("div", { id: "rec-" + r.slug, tabindex: "-1", "class": "row" + (rowTarget === "rec-" + r.slug || selectedRec === r.slug ? " selected" : "") },
      el("div", { "class": "title", title: r.slug }, statusPill, recName(r)), actions, el("div", { "class": "sub", text: sub }), el("div", { "class": "sub small", text: "Folder " + r.slug })));
  });
  if (recTotal > recs.length) {
    box.appendChild(el("div", { "class": "row" }, el("div", { "class": "sub", text: "Showing the latest " + recs.length + " of " + recTotal + " recordings. " }),
      el("button", { text: "Show more", on: { click: function () { recLimit += 50; refresh(); } } })));
  }
}

function playRec(r) {
  stopWatching();
  selectedRec = r.slug;
  var p = document.getElementById("player");
  play(r, MEDIA, p, []);
  document.getElementById("viewer-h").textContent = "Replay";
  refresh();
  p.scrollIntoView({ behavior: "smooth", block: "start" });
}

function watch(id) {
  goTab("recordings");
  selectedRec = null;
  document.getElementById("player").hidden = true;
  fill(document.getElementById("player"));
  watching = id;
  var live = document.getElementById("live");
  var img = el("img", { alt: "What the recorder's screen shows right now" });
  var log = el("pre", { text: "Loading log..." });
  var j = lastJobs.find(function (x) { return x.id === id; });
  var draft = el("div", { "class": "tlist live-t" });
  var draftNote = el("div", { "class": "hint" });
  fill(live,
    el("div", { "class": "player-title" }, el("h3", { text: (j ? jobName(j) : "capture") + " (live)" }),
      el("button", { text: "Close", on: { click: function () { stopWatching(); refresh(); } } })),
    img, el("div", { "class": "hint", text: "Screen refreshes every 5 seconds. This is exactly what gets recorded." }),
    el("h3", { "class": "live-h", text: "Live transcript (draft)" }), draft, draftNote, log);
  live.hidden = false;
  document.getElementById("viewer-h").textContent = "Live";
  if (stopLive) stopLive();
  stopLive = j ? followLive(mediaUrl(MEDIA, j.slug, "live.json"), draft, draftNote) : null;
  function tick() {
    var cur = lastJobs.find(function (x) { return x.id === id; });
    if (!cur || (cur.status !== "running" && cur.status !== "stopping")) {
      log.textContent += "\n[capture is " + (cur ? cur.status : "gone") + "]"; clearInterval(liveTimer); liveTimer = null; return;
    }
    fetch("/api/admin/jobs/" + id + "/screen").then(function (r) { return r.ok ? r.blob() : null; }).then(function (b) {
      if (!b) return; var old = img.src; img.src = URL.createObjectURL(b); if (old) URL.revokeObjectURL(old);
    }).catch(function () {});
    aapi("GET", "/api/admin/jobs/" + id + "/log").then(function (t) {
      var atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
      log.textContent = t || "(no log yet)"; if (atBottom) log.scrollTop = log.scrollHeight;
    }).catch(function () {});
  }
  if (liveTimer) clearInterval(liveTimer);
  tick(); liveTimer = setInterval(tick, 5000);
  refresh();
}
function stopWatching() {
  watching = null;
  if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
  if (stopLive) { stopLive(); stopLive = null; }
  var live = document.getElementById("live"); live.hidden = true; fill(live);
  document.getElementById("viewer-h").textContent = selectedRec ? "Replay" : "Recordings";
}

var LOGIN_TEXT = { ok: "signed in", expired: "EXPIRED", missing: "MISSING", error: "couldn't check", unchecked: "not checked yet" };
function renderLogin(s) {
  sessionNow = s;
  checked("Recorder", true);
  var box = document.getElementById("login");
  var bad = s.state === "expired" || s.state === "missing" || s.state === "error";
  box.className = bad ? "bad" : "";
  var when = s.checkedAt ? "checked " + ago(s.checkedAt) : "";
  var btn = el("button", { type: "button", text: s.checking ? "Checking..." : "Check now", on: { click: function () {
    btn.disabled = true; btn.textContent = "Checking...";
    aapi("POST", "/api/admin/session/check").then(renderLogin, function (e) { alert(e.message); refreshLogin(); });
  } } });
  if (s.checking) btn.disabled = true;
  fill(box,
    el("span", null, "Zoom login: ", el("b", { text: LOGIN_TEXT[s.state] || s.state }), when ? " · " + when : ""),
    bad ? el("span", { text: s.detail + (s.state === "expired" || s.state === "missing"
      ? ". Scheduled captures will fail until you run: minutes login --auth auth/zoom-auth.json" : "") }) : null,
    btn);
}
function refreshLogin() { return aapi("GET", "/api/admin/session").then(renderLogin, function () { checked("Recorder", false); }); }

function cancel(id) { aapi("DELETE", "/api/admin/jobs/" + id).then(refresh, function (e) { alert(e.message); }); }

// The lists are bounded (the latest few captures, the latest recordings): "Show more" asks for more.
var recLimit = 50, recTotal = 0;
function listApi(url) {
  return fetch(url).then(function (r) {
    if (r.status === 401) { location.reload(); throw new Error("sign in first"); }
    return r.json().then(function (d) {
      if (!r.ok) throw new Error((d && d.error) || ("HTTP " + r.status));
      return { rows: d, total: Number(r.headers.get("X-Total-Count")) || d.length };
    });
  });
}
// /admin?watch=<folder> (the meeting page's "Watch the recorder" link) opens that capture's live view once.
var wantWatch = new URLSearchParams(location.search).get("watch");
function openWatch() {
  if (!wantWatch) return;
  var j = lastJobs.filter(function (x) { return x.slug === wantWatch && (x.status === "running" || x.status === "stopping"); })[0];
  wantWatch = null;
  if (j) watch(j.id);
}
var rowTarget = "", focusRow = false;
function revealRow(tab, id) {
  rowTarget = id;
  focusRow = true;
  goTab(tab);
}
function refresh() {
  return Promise.all([aapi("GET", "/api/admin/jobs?limit=20"), listApi("/api/admin/recordings?limit=" + recLimit)])
    .then(function (d) {
      lastJobs = d[0]; lastRecs = d[1].rows; recTotal = d[1].total;
      if (curTab() === "captures") renderJobs(lastJobs);
      if (curTab() === "recordings") renderRecs(lastRecs);
      if (focusRow && curTab() !== "overview") {
        var row = document.getElementById(rowTarget);
        if (row) { row.focus(); row.scrollIntoView({ block: "center" }); }
        focusRow = false;
      }
      checked("Recordings", true);
      if (curTab() !== "recordings") refreshLogin();
      openWatch();
    })
    .catch(function (e) {
      checked("Recordings", false);
      ["jobs", "recs", "now", "next"].forEach(function (id) {
        fill(document.getElementById(id), el("div", { "class": "empty", text: "Can't load recordings. " + e.message }));
      });
    });
}

// "2026-11-09T19:00" for a datetime-local input, in the server's timezone.
var fmtParts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function localInput(iso) {
  var p = {};
  fmtParts.formatToParts(new Date(iso)).forEach(function (x) { p[x.type] = x.value; });
  return p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute;
}

// Edit mode reuses the schedule form. The link is never sent to the page
// (it holds the passcode), so a blank link means "keep the current one".
var editing = null;
function setMode(job) {
  var f = document.getElementById("form");
  editing = job ? { id: job.id, start: localInput(job.start), slug: job.slug, name: job.name, hasEmail: job.hasEmail } : null;
  document.getElementById("moreopts").open = !!job;   // an edit shows every field
  document.getElementById("formtitle").textContent = job ? "Edit " + job.slug : "Schedule a recording";
  document.getElementById("submitbtn").textContent = job ? "Save changes" : "Schedule recording";
  document.getElementById("editcancel").hidden = !job;
  f.link.required = !job;
  f.link.placeholder = job ? "Leave blank to keep meeting " + job.meetingId : "https://us06web.zoom.us/j/123456789?pwd=... or a YouTube link";
  // Like the link, a saved email never comes back to the page.
  f.email.placeholder = job && job.hasEmail ? "Leave blank to keep the saved email" : "Only used if Zoom asks";
  document.getElementById("clearemailrow").hidden = !(job && job.hasEmail);
  f.reset();
  if (job) { f.start.value = editing.start; f.slug.value = job.slug; f.name.value = job.name; }
  if (lastJobs) renderJobs(lastJobs);
}
function startEdit(j) {
  setMode(j);
  var msg = document.getElementById("formmsg"); msg.className = "msg"; msg.textContent = "";
  document.getElementById("form").scrollIntoView({ behavior: "smooth", block: "start" });
}
document.getElementById("editcancel").addEventListener("click", function () {
  setMode(null); document.getElementById("formmsg").textContent = "";
});

document.getElementById("form").addEventListener("submit", function (ev) {
  ev.preventDefault();
  var f = ev.target, msg = document.getElementById("formmsg");
  if (editing) {
    // Send only what changed, so an untouched start isn't re-checked.
    var ch = {};
    if (f.link.value.trim()) ch.link = f.link.value;
    if (f.start.value !== editing.start) ch.start = f.start.value;
    if (f.slug.value.trim() && f.slug.value.trim() !== editing.slug) ch.slug = f.slug.value;
    if (f.name.value.trim() && f.name.value.trim() !== editing.name) ch.name = f.name.value;
    if (f.email.value.trim()) ch.email = f.email.value;
    else if (f.clearemail.checked) ch.clearEmail = true;
    if (!Object.keys(ch).length) { msg.className = "msg"; msg.textContent = "Nothing changed."; return; }
    msg.className = "msg"; msg.textContent = "Saving...";
    aapi("PATCH", "/api/admin/jobs/" + editing.id, ch).then(function (j) {
      setMode(null);
      msg.className = "msg ok";
      msg.textContent = "Saved " + j.slug + ": starts " + fmt(j.start) + " as “" + j.name + "”.";
      refresh();
    }, function (e) { msg.className = "msg err"; msg.textContent = e.message; });
    return;
  }
  var body = { link: f.link.value, start: f.start.value, slug: f.slug.value || undefined, name: f.name.value || undefined,
    email: f.email.value.trim() || undefined };
  msg.className = "msg"; msg.textContent = "Scheduling...";
  aapi("POST", "/api/admin/jobs", body).then(function (j) {
    msg.className = "msg ok";
    msg.textContent = "Scheduled " + j.slug + " for " + fmt(j.start) + ". It joins a few minutes early.";
    f.reset(); refresh();
  }, function (e) { msg.className = "msg err"; msg.textContent = e.message; });
});

// --- users ---
function renderUsers(users) {
  var box = document.getElementById("users");
  fill(box);
  users.forEach(function (u) {
    var actions = el("div", { "class": "actions" });
    if (!u.self) {
      actions.appendChild(el("button", { text: u.role === "admin" ? "Make user" : "Make admin", on: { click: function () {
        var role = u.role === "admin" ? "user" : "admin";
        if (confirm((role === "admin" ? "Make " + u.email + " an admin? Admins can run captures and manage users." : "Remove admin from " + u.email + "?"))) updateUser(u, { role: role });
      } } }));
      actions.appendChild(el("button", { "class": u.disabled ? "" : "danger", text: u.disabled ? "Enable" : "Disable", on: { click: function () {
        if (u.disabled || confirm("Disable " + u.email + "? They're signed out everywhere and can't sign in.")) updateUser(u, { disabled: !u.disabled });
      } } }));
    }
    var sub = [u.name, u.verified ? "email confirmed" : "email not confirmed", u.mustChangePassword ? "one-time password" : null,
      u.lastLoginAt ? "last sign-in " + fmt(u.lastLoginAt) : "never signed in", u.self ? "you" : null].filter(Boolean).join(" · ");
    box.appendChild(el("div", { "class": "row" },
      el("div", { "class": "title" }, u.disabled ? pill("disabled") : el("span", { "class": "pill", text: u.role }), u.email),
      actions, el("div", { "class": "sub", text: sub })));
  });
}
function loadUsers() { return aapi("GET", "/api/admin/users").then(renderUsers, function () {}); }
function updateUser(u, ch) {
  aapi("PATCH", "/api/admin/users/" + u.id, ch).then(function () { loadUsers(); }, function (e) { alert(e.message); });
}
setInterval(function () { if (!document.hidden && curTab() === "people") loadUsers(); }, 30000);

// --- API tokens and usage (#16, #18) ---
function gb(n) { return n < 1048576 ? Math.round(n / 1024) + " KB" : n < 1073741824 ? (n / 1048576).toFixed(1) + " MB" : (n / 1073741824).toFixed(2) + " GB"; }
var showGoneTokens = false;
function loadTokens() {
  Promise.all([aapi("GET", "/api/admin/tokens"), aapi("GET", "/api/admin/usage?days=30")]).then(function (r) {
    var list = r[0], use = r[1], byId = {};
    use.tokens.forEach(function (t) { byId[t.id] = t; });
    var box = document.getElementById("tokens");
    fill(box);
    if (!list.length) box.appendChild(el("div", { "class": "empty", text: "No API tokens." }));
    // Revoked and expired keys are history: shown only when asked for.
    var gone = list.filter(function (t) { return !t.active; });
    (showGoneTokens ? list : list.filter(function (t) { return t.active; })).forEach(function (t) {
      var u = byId[t.id] || { requests: 0, bytes: 0 };
      var state = t.revokedAt ? "revoked" : !t.active ? "expired" : null;
      var actions = el("div", { "class": "actions" });
      if (t.active) actions.appendChild(el("button", { "class": "danger", text: "Revoke", on: { click: function () {
        if (confirm("Revoke " + t.userEmail + "'s token " + t.label + "?")) aapi("DELETE", "/api/admin/tokens/" + t.id).then(loadTokens, function (e) { alert(e.message); });
      } } }));
      box.appendChild(el("div", { "class": "row" },
        el("div", { "class": "title" }, state ? el("span", { "class": "pill s-stopped", text: state }) : null, t.userEmail + " · " + t.label), actions,
        el("div", { "class": "sub", text: "mnt_" + t.prefix + "_... · " + t.scopes.join(", ") + " · last used " + (t.lastUsedAt ? ago(t.lastUsedAt) : "never") +
          " · 30 days: " + u.requests + " requests, " + gb(u.bytes) })));
    });
    if (gone.length) box.appendChild(el("div", { "class": "row" }, el("button", { text: showGoneTokens ? "Hide revoked and expired keys" : "Show " + gone.length + " revoked or expired " + (gone.length === 1 ? "key" : "keys"),
      on: { click: function () { showGoneTokens = !showGoneTokens; loadTokens(); } } })));
    var tu = document.getElementById("tokusage");
    tu.textContent = use.users.length ? "By user, last 30 days: " + use.users.map(function (x) { return x.email + " " + x.requests + " requests, " + gb(x.bytes); }).join("; ") +
      (use.files.length ? ". Most downloaded: " + use.files.slice(0, 3).map(function (f) { return f.file + " (" + f.requests + "x)"; }).join(", ") : "") + "." : "No API use in the last 30 days.";
  }, function () {});
}
setInterval(function () { if (!document.hidden && curTab() === "people") loadTokens(); }, 60000);

// --- audit log ---
var auditOlder = false, auditTimer = null;
function auditQuery(before) {
  var q = new URLSearchParams();
  var a = document.getElementById("aaction").value, w = document.getElementById("aactor").value.trim(), t = document.getElementById("atarget").value.trim();
  if (a) q.set("action", a); if (w) q.set("actor", w); if (t) q.set("target", t);
  if (before) q.set("before", before);
  return "/api/admin/audit?" + q.toString();
}
function show(v) { return v === null || v === undefined ? "none" : typeof v === "string" ? v : JSON.stringify(v); }

// What an audit entry says, as a sentence. The raw fields stay behind "Details".
var FEED_FIELDS = { name: "the name", parser: "the source type", slugPrefix: "the folder prefix", color: "the badge color", policy: "how new meetings are handled",
  intervalMin: "how often it checks", enabled: "whether it is on" };
var CONFIG_FIELDS = { baseUrl: "the portal address", url: "the address", linksUrl: "the meeting links page", titles: "the title filter", timezone: "the timezone",
  daysBack: "how many days back it looks", daysAhead: "how many days ahead it looks", agendas: "reading agendas for join links", channel: "the channel", maxVideos: "how many streams it checks",
  titleFilter: "the title filter", meetingTypes: "the meeting types", body: "the body name", details: "reading each meeting's details" };
function sameJson(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function changedKeys(b, a) {
  var ks = {}; Object.keys(b || {}).concat(Object.keys(a || {})).forEach(function (k) { ks[k] = 1; });
  return Object.keys(ks).filter(function (k) { return !sameJson((b || {})[k], (a || {})[k]); });
}
function feedChanges(b, a) {
  var out = [];
  changedKeys(b, a).forEach(function (k) {
    if (k === "config" && b.config && a.config && typeof b.config === "object" && typeof a.config === "object") {
      changedKeys(b.config, a.config).forEach(function (c) { out.push(CONFIG_FIELDS[c] || c); });
    } else out.push(FEED_FIELDS[k] || k);
  });
  return out;
}
var MEETING_FIELDS = { title: "the title", body: "the body", start: "the start time", agendaUrl: "the agenda address", pageUrl: "the meeting page address", streamUrl: "the video page address" };
function describeAudit(e) {
  var who = e.targetLabel || e.targetType || "", b = e.before || {}, a = e.after || {};
  switch (e.action) {
    case "login.check": return "Checked the " + (who || "Zoom") + " sign-in";
    case "login.upload": return "Replaced the " + who + " sign-in " + (a.via ? "(sent with a one-time code, " : "with an uploaded file (") + (a.cookies || 0) + " cookies)";
    case "login.code": return "Made a one-time code to add the " + who + " sign-in";
    case "login.remove": return "Removed the saved " + who + " sign-in";
    case "account.password": return "Changed the password of " + who;
    case "user.create": return "Created the account " + who;
    case "user.passwd": return "Set a new one-time password for " + who;
    case "user.role": return "Changed the role of " + who;
    case "user.signup": return who + " signed up";
    case "user.verify": return who + " confirmed their email address";
    case "user.update":
      if ("role" in a) return "Made " + who + (a.role === "admin" ? " an admin" : " a regular user");
      if ("disabled" in a) return (a.disabled ? "Disabled " : "Enabled ") + who;
      return "Changed the account " + who;
    case "feed.create": return "Added the feed " + who;
    case "feed.delete": return "Deleted the feed " + who;
    case "feed.run": return "Ran the feed " + who + " now";
    case "feed.update": { var f = feedChanges(b, a); return "Changed the feed " + who + (f.length ? ": " + f.join(", ") : ""); }
    case "meeting.edit": { var m = changedKeys(b, a).map(function (k) { return MEETING_FIELDS[k] || k; }); return "Edited " + who + (m.length ? ": " + m.join(", ") : ""); }
    case "meeting.delete": return "Deleted the meeting " + who;
    case "meeting.approve": return "Approved " + who;
    case "meeting.reject": return "Rejected " + who;
    case "meeting.merge": return "Merged " + who + " into another meeting";
    case "meeting.split": return "Separated " + who + " from the meeting it was merged into";
    case "meeting.hide": return "Hid " + who + " from the public site";
    case "meeting.show": return "Showed " + who + " on the public site again";
    case "job.create": return "Scheduled a capture: " + who;
    case "job.update": return "Changed the capture " + who;
    case "job.retry": return "Recorded " + who + " again";
    case "job.cancel": return "Cancelled the capture " + who;
    case "job.stop": return "Stopped the capture " + who;
    case "token.create": return "Made an API key for " + who;
    case "token.revoke": return "Revoked the API key " + who;
    case "token.limit": return "Changed the download limit of the API key " + who;
    case "alert.create": return "Saved an email alert";
    case "alert.delete": return "Deleted an email alert";
    case "alert.stop": return "An email alert was stopped from its email link";
    case "transcript.redo": return "Asked for the transcript of " + who + " to be made again";
    case "speakers.update": return "Named the speakers of " + who;
    case "speakers.auto.reject": return "Rejected an automatic speaker name in " + who;
    case "speakers.lines": return a.name ? "Named " + a.lines + " lines of " + who + " as " + a.name : "Gave " + a.lines + " lines of " + who + " back to their voices' names";
    case "transcript.edit": return a.restored ? "Restored the original words of " + a.lines + " lines of " + who : "Changed the words of " + (a.lines || "some") + " lines of " + who + (a.text ? " to \u201c" + a.text + "\u201d" : "");
    case "voice.teach": return "Taught the voice of " + who + " from " + (a.recording || "a recording");
    case "voice.person.add": return "Added " + who + " to the taught voices";
    case "voice.person.remove": return "Forgot the voice of " + who;
    case "voice.sample.add": return "Taught a stretch of " + (a.recording || "a recording") + " as the voice of " + who;
    case "voice.sample.remove": return "Removed a voice sample";
    case "documents.run": return "Fetched the cities' documents now";
    case "recording.parts.prune": return "Deleted raw capture files that were no longer needed";
    case "webhook.create": return "Added the webhook " + who;
    case "webhook.update": return "Changed the webhook " + who;
    case "webhook.delete": return "Deleted the webhook " + who;
    case "webhook.test": return "Sent a test to the webhook " + who;
  }
  return e.action.replace(/\./g, " ") + (who ? ": " + who : "");
}
var AUDIT_ACTIONS = { "feed.update": "Feed changes", "feed.run": "Feed runs", "feed.create": "Feeds added", "feed.delete": "Feeds deleted", "user.update": "User changes", "user.create": "Accounts created",
  "account.password": "Password changes", "login.check": "Sign-in checks", "login.upload": "Sign-ins replaced", "login.code": "Sign-in codes made", "login.remove": "Sign-ins removed", "meeting.edit": "Meeting edits", "meeting.delete": "Meetings deleted", "job.create": "Captures scheduled", "token.create": "API keys made", "token.revoke": "API keys revoked",
  "webhook.create": "Webhooks added", "webhook.update": "Webhook changes", "webhook.delete": "Webhooks deleted", "webhook.test": "Webhook tests" };
function auditRow(e) {
  var b = e.before || {}, a = e.after || {}, keys = Object.keys(a).length ? Object.keys(a) : Object.keys(b);
  var detail = null;
  if (keys.length || e.ip) {
    var lines = keys.map(function (k) {
      var line = e.before && e.after ? show(b[k]) + " → " + show(a[k]) : show(e.after ? a[k] : b[k]);
      return el("div", { "class": "change" }, el("b", { text: k + ": " }), line);
    });
    lines.push(el("div", { "class": "change audit-who", text: "action " + e.action + (e.ip ? " · from " + e.ip : "") }));
    detail = el("details", { "class": "change-detail" }, el("summary", { text: "Details" }), el.apply(null, ["div", { "class": "sub" }].concat(lines)));
  }
  return el("div", { "class": "row" },
    el("div", { "class": "title", text: describeAudit(e) }),
    el("div", null),
    el("div", { "class": "sub", text: fmt(e.at) + " · " + e.actor }),
    detail);
}
function loadAudit(before) {
  return aapi("GET", auditQuery(before)).then(function (d) {
    var box = document.getElementById("audit"), sel = document.getElementById("aaction");
    var have = [].map.call(sel.options, function (o) { return o.value; });
    d.actions.forEach(function (x) { if (have.indexOf(x) < 0) sel.appendChild(el("option", { value: x, text: AUDIT_ACTIONS[x] || x })); });
    if (!before) fill(box);
    d.entries.forEach(function (e) { box.appendChild(auditRow(e)); });
    if (!before && !d.entries.length) box.appendChild(el("div", { "class": "empty", text: "Nothing yet." }));
    var more = document.getElementById("amore");
    more.hidden = d.entries.length < 50;
    more.dataset.before = d.entries.length ? d.entries[d.entries.length - 1].id : "";
  }).catch(function (e) { fill(document.getElementById("audit"), el("div", { "class": "empty", text: e.message })); });
}
document.getElementById("amore").addEventListener("click", function (ev) { auditOlder = true; loadAudit(ev.target.dataset.before); });
["aaction", "aactor", "atarget"].forEach(function (id) {
  document.getElementById(id).addEventListener("input", function () {
    clearTimeout(auditTimer); auditOlder = false; auditTimer = setTimeout(function () { loadAudit(); }, 300);
  });
});
document.getElementById("auditf").addEventListener("submit", function (ev) { ev.preventDefault(); });

renderMe(document.getElementById("me"), true);
aapi("GET", "/api/admin/info").then(function (i) {
  document.getElementById("tzlabel").textContent = "(" + i.tz + ")";
  fill(document.getElementById("meta"),
    el("span", null, "Times in ", el("b", { text: i.tz })), el("span", null, "tzdata ", el("b", { text: i.tzdata || "?" })),
    el("span", null, "joins ", el("b", { text: i.leadMinutes + " min" }), " early"), el("span", null, "up to ", el("b", { text: String(i.maxConcurrent) }), " at once"));
});

function whState(d) {
  if (!d) return "No deliveries yet";
  if (d.pending) return "Waiting to send " + d.event;
  if (d.status >= 200 && d.status < 300) return "Last " + d.event + " delivered (" + d.status + ")";
  return "Last " + d.event + " failed" + (d.error ? ": " + d.error : "");
}
function loadWebhooks() {
  var box = document.getElementById("whlist");
  aapi("GET", "/api/admin/webhooks").then(function (d) {
    var list = d.webhooks || [];
    if (!list.length) { fill(box, el("div", { "class": "empty", text: "No webhooks yet." })); return; }
    fill.apply(null, [box].concat(list.map(function (w) {
      var events = (w.events || []).join(", ");
      return el("div", { "class": "row" },
        el("div", { "class": "title" }, el("span", { "class": "pill s-" + (w.enabled ? "done" : "stopped"), text: w.enabled ? "on" : "off" }), w.label),
        el("div", { "class": "actions" },
          el("button", { text: "Test", on: { click: function () {
            aapi("POST", "/api/admin/webhooks/" + w.id + "/test").then(function () { loadWebhooks(); }, function (e) { alert(e.message); });
          } } }),
          el("button", { text: w.enabled ? "Turn off" : "Turn on", on: { click: function () {
            aapi("PATCH", "/api/admin/webhooks/" + w.id, { enabled: !w.enabled }).then(loadWebhooks, function (e) { alert(e.message); });
          } } }),
          el("button", { text: "New secret", on: { click: function () {
            if (!confirm("Replace the signing secret for " + w.label + "? The old one stops working.")) return;
            aapi("PATCH", "/api/admin/webhooks/" + w.id, { rotateSecret: true }).then(function (r) {
              alert("New signing secret, shown once:\n" + r.secret);
              loadWebhooks();
            }, function (e) { alert(e.message); });
          } } }),
          el("button", { text: "Delete", on: { click: function () {
            if (!confirm("Delete the webhook " + w.label + "?")) return;
            aapi("DELETE", "/api/admin/webhooks/" + w.id).then(loadWebhooks, function (e) { alert(e.message); });
          } } })),
        el("div", { "class": "sub", text: w.url + " · " + events + " · " + whState(w.lastDelivery) }));
    })));
  }, function (e) { fill(box, el("div", { "class": "empty", text: e.message })); });
}
document.getElementById("whform").addEventListener("submit", function (ev) {
  ev.preventDefault();
  var events = [];
  [].forEach.call(document.querySelectorAll("#whform input[type=checkbox]:checked"), function (c) { events.push(c.value); });
  var msg = document.getElementById("whmsg");
  msg.className = "msg"; msg.textContent = "Saving...";
  aapi("POST", "/api/admin/webhooks", { label: document.getElementById("whlabel").value, url: document.getElementById("whurl").value, events: events }).then(function (d) {
    msg.className = "msg ok";
    msg.textContent = "Saved. Signing secret, shown once: " + d.secret;
    document.getElementById("whlabel").value = "";
    document.getElementById("whurl").value = "";
    loadWebhooks();
  }, function (e) { msg.className = "msg err"; msg.textContent = e.message; });
});

// --- tabs: #overview (default), #captures, #recordings, #people, #webhooks, #audit ---
var TABS = ["settings", "overview", "captures", "recordings", "people", "signins", "webhooks", "audit"];
function curTab() { var h = location.hash.slice(1); return TABS.indexOf(h) >= 0 ? h : "overview"; }
function showTab() {
  var cur = curTab();
  if (cur === "overview") { rowTarget = ""; focusRow = false; }
  TABS.forEach(function (t) { document.getElementById("t-" + t).hidden = t !== cur; });
  document.getElementById("login").hidden = cur !== "overview" && cur !== "captures";
  if (cur === "overview") loadOverviewExtra();
  else loadFlagBadge().catch(function () {});
  if (showingRecordings()) refresh();
  if (cur === "people") { loadUsers(); loadTokens(); }
  if (cur === "audit" && !auditOlder) loadAudit();
  if (cur === "webhooks") loadWebhooks();
  if (cur === "signins" || cur === "settings") loadSignins();
}
// --- sign-ins: Zoom and Teams. Validity, check now, replace with the file the minutes login command saved, remove ---
var SIGN_STATE = { ok: "Signed in", expired: "Expired", missing: "Not set up", error: "Couldn't check", unchecked: "Not checked yet" };
// A one-time command waiting to be run, per sign-in: shown with a copy button; the list is re-read every few seconds until the file changes.
var SIGN_PENDING = {}, SIGN_FLASH = {}, signPoll = null;
function signWatch() {
  if (signPoll) return;
  signPoll = setInterval(function () {
    var ids = Object.keys(SIGN_PENDING);
    if (!ids.length || curTab() !== "signins") { if (!ids.length) { clearInterval(signPoll); signPoll = null; } return; }
    ids.forEach(function (id) { if (Date.parse(SIGN_PENDING[id].expiresAt) < Date.now()) delete SIGN_PENDING[id]; });
    loadSignins();
  }, 3000);
}
function signCard(s) {
  var pend = SIGN_PENDING[s.id];
  if (pend && (s.file.updatedAt || "") !== pend.since) {   // the file changed: it arrived
    delete SIGN_PENDING[s.id]; pend = null;
    SIGN_FLASH[s.id] = "Sign-in received. " + (SIGN_STATE[s.state] || s.state) + ".";
  }
  var bad = s.state === "expired" || s.state === "error" || (s.state === "missing" && !s.optional);
  var msg = el("div", { "class": "hint", role: "status" });
  var line = [SIGN_STATE[s.state] || s.state];
  if (s.checkedAt) line.push("checked " + ago(s.checkedAt));
  if (s.file.present && s.file.updatedAt) line.push("saved " + ago(s.file.updatedAt));
  if (s.file.expiresAt) line.push("cookies run to " + fmt(s.file.expiresAt));
  var pick = el("input", { type: "file", accept: ".json,application/json", "aria-label": "Sign-in file for " + s.label });
  var upload = el("button", { type: "button", text: "Use this file", disabled: "disabled" });
  pick.addEventListener("change", function () { upload.disabled = !pick.files.length; });
  upload.addEventListener("click", function () {
    var f = pick.files[0]; if (!f) return;
    if (f.size > 1400000) { msg.textContent = "That file is too large to be a sign-in."; return; }
    upload.disabled = true; msg.textContent = "Uploading and checking...";
    f.text().then(function (t) {
      var st; try { st = JSON.parse(t); } catch (e) { throw new Error("That file isn't JSON."); }
      return aapi("POST", "/api/admin/sessions/" + s.id + "/upload", { state: st });
    }).then(function () { loadSignins(); }, function (e) { msg.textContent = e.message; upload.disabled = false; });
  });
  var cmdBox = null;
  if (pend) {
    var copy = el("button", { type: "button", text: "Copy", on: { click: function () {
      try { navigator.clipboard.writeText(pend.command).then(function () { copy.textContent = "Copied"; }, function () { copy.textContent = "Select and copy"; }); } catch (e) { copy.textContent = "Select and copy"; }
    } } });
    cmdBox = el("div", { "class": "signcmd" }, el("code", { text: pend.command }), el("div", { "class": "signrow" }, copy,
      el("span", { "class": "hint", text: "Run it on a computer with a screen and sign in. It works once and expires at " + fmt(pend.expiresAt) + ". Waiting for it..." })));
  }
  var getCmd = el("button", { type: "button", text: pend ? "Get a new command" : "Get a command", on: { click: function () {
    msg.textContent = "Making a one-time command...";
    aapi("POST", "/api/admin/sessions/" + s.id + "/code").then(function (c) {
      SIGN_PENDING[s.id] = { command: c.command, expiresAt: c.expiresAt, since: s.file.updatedAt || "" };
      delete SIGN_FLASH[s.id]; signWatch(); loadSignins();
    }, function (e) { msg.textContent = e.message; });
  } } });
  var flash = SIGN_FLASH[s.id];
  var check = el("button", { type: "button", text: "Check now", on: { click: function () {
    check.disabled = true; msg.textContent = "Checking...";
    aapi("POST", "/api/admin/sessions/" + s.id + "/check").then(function () { loadSignins(); }, function (e) { msg.textContent = e.message; check.disabled = false; });
  } } });
  if (s.checking) check.disabled = true;
  var remove = s.file.present ? el("button", { type: "button", "class": "danger", text: "Remove", on: { click: function () {
    if (!confirm("Remove the saved " + s.label + " sign-in? Captures will " + (s.optional ? "join as a guest." : "fail until a new one is added."))) return;
    aapi("DELETE", "/api/admin/sessions/" + s.id).then(function () { loadSignins(); }, function (e) { msg.textContent = e.message; });
  } } }) : null;
  return el("div", { "class": "signcard" + (bad ? " bad" : "") },
    el("div", { "class": "title" }, s.label, " ", el("span", { "class": "pill", text: SIGN_STATE[s.state] || s.state })),
    el("div", { "class": "meta", text: line.join(" · ") }),
    s.state === "ok" || !s.detail ? null : el("div", { "class": "hint", text: s.detail }),
    s.optional ? el("div", { "class": "hint", text: "Optional. Without it the recorder joins as a guest and waits in the lobby." }) : null,
    s.usedBy ? el("div", { "class": "hint", text: s.usedBy + " scheduled or running capture" + (s.usedBy === 1 ? "" : "s") + " use this." }) : null,
    flash ? el("div", { "class": "hint", role: "status", text: flash }) : null,
    el("details", pend ? { open: "open" } : null,
      el("summary", { text: s.file.present ? "Sign in again" : "Add a sign-in" }),
      s.canUpload ? el("div", null,
        el("p", { "class": "hint", text: "Easiest: get a one-time command, run it on a computer with a screen, and sign in in the window that opens. The session is sent here when you finish, and nothing is left on that computer." }),
        el("div", { "class": "signrow" }, getCmd), cmdBox,
        el("p", { "class": "hint", text: "Or upload the file yourself (the same command without --to and --code saves one):" }),
        el("div", { "class": "signrow" }, pick, upload))
        : el("div", { "class": "hint", text: "This server has no place to keep a sign-in (it started without --auth)." }),
      el("p", { "class": "hint", text: "Pages on this site can't read your Microsoft or Zoom cookies, which is why the sign-in happens in a window on your computer." })),
    el("div", { "class": "signrow" }, check, remove), msg);
}
function loadSignins() {
  var box = document.getElementById("signlist");
  return aapi("GET", "/api/admin/sessions").then(function (list) {
    fill.apply(null, [box].concat(list.map(signCard)));
    var n = list.filter(function (s) { return s.state === "expired" || s.state === "error" || (s.state === "missing" && !s.optional); }).length;
    var b = document.getElementById("b-sign"); b.hidden = !n; b.textContent = String(n);
  }, function (e) { fill(box, el("div", { "class": "empty", text: e.message })); });
}
function goTab(t) { if (location.hash !== "#" + t) location.hash = "#" + t; else showTab(); }
window.addEventListener("hashchange", showTab);

// --- overview: what the app is doing now, what needs a person, what's next ---
var lastRecs = [], feedsNow = [], reviewCount = 0, sessionNow = null;
var reports = null;
var checks = { Recorder: null, Recordings: null, Reports: null, Sources: null, Approvals: null };
function checked(name, ok) {
  checks[name] = ok;
  if (curTab() === "overview") renderOverview();
}
function line(pillEl, title, sub, actions, pct) {
  return el("div", { "class": "row" }, el("div", { "class": "title" }, pillEl, title), actions || el("div", null),
    sub ? el("div", { "class": "sub", text: sub }) : null,
    pct !== undefined && pct !== null ? el("div", { "class": "bar", role: "progressbar", "aria-valuenow": String(pct), "aria-valuemin": "0", "aria-valuemax": "100" }, el("i", { style: "width:" + pct + "%" })) : null);
}
function renderOverview() {
  var now = [], next = [], attn = [];
  function statusFor(key) {
    return el("div", { "class": "empty", text: checks[key] === null ? "Loading…" : "Unable to load. Retrying automatically." });
  }
  var live = lastJobs.filter(function (j) { return j.status === "running" || j.status === "stopping"; });
  live.forEach(function (j) {
    var r = lastRecs.filter(function (x) { return x.slug === j.slug; })[0];
    var sub = (j.status === "stopping" ? "Stopping, stitching the video" : "Recording") + (r ? " · " + r.parts.length + (r.parts.length === 1 ? " part" : " parts") : "") +
      (j.launchedAt ? " · since " + fmt(j.launchedAt) : "");
    now.push(line(pill(j.status), jobName(j), sub, el("div", { "class": "actions" },
      el("button", { text: "Watch", on: { click: function () { goTab("recordings"); watch(j.id); } } }))));
  });
  lastRecs.forEach(function (r) {
    var t = r.transcript;
    if (t && t.status !== "done" && t.status !== "failed") {
      now.push(line(el("span", { "class": "pill s-queued", text: "transcribing" }), recName(r),
        (t.stage || "working") + (t.progress !== null && t.progress !== undefined ? " · " + t.progress + "%" : "") + (t.updated ? " · updated " + ago(t.updated) : ""), null, t.progress));
    } else if (!t && r.video && !r.active && r.public !== undefined) {
      var waiting = r.video && !r.files.transcript;
      if (waiting) now.push(line(el("span", { "class": "pill s-scheduled", text: "waiting" }), recName(r), "Video ready, waiting for the transcriber"));
    }
  });
  var feedBusy = feedsNow.filter(function (f) { return f.running; });
  feedBusy.forEach(function (f) { now.push(line(el("span", { "class": "pill s-running", text: "feed" }), f.name, "Checking for meetings")); });
  fill.apply(null, [document.getElementById("now")].concat(!checks.Recordings ? [statusFor("Recordings")] : now.length ? now : [el("div", { "class": "empty", text: "Idle. Nothing is being captured or transcribed." })]));

  lastJobs.filter(function (j) { return j.status === "scheduled" || j.status === "queued"; })
    .sort(function (a, b) { return a.start.localeCompare(b.start); }).slice(0, 6).forEach(function (j) {
      next.push(line(pill(j.status), jobName(j), fmt(j.start) + " · meeting " + j.meetingId, el("div", { "class": "actions" },
        el("button", { text: "Edit", on: { click: function () { goTab("captures"); startEdit(j); } } }))));
    });
  fill.apply(null, [document.getElementById("next")].concat(!checks.Recordings ? [statusFor("Recordings")] : next.length ? next : [el("div", { "class": "empty", text: "No captures scheduled." })]));

  var week = Date.now() - 3 * 86400000;
  if (reports && (reports.open || reports.suggestions)) {
    var summary = [];
    if (reports.open) summary.push(reports.open + (reports.open === 1 ? " open report" : " open reports"));
    if (reports.suggestions) summary.push(reports.suggestions + (reports.suggestions === 1 ? " speaker suggestion" : " speaker suggestions"));
    attn.push(line(el("span", { "class": "pill " + (reports.private ? "s-failed" : "s-queued"), text: reports.private ? "privacy" : "review" }),
      summary.join(" · "), reports.private ? reports.private + " about private information" : "",
      el("a", { href: "/admin/flags", text: "Review" })));
  }
  if (sessionNow && (sessionNow.checking || sessionNow.state === "unchecked"))
    attn.push(line(el("span", { "class": "pill s-stopping", text: "login" }), sessionNow.checking ? "Checking Zoom sign-in" : "Zoom sign-in has not been checked", "", el("a", { href: "#signins", text: "Sign-ins" })));
  else if (sessionNow && (sessionNow.state === "expired" || sessionNow.state === "missing" || sessionNow.state === "error"))
    attn.push(line(el("span", { "class": "pill s-failed", text: "login" }), "Zoom login " + (LOGIN_TEXT[sessionNow.state] || sessionNow.state), sessionNow.detail || ""));
  lastJobs.filter(function (j) { return (j.status === "failed" || (j.outcome && ["blocked", "invalid_link", "email_required", "not_started", "failed"].indexOf(j.outcome) >= 0)) && new Date(j.endedAt || j.start).getTime() > week; })
    .forEach(function (j) {
      attn.push(line(pill(j.outcome || j.status), jobName(j), (j.error || "") + (j.error ? " · " : "") + fmt(j.endedAt || j.start), el("div", { "class": "actions" },
        el("button", { text: "Find recording", on: { click: function () { revealRow("captures", "job-" + j.id); } } }))));
    });
  lastRecs.forEach(function (r) {
    if (r.transcript && r.transcript.status === "failed") attn.push(line(el("span", { "class": "pill s-failed", text: "transcript" }), recName(r), r.transcript.error || "Transcription failed", el("div", { "class": "actions" },
      el("button", { text: "Find transcript", on: { click: function () { revealRow("recordings", "rec-" + r.slug); } } }))));
  });
  feedsNow.filter(function (f) { return f.health === "failing" || f.health === "unhealthy"; }).forEach(function (f) {
    attn.push(line(el("span", { "class": "pill s-" + (f.health === "unhealthy" ? "failed" : "stopping"), text: "feed" }), f.name, "Failing" + (f.health === "unhealthy" ? " for over 24 h" : ""), el("div", { "class": "actions" },
      el("a", { href: "/admin/feeds", text: "Feeds" }))));
  });
  if (reviewCount) attn.push(line(el("span", { "class": "pill s-queued", text: "review" }), reviewCount + (reviewCount === 1 ? " meeting" : " meetings") + " waiting for approval", "", el("div", { "class": "actions" },
    el("a", { href: "/admin/feeds#review", text: "Review" }))));
  var unavailable = Object.keys(checks).filter(function (k) { return checks[k] === false; });
  if (unavailable.length) attn.push(el("div", { "class": "msg err", text: "Couldn’t refresh " + unavailable.join(", ") + ". Retrying automatically." }));
  if (Object.values(checks).includes(null)) attn.push(el("div", { "class": "hint", text: "Checking outstanding work…" }));
  fill.apply(null, [document.getElementById("attn")].concat(attn.length ? attn : [el("div", { "class": "ok-line", text: "No outstanding reports, approvals or recent failures." })]));
  var HEALTH_PILL = { ok: ["healthy", "done"], failing: ["failing", "stopping"], unhealthy: ["failing for over a day", "failed"], "new": ["not run yet", "stopped"], disabled: ["off", "stopped"] };
  var fs = feedsNow.map(function (f) {
    var h = HEALTH_PILL[f.health] || [f.health, "stopped"];
    return line(el("span", { "class": "pill s-" + h[1], text: h[0] }), f.name, f.parserLabel + (f.lastRunAt ? " · checked " + ago(f.lastRunAt) : " · never checked"));
  });
  var anyOff = feedsNow.some(function (f) { return f.health === "disabled"; });
  fill.apply(null, [document.getElementById("feedsum")].concat(!checks.Sources ? [statusFor("Sources")] : fs.length ? fs : [el("div", { "class": "empty", text: "No feeds yet. Add one on the Feeds page." })],
    anyOff ? [el("div", { "class": "hint", text: "A feed that is off isn't checked. Meetings it found earlier stay on the site, but nothing new or changed comes from it." })] : []));
  var br = document.getElementById("b-review");
  br.hidden = !reviewCount; br.textContent = String(reviewCount);
}
function loadOverviewExtra() {
  loadFlagBadge().then(function (c) { reports = c; checked("Reports", true); }, function () { checked("Reports", false); });
  aapi("GET", "/api/admin/feeds").then(function (d) { feedsNow = Array.isArray(d) ? d : (d.feeds || []); checked("Sources", true); }, function () { checked("Sources", false); });
  aapi("GET", "/api/admin/backlog").then(function (b) {
    var parts = [];
    if (b.transcripts.working) parts.push(b.transcripts.working + (b.transcripts.working === 1 ? " transcript being made" : " transcripts being made"));
    if (b.transcripts.waiting) parts.push(b.transcripts.waiting + (b.transcripts.waiting === 1 ? " waiting for a transcript" : " waiting for transcripts") + " (oldest " + fmt(b.transcripts.oldestWaiting) + ")");
    if (b.copies.waiting) parts.push(b.copies.waiting + (b.copies.waiting === 1 ? " waiting for smaller copies" : " waiting for smaller copies") + " (oldest " + fmt(b.copies.oldestWaiting) + ")");
    if (b.transcripts.failed) parts.push(b.transcripts.failed + " transcript " + (b.transcripts.failed === 1 ? "failed" : "failures"));
    fill(document.getElementById("backlog"), el("span", null, parts.length ? "Backlog: " + parts.join(" · ") : "Nothing waiting for the transcriber or the encoder."));
  }, function () {});
  aapi("GET", "/api/admin/meetings?view=review").then(function (d) { reviewCount = (Array.isArray(d) ? d : (d.meetings || [])).length; checked("Approvals", true); }, function () { checked("Approvals", false); });
  aapi("GET", "/api/admin/audit?limit=8").then(function (d) {
    fill.apply(null, [document.getElementById("recent")].concat(d.entries.length ? d.entries.map(function (e) {
      return el("div", { "class": "row" }, el("div", { "class": "title", text: describeAudit(e) }),
        el("div", null), el("div", { "class": "sub", text: fmt(e.at) + " · " + e.actor }));
    }) : [el("div", { "class": "empty", text: "Nothing yet." })]));
  }, function () {});
}
function showingRecordings() { return ["overview", "captures", "recordings"].includes(curTab()); }
showTab();
setInterval(function () {
  if (document.hidden) return;
  if (curTab() === "overview") loadOverviewExtra();
  else loadFlagBadge().catch(function () {});
}, 15000);
setInterval(function () {
  if (document.hidden) return;
  if (showingRecordings()) refresh();
  if (curTab() === "audit" && !auditOlder) loadAudit();
}, 5000);
</script>
</body>
</html>
`;
