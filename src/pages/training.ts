/**
 * /admin/training: the clips that teach the site a voice, to review. Every name an admin gives a transcript line adds that line's audio to
 * the person's samples (voices.ts syncLineSamples), and hand-taught clips are here too. Each row says who it trains, from which meeting and
 * day, the words, how well it matches the person's other clips (a low score is probably someone else), and plays the clip: the sound only,
 * from the recording's smallest copy, so no video is loaded. Remove takes a clip out of training (one made from named lines is not made again).
 *
 * Same rules as the other pages: String.raw (no backticks or dollar-brace in the script), data only via textContent, listeners in the script.
 */
import { BASE_CSS, BASE_JS } from "./common.js";

export const TRAINING_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Training · minutes</title>
<link rel="icon" href="data:,">
<style>
${BASE_CSS}
main { padding: 16px 24px 40px; max-width: 1000px; margin: 0 auto; }
@media (max-width: 900px) { main { padding: 12px 16px 32px; } }
.tabs { display: flex; gap: 4px; flex-wrap: wrap; padding: 0 24px; background: var(--panel); border-bottom: 1px solid var(--line); }
.tabs a { padding: 10px 14px; text-decoration: none; color: var(--muted); border-bottom: 2px solid transparent; margin-bottom: -1px; font-size: 14px; }
.tabs a:hover { color: var(--ink); }
.tabs a[aria-current] { color: var(--ink); font-weight: 600; border-bottom-color: var(--accent); }
@media (max-width: 900px) { .tabs { padding: 0 12px; flex-wrap: nowrap; overflow-x: auto; } .tabs a { white-space: nowrap; } }
.filters { display: flex; gap: 10px 14px; flex-wrap: wrap; align-items: flex-end; margin: 10px 0 14px; }
.filters label { display: grid; gap: 3px; font-size: 12px; color: var(--muted); }
.filters input, .filters select { width: auto; min-width: 9em; }
.clip { display: grid; grid-template-columns: auto 1fr auto; gap: 6px 12px; align-items: start; border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; background: var(--panel); }
.clip.playing { border-color: var(--accent); }
.clip .playbtn { min-width: 5.2em; }
.clip .who { font-weight: 650; }
.clip .where { color: var(--muted); font-size: 13px; }
.clip .where a { color: inherit; }
.clip .said { grid-column: 2; margin: 2px 0 0; padding: 6px 10px; border-left: 3px solid var(--line); background: var(--bg); border-radius: 0 6px 6px 0; overflow-wrap: anywhere; }
.clip .said:empty::before { content: "(no words found for this stretch)"; color: var(--muted); }
.clip .tags { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
.tag { font-size: 12px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); }
.tag.warn { border-color: var(--bad); color: var(--bad); }
.tag.ok { color: var(--ink); }
.clip .acts { grid-column: 3; grid-row: 1 / span 2; }
@media (max-width: 600px) { .clip { grid-template-columns: auto 1fr; } .clip .acts { grid-column: 2; grid-row: auto; } }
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
  <a href="/admin/flags">Reports</a>
  <a href="/admin/training" aria-current="page">Training</a>
  <a href="/admin/words">Words</a>
</nav>
<main>
  <h2>Training lines</h2>
  <p class="hint">Each time a name is given to a transcript line, that line's audio is added to the person's voice. The clips are here to check: play one, and remove any that is the wrong person or has no real speech. A clip made from named lines that you remove is not added again. Hand-taught clips are listed too.</p>
  <form class="filters" id="filters" role="search">
    <label>Meeting<input type="search" id="f-meeting" placeholder="Name or folder" autocomplete="off"></label>
    <label>Speaker<input type="search" id="f-speaker" list="f-speakers" placeholder="Person" autocomplete="off"></label>
    <datalist id="f-speakers"></datalist>
    <label>From<input type="date" id="f-from"></label>
    <label>To<input type="date" id="f-to"></label>
    <label>Made from<select id="f-source"><option value="">Anything</option><option value="lines">Named lines</option><option value="hand">Taught by hand</option></select></label>
    <button type="button" id="f-clear">Clear</button>
  </form>
  <p class="hint" id="count" role="status"></p>
  <div id="list"><div class="empty">Loading...</div></div>
  <p><button type="button" id="more" hidden>Show more</button></p>
</main>
<script>
"use strict";
var TZ = __TZ__;
${BASE_JS}
function aapi(method, url, body) { return api(method, url, body, true); }
function $(id) { return document.getElementById(id); }
var PAGE = 30, items = [], total = 0, loadedAt = 0;

// One audio element for the whole page: the sound of a clip comes from the recording's smallest copy, started at the clip and stopped at its end.
var audio = new Audio(), playing = null;
audio.preload = "none";
function stopPlaying() {
  audio.pause();
  if (playing) { playing.row.classList.remove("playing"); playing.btn.textContent = "Play"; playing.btn.setAttribute("aria-label", "Play this clip"); }
  playing = null;
}
function playClip(it, row, btn) {
  if (playing && playing.it === it) { stopPlaying(); return; }
  stopPlaying();
  playing = { it: it, row: row, btn: btn };
  row.classList.add("playing"); btn.textContent = "Stop"; btn.setAttribute("aria-label", "Stop this clip");
  function go() { audio.currentTime = it.start; var p = audio.play(); if (p && p.catch) p.catch(function () { stopPlaying(); alert("This clip can't be played here."); }); }
  if (audio.getAttribute("data-src") !== it.audio) {
    audio.setAttribute("data-src", it.audio);
    audio.addEventListener("loadedmetadata", go, { once: true });
    audio.src = it.audio; audio.load();
  } else go();
}
audio.addEventListener("timeupdate", function () { if (playing && audio.currentTime >= playing.it.end) stopPlaying(); });
audio.addEventListener("ended", stopPlaying);
audio.addEventListener("error", function () { if (playing) { stopPlaying(); } });

function dateText(d) { return d || "date unknown"; }
function row(it) {
  var c = el("div", { "class": "clip" });
  var btn = el("button", { type: "button", "class": "playbtn", text: "Play", "aria-label": "Play this clip", disabled: it.audio ? null : "disabled", title: it.audio ? "Plays the sound only" : "This recording has no sound left to play" });
  btn.addEventListener("click", function () { playClip(it, c, btn); });
  var tags = el("div", { "class": "tags" });
  tags.appendChild(el("span", { "class": "tag", text: it.source === "lines" ? "From named lines" : "Taught by hand" }));
  if (it.status === "pending") tags.appendChild(el("span", { "class": "tag", text: "Waiting for the transcriber" }));
  else if (it.status === "failed") tags.appendChild(el("span", { "class": "tag warn", text: "Couldn't be used", title: it.error || "" }));
  else if (it.similarity !== null) tags.appendChild(el("span", { "class": "tag " + (it.similarity < 0.6 ? "warn" : "ok"), text: "Matches their other clips " + Math.round(it.similarity * 100) + "%",
    title: it.similarity < 0.6 ? "Low: this may be another person. Play it to check." : "How alike this clip sounds to the person's other clips" }));
  var info = el("div", null,
    el("div", { "class": "who", text: it.person }),
    el("div", { "class": "where" }, el("a", { href: "/m/" + encodeURIComponent(it.slug) + "?t=" + Math.floor(it.start), text: it.meeting }),
      document.createTextNode(" · " + dateText(it.date) + " · " + hms(it.start) + " to " + hms(it.end) + " (" + Math.round(it.end - it.start) + " s)")),
    tags);
  var rm = el("button", { type: "button", "class": "danger", text: "Remove", title: "Take this clip out of " + it.person + "'s training" });
  rm.addEventListener("click", function () {
    if (!confirm("Remove this clip from " + it.person + "'s training?" + (it.source === "lines" ? " It won't be added again from those lines." : ""))) return;
    if (playing && playing.it === it) stopPlaying();
    rm.disabled = true;
    aapi("DELETE", "/api/admin/voices/samples/" + encodeURIComponent(it.id)).then(function () { load(false); },
      function (e) { rm.disabled = false; alert(e.message); });
  });
  c.appendChild(btn); c.appendChild(info); c.appendChild(el("div", { "class": "acts" }, rm));
  c.appendChild(el("p", { "class": "said", text: it.text || "" }));
  return c;
}

function query(offset, limit) {
  var q = [["meeting", "f-meeting"], ["speaker", "f-speaker"], ["from", "f-from"], ["to", "f-to"], ["source", "f-source"]]
    .filter(function (p) { return $(p[1]).value.trim(); }).map(function (p) { return p[0] + "=" + encodeURIComponent($(p[1]).value.trim()); });
  q.push("limit=" + limit, "offset=" + offset);
  return "?" + q.join("&");
}
function paint() {
  var box = $("list");
  fill(box);
  if (!items.length) box.appendChild(el("div", { "class": "empty", text: ["f-meeting", "f-speaker", "f-from", "f-to", "f-source"].some(function (id) { return $(id).value.trim(); }) ? "No clips match these filters." : "No clips yet. Name transcript lines (or teach a voice) and the clips they make appear here." }));
  items.forEach(function (it) { box.appendChild(row(it)); });
  $("count").textContent = total + (total === 1 ? " clip" : " clips");
  $("more").hidden = items.length >= total;
}
// reset = start again from the first page (a filter changed); otherwise reload as many as are shown (after a removal).
function load(reset) {
  var keep = reset ? PAGE : Math.max(PAGE, items.length);
  return aapi("GET", "/api/admin/training" + query(0, Math.min(100, keep))).then(function (d) {
    items = d.items; total = d.total;
    var dl = $("f-speakers");
    if (dl.childNodes.length !== d.speakers.length) { fill(dl); d.speakers.forEach(function (n) { dl.appendChild(el("option", { value: n })); }); }
    paint();
  }, function (e) { fill($("list"), el("div", { "class": "msg err", text: "Can't show the clips: " + e.message })); });
}
$("more").addEventListener("click", function () {
  aapi("GET", "/api/admin/training" + query(items.length, PAGE)).then(function (d) { items = items.concat(d.items); total = d.total; paint(); }, function (e) { alert(e.message); });
});
var timer = null;
function changed() { stopPlaying(); clearTimeout(timer); timer = setTimeout(function () { load(true); }, 250); }
["f-meeting", "f-speaker"].forEach(function (id) { $(id).addEventListener("input", changed); });
["f-from", "f-to", "f-source"].forEach(function (id) { $(id).addEventListener("change", changed); });
$("filters").addEventListener("submit", function (e) { e.preventDefault(); load(true); });
$("f-clear").addEventListener("click", function () { ["f-meeting", "f-speaker", "f-from", "f-to", "f-source"].forEach(function (id) { $(id).value = ""; }); changed(); });
renderMe($("me"), true);
load(true);
</script>
</body>
</html>
`;
