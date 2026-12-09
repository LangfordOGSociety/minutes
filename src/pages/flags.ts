/**
 * /admin/flags: reports readers made on transcript lines. Each line with open reports is a card: where it is (a link to the moment),
 * what it says, the reports (reason, comment), and what to do: correct the words (kept beside the transcript, edits.ts), say it was fixed
 * some other way (a speaker renamed in the transcript), or dismiss it. Handled ones can be reopened.
 *
 * Same rules as the other pages: String.raw, so no backticks or dollar-brace in the script; data only via textContent; listeners in
 * the script (CSP). The list is only reloaded after an action, never on a timer: a reload would close the form someone is typing in.
 */
import { BASE_CSS, BASE_JS } from "./common.js";

export const FLAGS_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reports · minutes</title>
<link rel="icon" href="data:,">
<style>
${BASE_CSS}
main { padding: 16px 24px 40px; max-width: 1000px; margin: 0 auto; }
@media (max-width: 900px) { main { padding: 12px 16px 32px; } }
.tabs { display: flex; gap: 4px; flex-wrap: wrap; padding: 0 24px; background: var(--panel); border-bottom: 1px solid var(--line); }
.tabs a { padding: 10px 14px; text-decoration: none; color: var(--muted); border-bottom: 2px solid transparent; margin-bottom: -1px; font-size: 14px; }
.tabs a:hover { color: var(--ink); }
.tabs a[aria-current] { color: var(--ink); font-weight: 600; border-bottom-color: var(--accent); }
.tabs .badge { display: inline-block; min-width: 18px; padding: 0 5px; margin-left: 6px; border-radius: 999px; background: var(--live); color: #fff; font-size: 11px; text-align: center; }
.tabs .badge.bad { background: var(--bad); }
.tabs .badge[hidden] { display: none; }
@media (max-width: 900px) { .tabs { padding: 0 12px; flex-wrap: nowrap; overflow-x: auto; } .tabs a { white-space: nowrap; } }
.filters { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin: 10px 0 14px; }
.filters select { width: auto; }
.card { border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; background: var(--panel); }
.card.urgent { border-color: var(--bad); }
.card .head { display: flex; gap: 8px 12px; flex-wrap: wrap; align-items: baseline; }
.card .head a { font-weight: 650; }
.quote { margin: 8px 0; padding: 8px 12px; border-left: 3px solid var(--line); background: var(--bg); border-radius: 0 6px 6px 0; overflow-wrap: anywhere; }
.spk { font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--line); }
.rep { padding: 6px 0; border-top: 1px solid var(--line); font-size: 14px; }
.rep .why { font-weight: 600; }
.rep .why.hot { color: var(--bad); }
.rep .by { color: var(--muted); font-size: 12px; }
.rep .cmt { white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 2px; }
.acts { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; align-items: center; }
.panel { margin-top: 10px; display: grid; gap: 6px; }
.panel[hidden] { display: none; }
textarea { width: 100%; min-height: 70px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 7px; background: var(--bg); color: var(--ink); font: inherit; }
.done { color: var(--muted); font-size: 13px; margin-top: 8px; }
</style>
</head>
<body>
<header>
  <h1><a href="/admin">minutes</a> <small class="meta">admin</small></h1>
  <span class="me" id="me"></span>
</header>
<nav class="tabs" id="tabs" aria-label="Admin">
  <a href="/admin#overview">Overview</a>
  <a href="/admin#captures">Captures</a>
  <a href="/admin#recordings">Recordings</a>
  <a href="/admin#people">People &amp; access</a>
  <a href="/admin#signins">Sign-ins</a>
  <a href="/admin#audit">Audit log</a>
  <a href="/admin/feeds">Feeds</a>
  <a href="/admin/flags" aria-current="page">Reports<span class="badge" id="b-flags" hidden></span></a>
  <a href="/admin/training">Training</a>
  <a href="/admin/words">Words</a>
</nav>
<main>
  <section id="sugsec" hidden>
    <h2>Suggested speaker names</h2>
    <p class="hint">Readers suggested who a voice is. Accept a name (you can fix its spelling first) and it becomes the voice's name everywhere, as if you had typed it in the transcript; reject one that is wrong. Nothing a reader suggests is shown until you accept it.</p>
    <div id="suggestions"></div>
  </section>
  <h2>Reports on transcripts</h2>
  <p class="hint">Readers flag a transcript line they think is wrong. Correct the words (shown on the public page, in search and in downloads straight away, and kept beside the transcript so a re-run doesn't lose them), say it was fixed another way, or dismiss it. Readers never see these reports.</p>
  <div class="filters">
    <label for="f-status" class="hint">Show</label>
    <select id="f-status"><option value="open">Open</option><option value="resolved">Fixed</option><option value="dismissed">Dismissed</option><option value="all">All</option></select>
    <select id="f-reason" aria-label="Reason"><option value="">Any reason</option></select>
    <span class="hint" id="count" role="status"></span>
  </div>
  <div id="list"><div class="empty">Loading...</div></div>
</main>
<script>
"use strict";
var TZ = __TZ__;
${BASE_JS}
function aapi(method, url, body) { return api(method, url, body, true); }
function $(id) { return document.getElementById(id); }
var REASONS = {}, COUNTS = null;

function setBadge(c) {
  var b = $("b-flags"), n = c.open + (c.suggestions || 0);
  b.hidden = !n;
  b.textContent = String(n);
  b.className = "badge" + (c.private ? " bad" : "");
  b.title = c.private ? c.private + " report(s) of private information" : "";
}

// One card per line: the reports of a line, and what can be done with them together.
function groups(flags) {
  var out = [], by = {};
  flags.forEach(function (f) {
    var k = f.recSlug + "|" + f.start + "|" + (f.status === "open" ? "o" : f.status);
    if (!by[k]) { by[k] = { first: f, reports: [] }; out.push(by[k]); }
    by[k].reports.push(f);
  });
  return out;
}

function card(g) {
  var f = g.first, open = f.status === "open";
  var hot = g.reports.some(function (r) { return r.reason === "private" || r.reason === "offensive"; });
  var link = el("a", { href: "/m/" + encodeURIComponent(f.meetingSlug) + "?t=" + Math.floor(f.start), target: "_blank", rel: "noopener", text: f.meetingTitle + " at " + hms(f.start) });
  var head = el("div", { "class": "head" }, link, f.speaker ? el("span", { "class": "spk", text: f.speaker }) : null,
    el("span", { "class": "hint", text: g.reports.length + (g.reports.length === 1 ? " report" : " reports") }),
    open ? null : el("span", { "class": "pill " + (f.status === "dismissed" ? "s-stopped" : "s-done"), text: f.status === "dismissed" ? "dismissed" : "fixed" }));
  var reps = g.reports.map(function (r) {
    return el("div", { "class": "rep" },
      el("span", { "class": "why" + (r.reason === "private" || r.reason === "offensive" ? " hot" : ""), text: r.reasonLabel }),
      el("span", { "class": "by", text: " · " + ago(r.createdAt) + (r.byAccount ? " · signed in" : "") }),
      r.comment ? el("div", { "class": "cmt", text: r.comment }) : null);
  });
  var c = el("div", { "class": "card" + (hot && open ? " urgent" : "") }, head, el("div", { "class": "quote", text: f.text }));
  reps.forEach(function (r) { c.appendChild(r); });
  var msg = el("div", { "class": "msg", role: "status" });
  function done(p) { return p.then(function () { load(); }, function (e) { msg.className = "msg err"; msg.textContent = e.message; }); }
  if (!open) {
    c.appendChild(el("div", { "class": "done", text: (f.note || "Handled") + (f.resolvedBy ? " · " + f.resolvedBy : "") + (f.resolvedAt ? " · " + ago(f.resolvedAt) : "") }));
    c.appendChild(el("div", { "class": "acts" }, el("button", { type: "button", text: "Reopen", on: { click: function () { done(aapi("POST", "/api/admin/flags/" + f.id + "/reopen", {})); } } }), msg));
    return c;
  }
  // Correct the words.
  var text = el("textarea", { "aria-label": "Corrected words", maxlength: "1000" });
  text.value = f.text;
  var note = el("input", { type: "text", maxlength: "500", placeholder: "Note (optional)", "aria-label": "Note" });
  var corr = el("div", { "class": "panel", hidden: "hidden" }, el("div", { "class": "hint", text: "The words of this line, as they should read. Replaces the line's text everywhere it is shown; the transcriber's own file is not changed." }), text, note,
    el("div", { "class": "acts" }, el("button", { type: "button", "class": "primary", text: "Save the correction", on: { click: function () {
      msg.className = "msg"; msg.textContent = "Saving...";
      done(aapi("POST", "/api/admin/flags/" + f.id + "/resolve", { action: "corrected", text: text.value, note: note.value }));
    } } }), el("button", { type: "button", text: "Cancel", on: { click: function () { corr.hidden = true; } } })));
  var dnote = el("input", { type: "text", maxlength: "500", placeholder: "Why (optional)", "aria-label": "Why dismissed" });
  var dis = el("div", { "class": "panel", hidden: "hidden" }, dnote,
    el("div", { "class": "acts" }, el("button", { type: "button", "class": "danger", text: "Dismiss the report", on: { click: function () {
      done(aapi("POST", "/api/admin/flags/" + f.id + "/resolve", { action: "dismissed", note: dnote.value }));
    } } }), el("button", { type: "button", text: "Cancel", on: { click: function () { dis.hidden = true; } } })));
  var speakerHint = g.reports.some(function (r) { return r.reason === "speaker"; });
  var acts = el("div", { "class": "acts" },
    el("button", { type: "button", text: "Correct the words", on: { click: function () { corr.hidden = false; dis.hidden = true; text.focus(); } } }),
    speakerHint ? el("a", { href: "/m/" + encodeURIComponent(f.meetingSlug) + "?t=" + Math.floor(f.start) + "#speakers", target: "_blank", rel: "noopener", text: "Rename the voice in the transcript" }) : null,
    el("button", { type: "button", text: "Mark fixed", title: "Dealt with another way (a speaker renamed, the clip re-checked)", on: { click: function () { done(aapi("POST", "/api/admin/flags/" + f.id + "/resolve", { action: "fixed" })); } } }),
    el("button", { type: "button", text: "Dismiss", on: { click: function () { dis.hidden = false; corr.hidden = true; dnote.focus(); } } }));
  c.appendChild(acts); c.appendChild(corr); c.appendChild(dis); c.appendChild(msg);
  return c;
}

// Names readers suggested for voices still called "Speaker N": one card per voice, its names by how many readers said them.
function suggestionCard(v) {
  var c = el("div", { "class": "card" });
  c.appendChild(el("div", { "class": "head" },
    el("a", { href: "/m/" + encodeURIComponent(v.meetingSlug) + (v.first ? "?t=" + Math.floor(v.first.t) : ""), target: "_blank", rel: "noopener", text: v.meetingTitle + (v.first ? " at " + hms(v.first.t) : "") }),
    el("span", { "class": "spk", text: v.label }),
    el("span", { "class": "hint", text: v.seconds ? hms(v.seconds) + " spoken · " + v.segments + (v.segments === 1 ? " line" : " lines") : "" })));
  if (v.first) c.appendChild(el("div", { "class": "quote", text: v.first.text }));
  if (v.named) c.appendChild(el("div", { "class": "msg err", text: "This voice is named " + v.named + " now. Reject these, or rename it in the transcript." }));
  v.names.forEach(function (n) {
    var msg = el("div", { "class": "msg", role: "status" });
    var inp = el("input", { type: "text", maxlength: "60", "aria-label": "Name to use", value: n.name });
    function go(p) { return p.then(function () { loadSuggestions(); load(); }, function (e) { msg.className = "msg err"; msg.textContent = e.message; }); }
    var row = el("div", { "class": "rep" },
      el("div", { "class": "why", text: n.count + (n.count === 1 ? " reader says" : " readers say") + (n.byAccount ? " (" + n.byAccount + " signed in)" : "") }));
    n.notes.slice(0, 5).forEach(function (t) { row.appendChild(el("div", { "class": "cmt", text: t })); });
    row.appendChild(el("div", { "class": "acts" }, inp,
      el("button", { type: "button", "class": "primary", text: "Accept this name", disabled: v.named ? "disabled" : null, on: { click: function () {
        msg.className = "msg"; msg.textContent = "Saving...";
        go(aapi("POST", "/api/admin/speaker-suggestions/" + n.id + "/accept", { name: inp.value }));
      } } }),
      el("button", { type: "button", "class": "danger", text: "Reject", on: { click: function () { go(aapi("POST", "/api/admin/speaker-suggestions/" + n.id + "/reject", {})); } } })));
    row.appendChild(msg);
    c.appendChild(row);
  });
  return c;
}
function loadSuggestions() {
  return aapi("GET", "/api/admin/speaker-suggestions").then(function (d) {
    $("sugsec").hidden = !d.voices.length;
    var box = $("suggestions");
    fill(box);
    d.voices.forEach(function (v) { box.appendChild(suggestionCard(v)); });
  }, function () {});
}

function load() {
  var q = "?status=" + encodeURIComponent($("f-status").value) + ($("f-reason").value ? "&reason=" + encodeURIComponent($("f-reason").value) : "");
  return aapi("GET", "/api/admin/flags" + q).then(function (d) {
    COUNTS = d.counts; setBadge(d.counts);
    if (!$("f-reason").options[1]) Object.keys(d.reasons).forEach(function (k) { $("f-reason").appendChild(el("option", { value: k, text: d.reasons[k] })); });
    var gs = groups(d.flags), box = $("list");
    $("count").textContent = d.counts.open + " open · " + d.counts.resolved + " fixed · " + d.counts.dismissed + " dismissed";
    fill(box);
    if (!gs.length) box.appendChild(el("div", { "class": "empty", text: $("f-status").value === "open" ? "Nothing to review. Reports readers make on transcript lines appear here." : "Nothing here." }));
    gs.forEach(function (g) { box.appendChild(card(g)); });
  }, function (e) { fill($("list"), el("div", { "class": "msg err", text: "Can't show the reports: " + e.message })); });
}
$("f-status").addEventListener("change", load);
$("f-reason").addEventListener("change", load);
renderMe($("me"), true);
load();
loadSuggestions();
</script>
</body>
</html>
`;
