/**
 * / : what anyone may see. Upcoming meetings, past meetings with filters
 * (body, dates, search), and recent changes (announced, moved, cancelled,
 * documents added). Each meeting opens /m/:slug (pages/meeting.ts).
 *
 * Never join links, meeting IDs, the bot's display, logs, failed attempts
 * or the Zoom login state: the data comes from /api/meetings and
 * /api/changes, which only have the public fields (site.ts).
 *
 * Same String.raw rules as the other pages. __TZ__ is replaced at startup.
 */
import { BASE_CSS, BASE_JS, PUBLIC_CSS, PUBLIC_JS } from "./common.js";

export const PUBLIC_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>minutes: public meetings</title>
<meta name="description" content="Upcoming and past public meetings with video, transcripts and a record of every change.">
<link rel="icon" href="data:,">
<style>
${BASE_CSS}
${PUBLIC_CSS}
.hero { background: linear-gradient(112deg,#005e64,#003539 55%,#002023); color: white; padding: 36px 0 64px; }
.hero-inner, main.home { max-width: 1280px; margin: auto; padding-inline: 24px; }
.hero-inner { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; align-items: center; }
.hero h1 { font-size: clamp(32px,4vw,48px); margin: 6px 0 0; }
.hero .eyebrow { font-size: 12px; font-weight: 600; color: #d8f5f4; letter-spacing: .05em; text-transform: uppercase; }
.hero .hsearch { background: var(--panel); border-radius: 999px; padding: 5px; margin: 0; }
.hsearch input { background: transparent; border: none; padding: 10px 14px; border-radius: 999px; }
.hsearch button.primary { width: auto; margin: 0; }
main.home { padding-top: 0; display: grid; grid-template-columns: minmax(0,1.4fr) minmax(0,1fr); gap: 28px 48px; align-items: start; }
main.home:has(#chips[hidden]) { padding-top: 28px; }
.hero:has(+ main #chips[hidden]) { padding-bottom: 32px; }
.chips, #livenow, .side { grid-column: 1 / -1; }
.chips { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px 18px; margin-top: -34px;
  background: var(--panel); box-shadow: var(--shadow); border: 1px solid var(--line); border-radius: 18px; }
.chips .lab { font-weight: 700; font-size: 14px; margin-right: 8px; }
.chip[aria-pressed="true"] { background: var(--ink); color: var(--panel); border-color: var(--ink); }
.home > section { background: none; border: 0; padding: 0; margin: 0; box-shadow: none; }
.home h2 { font-size: clamp(23px,3vw,30px); }
.home .mcard { align-items: center; background: var(--panel); border-radius: 18px; padding: 16px; }
.home .list { gap: 12px; }
.home .mcard .ph { background: var(--tint); border: none; color: var(--accent); width: 40px; aspect-ratio: 1; border-radius: 50%; }
.home .mcard .ph .ico { width: 20px; height: 20px; }
.home .mcard .t { font-weight: 750; }
.home .filters { grid-template-columns: repeat(2,minmax(0,1fr)); }
.home .filters label { margin: 0; }
.jump { display: none; }
.sechead { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
#livenow { border-color: var(--live); }
#livenow h2 { color: var(--live); }
details.filt { margin-bottom: 12px; }
details.filt summary { cursor: pointer; color: var(--muted); font-size: 13px; margin-bottom: 8px; }
#updbox > summary { cursor: pointer; list-style: none; } #updbox > summary::-webkit-details-marker { display: none; }
#updbox > summary h2 { display: inline; margin: 0; } #updbox > summary::after { content: ' ▾'; color: var(--muted); } #updbox:not([open]) > summary::after { content: ' ▸'; }
#updbox[open] > summary { margin-bottom: 12px; }
@media (max-width: 900px) {
  .hero-inner, main.home { grid-template-columns: minmax(0,1fr); padding-inline: 16px; }
  .hero { padding: 24px 0 54px; }
  .jump { display: inline-block; font-size: 14px; font-weight: 700; }
  .chips { gap: 6px; padding: 10px; }
  .chips .lab { width: 100%; }
  .chip { padding: 8px; flex: 1; font-size: 13px; }
  .home .mcard { padding: 12px; }
  .home .mcard img.p { width: 76px; height: auto; }
}
@media (max-width: 380px) { .home .filters { grid-template-columns: minmax(0,1fr); } .chip { flex-basis: 42%; } }
</style>
</head>
<body>
<header>
  <a class="brand" href="/">Minutes</a>
  <span class="me" id="me"></span>
</header>
<div class="hero">
  <div class="hero-inner">
    <div><div class="eyebrow">Langford Open Governance Society</div><h1>Public meetings</h1></div>
    <form class="hsearch" action="/search" method="get" role="search">
      <input name="q" type="search" placeholder="Search transcripts" aria-label="Search transcripts" required maxlength="200">
      <input type="hidden" name="source" id="scope" disabled>
      <button class="primary" type="submit">Search</button>
    </form>
  </div>
</div>
<main class="home">
  <div class="chips" id="chips" role="group" aria-label="Municipality" hidden></div>
  <section id="livenow" hidden>
    <h2>Live now</h2>
    <div class="list" id="live"></div>
  </section>
  <section>
    <div class="sechead"><h2>Recent meetings</h2><a class="jump" href="#calendar">Upcoming ↓</a></div>
    <details class="filt" id="filt">
      <summary>Filter by meeting type, date or title</summary>
      <div class="filters">
        <label>Meeting type<select id="f-body"><option value="">All types</option></select></label>
        <label>Title contains<input id="f-q" type="search"></label>
        <label>From<input id="f-from" type="date"></label>
        <label>To<input id="f-to" type="date"></label>
      </div>
    </details>
    <div class="list" id="past"><div class="empty">Loading...</div></div>
    <div class="pager" id="ppager" hidden></div>
  </section>
  <section>
    <h2 id="calendar" tabindex="-1">Upcoming</h2>
    <div class="list" id="upcoming"><div class="empty">Loading...</div></div>
    <div class="pager" id="upager" hidden></div>
  </section>
  <aside class="side">
    <section>
      <details id="updbox" open>
        <summary><h2>Recent updates</h2></summary>
        <div id="updates"><div class="empty">Loading...</div></div>
      </details>
    </section>
  </aside>
</main>
<script>
"use strict";
var TZ = __TZ__;
${BASE_JS}
${PUBLIC_JS}
// Old shared links were /#<recording>: send them to the meeting's page.
if (location.hash.length > 1 && location.hash !== "#calendar") location.replace("/m/" + encodeURIComponent(decodeURIComponent(location.hash.slice(1))));

function offline(box, e) { fill(box, el("div", { "class": "empty", text: "Can't reach the server: " + e.message })); }

// The chosen municipality (chips) is remembered in the address: /?m=Langford.
var muni = new URLSearchParams(location.search).get("m") || "";
function syncScope() {
  var field = document.getElementById("scope");
  field.value = muni; field.disabled = !muni;
  document.querySelectorAll("#chips button").forEach(function (b) {
    b.setAttribute("aria-pressed", String(b.value === muni));
  });
  syncPublicLinks();
}
function setMuni(v) {
  if (muni === v) return;
  muni = v; upPage = 0; clearTimeout(timer);
  history.replaceState(null, "", v ? "/?m=" + encodeURIComponent(v) : "/");
  syncScope();
  ["upager", "ppager", "livenow"].forEach(function (id) { document.getElementById(id).hidden = true; });
  ["upcoming", "past", "updates"].forEach(function (id) { document.getElementById(id).textContent = "Loading..."; });
  loadUpcoming(); loadPast(0); loadUpdates();
}
function drawChips(sources) {
  var box = document.getElementById("chips");
  if (sources.length < 2 && !muni) return;
  box.hidden = false;
  box.appendChild(el("span", { "class": "lab", text: "Municipality" }));
  if (muni && sources.indexOf(muni) < 0) sources = sources.concat(muni);
  [""].concat(sources).forEach(function (s) {
    var label = s.replace(/ Council$/i, "");
    box.appendChild(el("button", { type: "button", "class": "chip", value: s,
      "aria-pressed": String(muni === s), text: !s ? "All" : sources.indexOf(label) >= 0 ? s : label,
      on: { click: function () { setMuni(s); } } }));
  });
}
// A slower response for a previous filter must never overwrite a newer selection.
var upRequest = 0, pastRequest = 0, updateRequest = 0;
var PAGE = 5, upPage = 0, upList = [], pastOffset = 0, pastTotal = 0;
// Previous / "1 to 5 of 12" / Next under a list. go(-1) and go(1) move a page.
function drawPager(id, from, count, total, go) {
  var box = document.getElementById(id);
  if (total <= PAGE) { fill(box); box.hidden = true; return; }
  box.hidden = false;
  var prev = el("button", { type: "button", text: "Previous", on: { click: function () { go(-1); } } });
  var next = el("button", { type: "button", text: "Next", on: { click: function () { go(1); } } });
  prev.disabled = from <= 0;
  next.disabled = from + count >= total;
  fill(box, prev, el("span", { "class": "pos", text: (from + 1) + " to " + (from + count) + " of " + total }), next);
}
function drawUpcoming() {
  var box = document.getElementById("upcoming");
  if (!upList.length) { fill(box, el("div", { "class": "empty", text: muni ? "No upcoming " + muni + " meetings listed." : "No upcoming meetings listed." })); drawPager("upager", 0, 0, 0); return; }
  var last = Math.max(0, Math.ceil(upList.length / PAGE) - 1);
  if (upPage > last) upPage = last;
  var slice = upList.slice(upPage * PAGE, upPage * PAGE + PAGE);
  fill.apply(null, [box].concat(slice.map(meetingCard)));
  drawPager("upager", upPage * PAGE, slice.length, upList.length, function (d) { upPage += d; drawUpcoming(); });
}
function loadUpcoming() {
  var request = ++upRequest;
  var box = document.getElementById("upcoming"), live = document.getElementById("live");
  return api("GET", "/api/meetings?scope=upcoming&limit=50" + (muni ? "&source=" + encodeURIComponent(muni) : "")).then(function (d) {
    if (request !== upRequest) return;
    var now = d.meetings.filter(function (m) { return m.stage === "live"; });
    var next = d.meetings.filter(function (m) { return m.stage !== "live"; });
    document.getElementById("livenow").hidden = !now.length;
    fill.apply(null, [live].concat(now.map(meetingCard)));
    upList = next;
    drawUpcoming();
  }, function (e) { if (request === upRequest) { document.getElementById("upager").hidden = true; offline(box, e); } });
}

var haveBodies = false, haveSources = false;
function pastQuery(offset) {
  var q = "scope=past&limit=" + PAGE + "&offset=" + offset;
  if (muni) q += "&source=" + encodeURIComponent(muni);
  [["body", "f-body"], ["from", "f-from"], ["to", "f-to"], ["q", "f-q"]].forEach(function (p) {
    var v = document.getElementById(p[1]).value.trim();
    if (v) q += "&" + p[0] + "=" + encodeURIComponent(v);
  });
  return q;
}
function loadPast(offset) {
  var request = ++pastRequest;
  var box = document.getElementById("past");
  offset = offset || 0;
  return api("GET", "/api/meetings?" + pastQuery(offset)).then(function (d) {
    if (request !== pastRequest) return;
    if (!haveSources && d.sources) { haveSources = true; drawChips(d.sources); }
    if (!haveBodies && d.bodies.length) {
      haveBodies = true;
      var sel = document.getElementById("f-body");
      d.bodies.forEach(function (b) { sel.appendChild(el("option", { value: b, text: b })); });
    }
    fill(box);
    if (!d.meetings.length) box.appendChild(el("div", { "class": "empty", text: "No past meetings match." }));
    d.meetings.forEach(function (m) { box.appendChild(meetingCard(m)); });
    pastOffset = offset; pastTotal = d.total;
    drawPager("ppager", offset, d.meetings.length, d.total, function (dir) { loadPast(Math.max(0, offset + dir * PAGE)); });
  }, function (e) { if (request === pastRequest) { document.getElementById("ppager").hidden = true; offline(box, e); } });
}

// What a reader wants from the news: a meeting announced, moved, cancelled, a transcript ready. A meeting's documents arriving become
// one line, not one per file, and "transcription started" is left out (the full list is on each meeting's page).
function groupUpdates(cs) {
  var out = [], docs = {};
  cs.forEach(function (c) {
    if (c.kind === "transcript_started" || /^(recording|stitch|encoding)_/.test(c.kind)) return;   // the recording's own bookkeeping: on the meeting page, not the home page
    if (c.kind.indexOf("document_") === 0) {
      var d = docs[c.meeting.id];
      if (!d) { d = docs[c.meeting.id] = { at: c.at, meeting: c.meeting, n: 0, first: c }; out.push(d); }
      d.n++;
      if (c.at > d.at) d.at = c.at;
      return;
    }
    out.push({ at: c.at, meeting: c.meeting, text: changeText(c), horn: c.kind === "added", when: c.kind === "added" ? whenOf(c.to) : "" });
  });
  out.forEach(function (u) { if (u.n) u.text = u.n === 1 ? changeText(u.first) : u.n + " documents added or updated"; });
  return out.sort(function (a, b) { return b.at.localeCompare(a.at); });
}
function updateRow(u, hideSource) {
  var src = el("div", { "class": "src" });
  if (u.meeting.source && !hideSource) src.textContent = u.meeting.source;
  var ev = el("div", { "class": "ev" });
  if (u.horn) {
    ev.appendChild(el("span", { "class": "horn", title: "Announced" }, icon("horn"), el("span", { "class": "sr", text: "Announced" })));
    ev.appendChild(document.createTextNode(" " + (u.when || "")));
  } else ev.textContent = u.text || "";
  return el("div", { "class": "upd" }, el("div", { "class": "w", text: ago(u.at) }), src,
    el("a", { href: "/m/" + encodeURIComponent(u.meeting.id), text: u.meeting.title }), ev);
}
function loadUpdates() {
  var request = ++updateRequest;
  var box = document.getElementById("updates");
  return api("GET", "/api/changes?limit=" + (muni ? 100 : 60)).then(function (cs) {
    if (request !== updateRequest) return;
    if (muni) cs = cs.filter(function (c) { return c.meeting.source === muni; });
    var ups = groupUpdates(cs).slice(0, 10);
    if (!ups.length) { fill(box, el("div", { "class": "empty", text: "Nothing has changed lately." })); return; }
    fill.apply(null, [box].concat(ups.map(function (u) { return updateRow(u, muni); })));
  }, function (e) { if (request === updateRequest) offline(box, e); });
}

var timer = null;
function onFilter() { clearTimeout(timer); timer = setTimeout(function () { loadPast(0); }, 250); }
["f-body", "f-from", "f-to"].forEach(function (id) { document.getElementById(id).addEventListener("change", function () { loadPast(0); }); });
document.getElementById("f-q").addEventListener("input", onFilter);

// On a phone the updates start closed: the meetings come first.
if (window.matchMedia && window.matchMedia("(max-width: 900px)").matches) document.getElementById("updbox").open = false;
renderMe(document.getElementById("me"), false);
syncScope();
loadUpcoming(); loadPast(0); loadUpdates();
setInterval(function () { if (!document.hidden) { loadUpcoming(); loadUpdates(); } }, 30000);
</script>
</body>
</html>
`;
