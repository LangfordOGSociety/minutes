/**
 * /admin/words: word corrections per municipality. A word the transcriber gets wrong the same way again and again ("Lankford") is replaced
 * with the right one ("Langford") when the transcript is served: the meeting page, search, the MCP tools and the downloads. The transcriber's
 * own files are never changed, so removing a rule puts the original words back. Whole words only, any capitals, speaker names untouched.
 *
 * Same rules as the other pages: String.raw (no backticks or dollar-brace in the script), data only via textContent, listeners in the script.
 */
import { BASE_CSS, BASE_JS } from "./common.js";

export const WORDS_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Word corrections · minutes</title>
<link rel="icon" href="data:,">
<style>
${BASE_CSS}
main { padding: 16px 24px 40px; max-width: 800px; margin: 0 auto; }
@media (max-width: 900px) { main { padding: 12px 16px 32px; } }
.tabs { display: flex; gap: 4px; flex-wrap: wrap; padding: 0 24px; background: var(--panel); border-bottom: 1px solid var(--line); }
.tabs a { padding: 10px 14px; text-decoration: none; color: var(--muted); border-bottom: 2px solid transparent; margin-bottom: -1px; font-size: 14px; }
.tabs a:hover { color: var(--ink); }
.tabs a[aria-current] { color: var(--ink); font-weight: 600; border-bottom-color: var(--accent); }
@media (max-width: 900px) { .tabs { padding: 0 12px; flex-wrap: nowrap; overflow-x: auto; } .tabs a { white-space: nowrap; } }
.addrow { display: flex; gap: 8px 12px; flex-wrap: wrap; align-items: flex-end; margin: 12px 0 6px; }
.addrow label { display: grid; gap: 3px; font-size: 12px; color: var(--muted); }
.addrow input, .addrow select { width: auto; min-width: 11em; }
.rule { display: flex; gap: 10px; align-items: center; border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px; margin-bottom: 6px; background: var(--panel); }
.rule .pair { flex: 1 1 auto; overflow-wrap: anywhere; }
.rule .pair .arrow { color: var(--muted); margin: 0 .5em; }
.rule .by { color: var(--muted); font-size: 12px; }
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
  <a href="/admin/training">Training</a>
  <a href="/admin/words" aria-current="page">Words</a>
</nav>
<main>
  <h2>Word corrections</h2>
  <p class="hint">A word the transcriber keeps getting wrong, for example "Lankford" for "Langford", is replaced with the right one wherever the transcript is shown: the meeting page, search, and the downloads. Only whole words match, capitals don't matter ("Lankford's" becomes "Langford's"), and speaker names are left alone. The transcripts themselves aren't changed, so removing a correction brings the original words back. Each municipality has its own list.</p>
  <div class="addrow">
    <label>Municipality<select id="scope"></select></label>
  </div>
  <form class="addrow" id="add">
    <label>Replace<input type="text" id="from" maxlength="60" placeholder="Lankford" autocomplete="off" required></label>
    <label>With<input type="text" id="to" maxlength="60" placeholder="Langford" autocomplete="off" required></label>
    <button type="submit" class="primary">Add correction</button>
  </form>
  <p class="msg" id="msg" role="status" hidden></p>
  <h3 id="count"></h3>
  <div id="list"><div class="empty">Loading...</div></div>
</main>
<script>
"use strict";
var TZ = __TZ__;
${BASE_JS}
function aapi(method, url, body) { return api(method, url, body, true); }
function $(id) { return document.getElementById(id); }
var scopes = [];
function say(text, bad) { var m = $("msg"); m.hidden = !text; m.textContent = text || ""; m.className = "msg " + (bad ? "err" : "ok"); }
function scopeName(s) { var f = scopes.filter(function (x) { return x.scope === s; })[0]; return f ? f.name : s; }

function paint(rules) {
  var box = $("list");
  fill(box);
  $("count").textContent = rules.length ? rules.length + (rules.length === 1 ? " correction" : " corrections") + " for " + scopeName($("scope").value) : "";
  if (!rules.length) box.appendChild(el("div", { "class": "empty", text: "No corrections for " + scopeName($("scope").value) + " yet." }));
  rules.forEach(function (r) {
    var rm = el("button", { type: "button", "class": "danger", text: "Remove", title: "Show the original words again" });
    rm.addEventListener("click", function () {
      if (!confirm("Remove the correction " + r.from + " to " + r.to + "? The original words come back.")) return;
      rm.disabled = true;
      aapi("DELETE", "/api/admin/corrections/" + encodeURIComponent(r.id)).then(function () { say("Removed " + r.from + " to " + r.to + ".", false); load(); },
        function (e) { rm.disabled = false; say(e.message, true); });
    });
    box.appendChild(el("div", { "class": "rule" },
      el("div", { "class": "pair" }, el("strong", { text: r.from }), el("span", { "class": "arrow", text: "becomes" }), el("strong", { text: r.to }),
        el("div", { "class": "by", text: (r.by ? "added by " + r.by : "added") + " " + new Date(r.createdAt).toLocaleDateString("sv-SE", { timeZone: TZ }) })),
      rm));
  });
}
function load() {
  return aapi("GET", "/api/admin/corrections" + ($("scope").value ? "?scope=" + encodeURIComponent($("scope").value) : "")).then(function (d) {
    if (!scopes.length) {
      scopes = d.scopes;
      fill($("scope"));
      scopes.forEach(function (s) { $("scope").appendChild(el("option", { value: s.scope, text: s.name })); });
      if (scopes.length) return load();
    }
    paint(d.rules);
  }, function (e) { fill($("list"), el("div", { "class": "msg err", text: "Can't show the corrections: " + e.message })); });
}
$("scope").addEventListener("change", function () { say("", false); load(); });
$("add").addEventListener("submit", function (e) {
  e.preventDefault();
  var b = $("add").querySelector("button"); b.disabled = true;
  aapi("POST", "/api/admin/corrections", { scope: $("scope").value, from: $("from").value, to: $("to").value }).then(function (d) {
    b.disabled = false; $("from").value = ""; $("to").value = "";
    say("Added: " + d.rule.from + " becomes " + d.rule.to + ". Transcripts and search show it now.", false);
    $("from").focus(); load();
  }, function (err) { b.disabled = false; say(err.message, true); });
});
renderMe($("me"), true);
load();
</script>
</body>
</html>
`;
