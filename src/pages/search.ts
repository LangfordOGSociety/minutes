/**
 * /search : "what did council say about X". Searches the transcripts of
 * every public meeting (search.ts); each result is a passage with the
 * matched words highlighted, who said it and when, linking to the meeting
 * at that second (/m/<slug>?t=<seconds>). The form is a plain GET, so a
 * search is a shareable link: /search?q=budget+amendment&body=Council.
 *
 * Same String.raw rules as the other pages. __TZ__ is replaced at startup.
 */
import { BASE_CSS, BASE_JS, PUBLIC_CSS, PUBLIC_JS } from "./common.js";

export const SEARCH_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Search meetings · minutes</title>
<meta name="description" content="Search what was said at public meetings: every transcript, with a link to the moment.">
<link rel="icon" href="data:,">
<style>
${BASE_CSS}
${PUBLIC_CSS}
.sform { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.sform .q { grid-column: 1 / -1; display: flex; gap: 8px; }
.sform .q input { flex: 1; font-size: 16px; padding: 10px 12px; }
.sform .q button { padding: 10px 16px; }
@media (max-width: 800px) { .sform { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 480px) { .sform label:has(select) { grid-column: 1 / -1; } }
.tryrow { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 12px; }
.tryrow[hidden] { display: none; }
.tryrow .lab { color: var(--muted); font-size: 13px; }
.hit .m .muni { margin-right: 6px; }
.hit { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; }
main h1 { font-size: 28px; margin: 0 0 12px; }
.hit h3 { font-size: 19px; margin: 0 0 6px; }
.hit a.t { display: block; color: var(--ink); text-decoration: none; border-top: 1px solid var(--line); padding: 12px 0; overflow-wrap: anywhere; }
.hit a.t .m { display: block; font-weight: 700; color: var(--accent); }
.hit a.t:hover .m { text-decoration: underline; }
.hit .m { color: var(--muted); font-size: 13px; margin: 2px 0 6px; }

mark { background: color-mix(in srgb, var(--accent) 28%, transparent); color: inherit; padding: 0 2px; border-radius: 3px; }
#tips { margin-top: 10px; }
</style>
</head>
<body>
<header>
  <a class="brand" href="/">Minutes</a>
  <span class="me" id="me"></span>
</header>
<main>
  <section>
    <h1>Search transcripts</h1>
    <form class="sform" id="sform" action="/search" method="get" role="search">
      <div class="q"><input id="q" name="q" type="search" placeholder="e.g. budget amendment, &quot;public hearing&quot;, zoning" aria-label="Search transcripts" autocomplete="off" required maxlength="200"><button class="primary" type="submit" style="margin-top:0;width:auto">Search</button></div>
      <label>Municipality<select id="source" name="source" aria-label="Municipality"><option value="">All municipalities</option></select></label>
      <label>Meeting type<select id="body" name="body"><option value="">All types</option></select></label>
      <label>From<input id="from" name="from" type="date" aria-label="From date"></label>
      <label>To<input id="to" name="to" type="date" aria-label="To date"></label>
    </form>
    <div class="tryrow" id="tryrow"><span class="lab">Try</span></div>
    <div class="hint" id="tips">Words must all appear (the last one can be a start of a word). Put a phrase in "quotes". Searches machine-made transcripts, so a name may be spelled differently: check the video.</div>
  </section>
  <section id="results" hidden>
    <h2 id="summary"></h2>
    <div id="alertbox" class="hint" hidden style="margin:-4px 0 12px"></div>
    <div class="list" id="hits"></div>
    <button class="more" id="more" hidden>Show more</button>
  </section>
</main>
<script>
"use strict";
var TZ = __TZ__;
${BASE_JS}
${PUBLIC_JS}
var P = new URLSearchParams(location.search), shown = 0, groups = new Map();
["q", "from", "to"].forEach(function (k) { if (P.get(k)) document.getElementById(k).value = P.get(k); });

// Preserve best-match order across pages and keep the total in passages.
function appendHit(box, h) {
  var group = groups.get(h.meeting.id);
  if (!group) {
    group = el("article", { "class": "hit" },
      el("h3", { text: h.meeting.title }),
      el("div", { "class": "m" }, h.meeting.source ? muniBadge(h.meeting) : null, whenOf(h.meeting.start)));
    groups.set(h.meeting.id, group);
    box.appendChild(group);
  }
  var passage = el("a", { "class": "t", href: h.url });
  var meta = ["Play at " + hms(h.t), h.speaker].filter(Boolean).join(" · ");
  passage.appendChild(el("span", { "class": "m", text: meta }));
  h.parts.forEach(function (p) { passage.appendChild(p.hit ? el("mark", { text: p.text }) : document.createTextNode(p.text)); });
  group.appendChild(passage);
}

function run(more) {
  var q = (P.get("q") || "").trim();
  if (!q) return;
  var box = document.getElementById("hits"), btn = document.getElementById("more");
  var offset = more ? shown : 0;
  btn.disabled = true;
  var qs = "q=" + encodeURIComponent(q) + "&limit=20&offset=" + offset;
  ["source", "body", "from", "to"].forEach(function (k) { if (P.get(k)) qs += "&" + k + "=" + encodeURIComponent(P.get(k)); });
  api("GET", "/api/search?" + qs).then(function (d) {
    document.getElementById("results").hidden = false;
    if (!more) { fill(box); groups.clear(); }
    d.hits.forEach(function (h) { appendHit(box, h); });
    shown = offset + d.hits.length;
    document.getElementById("summary").textContent = d.total ? d.total + (d.total === 1 ? " passage" : " passages") + " for " + q : "Nothing found for " + q;
    if (!d.total) box.appendChild(el("div", { "class": "empty", text: "No meeting transcript has those words. Try fewer words, or another spelling." }));
    btn.hidden = shown >= d.total; btn.disabled = false;
  }, function (e) {
    document.getElementById("results").hidden = false;
    btn.disabled = false;
    document.getElementById("summary").textContent = "Could not load results. Try again.";
  });
}

document.getElementById("more").addEventListener("click", function () { run(true); });

// "Email me when this comes up": for signed-in people with a confirmed email, when the server can send mail.
function offerAlert() {
  var q = (P.get("q") || "").trim();
  if (!q) return;
  // Alerts support query and meeting type only. Never imply that they store the city.
  var coverage = P.get("source") ? "Alerts cover all municipalities. " : "";
  api("GET", "/api/me").then(function (d) {
    if (!d.signup) return;
    var box = document.getElementById("alertbox");
    if (!d.user) {
      fill(box, coverage, el("a", { href: "/login?next=" + encodeURIComponent(location.pathname + location.search), text: "Sign in to get an email when this comes up in a new meeting" }));
    } else if (d.user.caps.indexOf("alerts.own") >= 0) {
      var msg = el("span", { "class": "msg" });
      var b = el("button", { text: "Email me when this comes up in a new meeting", on: { click: function () {
        b.disabled = true;
        api("POST", "/api/account/alerts", { query: q, body: P.get("body") || "" }).then(function () {
          msg.className = "msg ok"; msg.textContent = " Saved. Manage your alerts on your account page.";
        }, function (e) { b.disabled = false; msg.className = "msg err"; msg.textContent = " " + e.message; });
      } } });
      fill(box, coverage, b, msg);
    } else return;
    box.hidden = false;
  }, function () {});
}
offerAlert();
// Before a search there is nothing on the page: a few things people ask about at council, one click each.
(function () {
  var row = document.getElementById("tryrow");
  if (P.get("q")) { row.hidden = true; return; }
  ["budget", "housing", "public hearing", "zoning", "parks", "bylaw", "traffic"].forEach(function (w) {
    row.appendChild(el("a", { "class": "chip", href: "/search?q=" + encodeURIComponent(w) + (P.get("source") ? "&source=" + encodeURIComponent(P.get("source")) : ""), text: w }));
  });
})();
// Keep a scoped search usable even if loading the filter choices fails or takes longer than the search.
["body", "source"].forEach(function (key) {
  if (P.get(key)) document.getElementById(key).add(new Option(P.get(key), P.get(key), true, true));
});
api("GET", "/api/meetings?scope=past&limit=1").then(function (d) {
  function choices(key, items) {
    var sel = document.getElementById(key);
    (items || []).forEach(function (name) { if (name !== P.get(key)) sel.add(new Option(name, name)); });
  }
  choices("body", d.bodies);
  choices("source", d.sources);
}, function () {});
run(false);
renderMe(document.getElementById("me"), false);
</script>
</body>
</html>
`;
