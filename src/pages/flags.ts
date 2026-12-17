/**
 * /admin/flags: reports readers made on transcript lines. Show one reported line at a time: where it is (a link to the moment),
 * what it says, the reports (reason, comment), and what to do: correct the words (kept beside the transcript, edits.ts), say it was fixed
 * some other way (a speaker renamed in the transcript), or dismiss it. Handled ones can be reopened.
 *
 * Same rules as the other pages: String.raw, so no backticks or dollar-brace in the script; data only via textContent; listeners in
 * the script (CSP). The list is only reloaded after an action, never on a timer: a reload would close the form someone is typing in.
 */
import { ADMIN_HEADER, ADMIN_CSS, ADMIN_JS } from "./adminNav.js";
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
${ADMIN_CSS}
main { padding: 16px 24px 40px; max-width: 1000px; margin: 0 auto; }
@media (max-width: 900px) { main { padding: 12px 16px 32px; } }
.filters { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin: 10px 0 14px; }
.filters select { width: auto; max-width: 100%; }
#f-meeting { flex: 1 1 240px; min-width: 0; }
#queue { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin: 12px 0; }
#queue[hidden] { display: none; }
#position { margin-right: auto; font-weight: 700; font-variant-numeric: tabular-nums; }
#line-picker { min-width: 0; flex: 1 1 260px; }
#queue button, #queue select, .acts button { min-height: 44px; }
main h1 { margin: 0; font-size: 26px; }
#sugsec { margin-top: 24px; }
@media (max-width: 640px) { #line-picker { flex-basis: 100%; order: 2; } }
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
${ADMIN_HEADER}
<main>
  <h1>Transcript reports</h1>
  <span class="hint" id="count" role="status"></span>
  <div class="filters">
    <label for="f-status" class="hint">Show</label>
    <select id="f-status"><option value="open">Open</option><option value="resolved">Fixed</option><option value="dismissed">Dismissed</option><option value="all">All</option></select>
    <select id="f-reason" aria-label="Reason"><option value="">Any reason</option></select>
    <select id="f-meeting" aria-label="Meeting"><option value="">All meetings</option></select>
  </div>
  <div id="queue" hidden>
    <span id="position" role="status"></span>
    <select id="line-picker" aria-label="Reported line"></select>
    <button id="prev-line">Previous</button>
    <button id="next-line">Next</button>
  </div>
  <div id="result" role="status"></div>
  <div id="list"><div class="empty">Loading...</div></div>
  <button id="more-reports" hidden>Load more reports</button>
  <section id="sugsec" hidden>
    <h2>Suggested speaker names</h2>
    <p class="hint">Readers suggested who a voice is. Accept a name (you can fix its spelling first) and it becomes the voice's name everywhere, as if you had typed it in the transcript; reject one that is wrong. Nothing a reader suggests is shown until you accept it.</p>
    <div id="suggestions"></div>
  </section>
</main>
<script>
"use strict";
var TZ = __TZ__;
${BASE_JS}
${ADMIN_JS}
function aapi(method, url, body) { return api(method, url, body, true); }
function $(id) { return document.getElementById(id); }
var queue = [], rows = [], position = 0, requestId = 0;
var drafts = new Map();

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
  function done(p) {
    c.querySelectorAll("button").forEach(function (b) { b.disabled = true; });
    return p.then(function () {
      drafts.delete(f.id);
      $("result").textContent = "Updated " + f.meetingTitle + " at " + hms(f.start) + ".";
      return load(false, true);
    }, function (e) {
      c.querySelectorAll("button").forEach(function (b) { b.disabled = false; });
      msg.className = "msg err"; msg.textContent = e.message;
    });
  }
  if (!open) {
    c.appendChild(el("div", { "class": "done", text: (f.note || "Handled") + (f.resolvedBy ? " · " + f.resolvedBy : "") + (f.resolvedAt ? " · " + ago(f.resolvedAt) : "") }));
    c.appendChild(el("div", { "class": "acts" }, el("button", { type: "button", text: "Reopen", on: { click: function () { done(aapi("POST", "/api/admin/flags/" + f.id + "/reopen", {})); } } }), msg));
    return c;
  }
  // Correct the words.
  var text = el("textarea", { "aria-label": "Corrected words", maxlength: "1000" });
  text.value = f.text;
  var note = el("input", { type: "text", maxlength: "500", placeholder: "Note (optional)", "aria-label": "Note" });
  var corr = el("div", { "class": "panel", hidden: "hidden" }, el("div", { "class": "hint", text: "Saving updates this line on the public page, in search and in downloads." }), text, note,
    el("div", { "class": "acts" }, el("button", { type: "button", "class": "primary", text: "Save the correction", on: { click: function () {
      msg.className = "msg"; msg.textContent = "Saving...";
      done(aapi("POST", "/api/admin/flags/" + f.id + "/resolve", { action: "corrected", text: text.value, note: note.value }));
    } } }), el("button", { type: "button", text: "Cancel", on: { click: function () { corr.hidden = true; text.value = f.text; note.value = ""; drafts.delete(f.id); } } })));
  var dnote = el("input", { type: "text", maxlength: "500", placeholder: "Why (optional)", "aria-label": "Why dismissed" });
  var dis = el("div", { "class": "panel", hidden: "hidden" }, dnote,
    el("div", { "class": "acts" }, el("button", { type: "button", "class": "danger", text: "Dismiss the report", on: { click: function () {
      done(aapi("POST", "/api/admin/flags/" + f.id + "/resolve", { action: "dismissed", note: dnote.value }));
    } } }), el("button", { type: "button", text: "Cancel", on: { click: function () { dis.hidden = true; dnote.value = ""; drafts.delete(f.id); } } })));
  var speakerHint = g.reports.some(function (r) { return r.reason === "speaker"; });
  var acts = el("div", { "class": "acts" },
    speakerHint ? el("a", { "class": "action primary", href: "/m/" + encodeURIComponent(f.meetingSlug) + "?t=" + Math.floor(f.start) + "#speakers", target: "_blank", rel: "noopener", text: "Rename the voice in the transcript" }) : null,
    el("button", { type: "button", "class": speakerHint ? null : "primary", text: "Correct the words", on: { click: function () { corr.hidden = false; dis.hidden = true; text.focus(); } } }),
    el("button", { type: "button", text: "Mark fixed", title: "Dealt with another way (a speaker renamed, the clip re-checked)", on: { click: function () { done(aapi("POST", "/api/admin/flags/" + f.id + "/resolve", { action: "fixed" })); } } }),
    el("button", { type: "button", text: "Dismiss", on: { click: function () { dis.hidden = false; corr.hidden = true; dnote.focus(); } } }));
  c.appendChild(el("div", { "class": "hint", text: "A decision applies to every open report on this line." }));
  var draft = drafts.get(f.id);
  if (draft) {
    text.value = draft.text; note.value = draft.note; dnote.value = draft.dismiss;
    corr.hidden = draft.correcting === false; dis.hidden = !corr.hidden;
  }
  c.addEventListener("input", function () {
    drafts.set(f.id, { text: text.value, note: note.value, dismiss: dnote.value, correcting: !corr.hidden });
  });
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

function selectLine(index) {
  position = Math.max(0, Math.min(index, queue.length - 1));
  $("queue").hidden = !queue.length;
  if (!queue.length) {
    var empty = rows.length ? "No lines match these filters." : $("f-status").value === "open" ? "Nothing to review. Reader reports will appear here." : "Nothing here.";
    fill($("list"), el("div", { "class": "empty", text: empty }));
    return;
  }
  $("line-picker").selectedIndex = position;
  $("position").textContent = "Line " + (position + 1) + " of " + queue.length;
  $("prev-line").disabled = position === 0;
  $("next-line").disabled = position === queue.length - 1;
  fill($("list"), card(queue[position]));
}

// Filter groups, not individual reports. Resolving a line also resolves reports with other reasons.
function filterLines(index) {
  var reason = $("f-reason").value, meeting = $("f-meeting").value;
  queue = groups(rows).filter(function (g) {
    return (!meeting || meeting === g.first.meetingSlug) && (!reason || g.reports.some(function (r) { return r.reason === reason; }));
  });
  fill($("line-picker"));
  queue.forEach(function (g, i) {
    var f = g.first;
    var reasons = Array.from(new Set(g.reports.map(function (r) { return r.reasonLabel; })));
    $("line-picker").appendChild(el("option", { value: String(i), text: hms(f.start) + " · " + reasons.join(", ") + " · " + f.meetingTitle }));
  });
  selectLine(index);
}

function load(more, focus) {
  var seq = ++requestId;
  var status = $("f-status").value;
  // After resolving a line, refresh as many pages as the reviewer had loaded.
  var pages = more ? 1 : Math.max(1, Math.ceil(rows.length / 200));
  var offset = more ? rows.length : 0;
  $("more-reports").disabled = true;
  function batch(start, left) {
    return aapi("GET", "/api/admin/flags?status=" + encodeURIComponent(status) + "&limit=200&offset=" + start).then(function (d) {
      if (seq !== requestId || left === 1 || d.flags.length < 200) return d;
      return batch(start + 200, left - 1).then(function (rest) {
        d.flags = d.flags.concat(rest.flags);
        return d;
      });
    });
  }
  return batch(offset, pages).then(function (d) {
    if (seq !== requestId) return;
    setBadge(d.counts);
    if (!$("f-reason").options[1]) Object.keys(d.reasons).forEach(function (k) { $("f-reason").appendChild(el("option", { value: k, text: d.reasons[k] })); });
    rows = more ? rows.concat(d.flags) : d.flags;
    var meetings = new Map(), selected = $("f-meeting").value;
    rows.forEach(function (r) { meetings.set(r.meetingSlug, r.meetingTitle); });
    fill($("f-meeting"), el("option", { value: "", text: "All meetings" }));
    meetings.forEach(function (title, slug) { $("f-meeting").appendChild(el("option", { value: slug, text: title })); });
    if (meetings.has(selected)) $("f-meeting").value = selected;
    var total = status === "all" ? d.counts.open + d.counts.resolved + d.counts.dismissed : d.counts[status];
    $("more-reports").hidden = rows.length >= total;
    $("more-reports").disabled = false;
    $("count").textContent = d.counts.open + " open · " + d.counts.resolved + " fixed · " + d.counts.dismissed + " dismissed" +
      (rows.length < total ? " · Filtering the first " + rows.length + " reports" : "");
    filterLines(position);
    if (focus) $(queue.length ? "line-picker" : "f-status").focus();
  }, function (e) {
    if (seq !== requestId) return;
    rows = []; queue = [];
    $("queue").hidden = $("more-reports").hidden = true;
    fill($("list"), el("div", { "class": "msg err", text: "Couldn’t load reports. " + e.message }),
      el("button", { text: "Retry", on: { click: function () { load(); } } }));
  });
}
$("prev-line").addEventListener("click", function () { selectLine(position - 1); });
$("next-line").addEventListener("click", function () { selectLine(position + 1); });
$("line-picker").addEventListener("change", function () { selectLine(this.selectedIndex); });
$("f-status").addEventListener("change", function () {
  position = 0; rows = []; queue = [];
  $("queue").hidden = true;
  $("result").textContent = "";
  fill($("list"), el("div", { "class": "empty", text: "Loading…" }));
  load();
});
$("f-reason").addEventListener("change", function () { filterLines(0); });
$("f-meeting").addEventListener("change", function () { filterLines(0); });
$("more-reports").addEventListener("click", function () { load(true); });
renderMe($("me"), true);
load();
loadSuggestions();
</script>
</body>
</html>
`;
