/**
 * Shared by the public page (public.ts) and the admin page (admin.ts):
 * CSS, DOM helpers, and the replay player with its transcript panel.
 *
 * These are pasted into each page's String.raw template, so the same rules
 * hold: no backticks or dollar-brace in the CSS or script, server data only
 * via textContent (el/fill), never innerHTML.
 */

import { THEME_CSS } from "./theme.js";

export const SHELL_CSS = String.raw`
${THEME_CSS}
header { display: flex; align-items: center; gap: 6px 22px; flex-wrap: wrap; padding: 10px 24px; background: var(--panel); border-bottom: 1px solid var(--line); }
header h1, header .brand { font-size: 22px; margin: 0; letter-spacing: -.04em; font-weight: 900; }
header h1 a, header .brand { display: inline-flex; align-items: center; gap: 9px; vertical-align: middle; color: inherit; text-decoration: none; text-transform: capitalize; }
header h1 a::before, header .brand::before { content: ""; width: 32px; height: 32px; border-radius: 8px;
  background: #00747a center / 20px no-repeat url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M2 9L12 3L22 9Z M5 12v6m5-6v6m4-6v6m5-6v6M2 21h20' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); }
header .meta { color: var(--muted); font-size: 13px; }
header .me { margin-left: auto; color: var(--muted); font-size: 13px; position: relative; }
.ume { position: relative; display: inline-block; text-align: left; }
.userbtn { width: 34px; height: 34px; padding: 0; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; }
.userbtn .ico { width: 18px; height: 18px; }
.userbtn[aria-expanded="true"] { border-color: var(--accent); color: var(--accent); }
.usermenu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 30; min-width: 220px; max-width: 280px;
  background: var(--panel); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); padding: 6px; }
.usermenu[hidden] { display: none; }
.usermenu .who { padding: 6px 10px 8px; color: var(--ink); font-size: 13px; overflow-wrap: anywhere; border-bottom: 1px solid var(--line); margin-bottom: 4px; }
.usermenu a { display: block; padding: 7px 10px; border-radius: 7px; text-decoration: none; color: var(--ink); }
.usermenu a:hover, .usermenu a:focus-visible { background: var(--bg); outline: none; }
.ico { width: 20px; height: 20px; display: block; }
.sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); border: 0; }
#sitefoot { border-top: 1px solid var(--line); margin-top: 32px; padding: 20px 24px 28px; color: var(--muted); font-size: 13px; }
#sitefoot .foot { max-width: 1050px; margin: 0 auto; } #sitefoot p { margin: 0 0 6px; max-width: 70ch; }
nav.site { display: flex; gap: 4px; flex-wrap: wrap; }
nav.site a { color: var(--muted); text-decoration: none; padding: 8px 14px; border-radius: 999px; font-size: 14px; font-weight: 700; }
nav.site a:hover { background: var(--bg); }
nav.site a[aria-current] { background: var(--ink); color: var(--panel); }
/* Narrow displays: the brand and the sign-in on one row, the navigation on its own row below (it scrolls sideways if it must). */
@media (max-width: 900px) { header { padding: 8px 16px; } header h1, header .brand { order: 1; } header .me { order: 2; flex: 1 1 auto; margin-left: auto; text-align: right; } nav.site { order: 3; flex-basis: 100%; flex-wrap: nowrap; overflow-x: auto; } nav.site a { white-space: nowrap; } }
section { background: var(--panel); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); padding: clamp(16px, 2vw, 24px); min-width: 0; }
section + section { margin-top: 20px; }
h2 { font-size: 22px; color: var(--ink); margin: 0 0 16px; }
label { display: block; font-size: 13px; font-weight: 600; margin: 10px 0 4px; }
label small { font-weight: 400; color: var(--muted); }
input, select { width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 7px; background: var(--bg); color: var(--ink); font: inherit; }
button.primary { padding: 10px 16px; margin-top: 14px; width: 100%; }
button.danger { color: var(--bad); }
.msg { font-size: 13px; margin-top: 10px; min-height: 1em; }
.msg.err { color: var(--bad); } .msg.ok { color: var(--ok); }
`;

export const BASE_CSS = SHELL_CSS + String.raw`
.list { display: flex; flex-direction: column; gap: 8px; }
.row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; align-items: center; }
.row.selected { border-color: var(--accent); }
.signcard { border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; margin: 0 0 12px; display: grid; gap: 8px; }
.signcard.bad { border-color: var(--bad); }
.signrow { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.signcard ol { margin: 4px 0; padding-left: 20px; }
.signcmd { display: grid; gap: 6px; }
.signcmd code { display: block; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; overflow-wrap: anywhere; user-select: all; }
.row .title { font-weight: 600; overflow-wrap: anywhere; }
.row .sub { grid-column: 1 / -1; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.row .actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; min-width: 0; }
.row .actions select { width: auto; max-width: 12rem; min-width: 0; }
@media (max-width: 700px) { .row { grid-template-columns: minmax(0, 1fr); } .row .actions { justify-content: flex-start; } .row .actions select { max-width: 100%; } }
.pill { display: inline-block; font-size: 12px; font-weight: 600;
  padding: 2px 7px; border-radius: 999px; border: 1px solid currentColor; margin-right: 6px; vertical-align: 1px; }
.s-scheduled, .s-queued { color: var(--accent); } .s-running, .s-live { color: var(--live); } .s-stopping { color: var(--warn); }
.s-done, .s-ended { color: var(--ok); } .s-failed, .s-blocked, .s-interrupted, .s-invalid_link, .s-email_required { color: var(--bad); } .s-cancelled, .s-stopped { color: var(--muted); }
.empty { color: var(--muted); font-size: 14px; padding: 6px 2px; }
video { width: 100%; max-height: 70vh; background: #000; border-radius: 8px; display: block; }
.player-title { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; flex-wrap: wrap; margin-bottom: 10px; }
.player-title h3 { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
.chapters { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.ytbox { position: relative; aspect-ratio: 16 / 9; background: #000; border-radius: 10px; overflow: hidden; }
.ytbox iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
select.quality { margin-top: 8px; font-size: 13px; max-width: 100%; }
.chapters button { font-size: 13px; }
pre { background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 10px; font-size: 12px; line-height: 1.4;
  max-height: 260px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; margin: 10px 0 0; }
.hint { color: var(--muted); font-size: 13px; margin-top: 8px; }
.links { font-size: 14px; }
.transcript { margin-top: 14px; }
.thead { display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; margin-bottom: 8px; }
.thead h4 { margin: 0; font-size: 15px; color: var(--ink); font-weight: 650; }
.thead input { width: auto; flex: 1 1 200px; max-width: 320px; padding: 6px 10px; }
.snavbar { display: flex; gap: 6px; align-items: center; }
.scount { color: var(--muted); font-size: 13px; min-width: 6.5em; text-align: right; font-variant-numeric: tabular-nums; }
.snav { padding: 4px 10px; font-size: 13px; }
.tline mark { background: color-mix(in srgb, #f5c542 55%, transparent); color: inherit; border-radius: 2px; padding: 0 1px; }
.tline mark.cur { background: #f5c542; color: #1a1a1a; outline: 2px solid var(--accent); }
.tlist { max-height: min(62vh, 560px); overflow: auto; border: 1px solid var(--line); border-radius: 8px; }
.tline { display: grid; grid-template-columns: 4.2em minmax(0, 9em) 1fr; gap: 10px; width: 100%; text-align: left;
  border: 0; border-bottom: 1px solid var(--line); border-radius: 0; padding: 7px 10px; background: transparent; font-size: 14px; }
.tline:last-child { border-bottom: 0; }
.tline { cursor: pointer; position: relative; }
.tline.flaggable .tx { padding-right: 4.5em; }
.tline.suggestible .tx { padding-right: 11em; }
.suggestbtn { position: absolute; right: 70px; top: 5px; padding: 1px 8px; font-size: 12px; border-radius: 999px; background: var(--panel); color: var(--muted); border: 1px solid var(--line); opacity: 0; }
.tline:hover .suggestbtn, .tline:focus-within .suggestbtn, .suggestbtn[aria-expanded="true"], .suggestbtn:disabled { opacity: 1; }
@media (hover: none) { .suggestbtn { opacity: 1; } }
.suggestbtn:disabled { cursor: default; }
.flagbtn { position: absolute; right: 8px; top: 5px; padding: 1px 8px; font-size: 12px; border-radius: 999px; background: var(--panel); color: var(--muted); border: 1px solid var(--line); opacity: 0; }
.tline:hover .flagbtn, .tline:focus-within .flagbtn, .flagbtn[aria-expanded="true"], .flagbtn:disabled { opacity: 1; }
@media (hover: none) { .flagbtn { opacity: 1; } }
.flagbtn:disabled { cursor: default; }
.flagform { grid-column: 1 / -1; display: grid; gap: 6px; padding: 8px 0 4px; cursor: default; }
.flagform textarea { width: 100%; min-height: 64px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 7px; background: var(--bg); color: var(--ink); font: inherit; }
.flagtrap { position: absolute; left: -9999px; width: 1px; height: 1px; opacity: 0; }
.tline button.tt { border: 0; background: transparent; padding: 0; margin: 0; font: inherit; text-align: left; cursor: pointer; }
.tline .tw.editable:empty::before { content: "+ speaker"; color: var(--muted); font-weight: 400; font-size: 12px; }
.tline .tw.editable { cursor: text; text-decoration: underline dotted; text-underline-offset: 3px; }
.tline .tw.editing { overflow: visible; text-decoration: none; position: relative; z-index: 3; }
.tline .tw.lined { text-decoration: underline solid; text-underline-offset: 3px; }
.spkchoose { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 4px; font-size: 13px; font-weight: 400; }
.tline .tw .spkedit { width: 16em; max-width: 60vw; padding: 3px 6px; font: inherit; font-weight: 400; box-shadow: 0 2px 10px #0003; }
.sstatus { flex-basis: 100%; font-size: 13px; color: var(--muted); }
.sstatus:empty { display: none; }
.sstatus.ok { color: var(--ok, #1a7f37); }
.sstatus.err { color: var(--bad, #b3261e); }
.spkhost { margin-top: 10px; }
.spkpane { border: 1px solid var(--line); border-radius: 8px; padding: 6px 12px; }
.spkpane > summary { cursor: pointer; font-weight: 650; padding: 4px 0; }
.spkbody { display: grid; gap: 10px; padding: 6px 0 10px; }
.spkrows { display: grid; }
.spkrow { display: grid; grid-template-columns: minmax(12em, 20em) 1fr; gap: 8px 16px; padding: 10px 0; border-top: 1px solid var(--line); align-items: start; }
@media (max-width: 700px) { .spkrow { grid-template-columns: 1fr; } }
.spkrow input { width: 100%; }
.spkrow .actions { margin-top: 4px; }
.spkperson { padding: 6px 0; border-top: 1px solid var(--line); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.chip { border: 1px solid var(--line); border-radius: 999px; padding: 2px 10px; font-size: 13px; }
.chip.warn { border-color: var(--bad, #b3261e); }
.spkrow .msg:empty { display: none; }
.spksum { display: grid; gap: 8px; }
.tline:hover { background: var(--bg); }
.tline.now { background: color-mix(in srgb, var(--accent) 14%, transparent); }
.tline .tt { color: var(--muted); font-variant-numeric: tabular-nums; }
.tline .tw { color: hsl(var(--h, 220) 60% 36%); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (prefers-color-scheme: dark) { .tline .tw { color: hsl(var(--h, 220) 70% 72%); } }
.tline .tx { overflow-wrap: anywhere; }
/* A speaker's next lines don't repeat the name; a search shows every name again so a hit still says who spoke. */
.tline.same .tw { visibility: hidden; }
.tline .tw.auto::after { content: "\00a0\2731"; color: var(--accent); font-weight: 700; }
.autostrip { border: 1px solid var(--accent); border-radius: 8px; padding: 8px 10px; margin: 8px 0; display: grid; gap: 6px; }
.autostrip .autorow { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.autostrip .autorow .autowho { flex: 1 1 16em; min-width: 0; }
.autostrip[hidden] { display: none; }
.autostrip .star { color: var(--accent); font-weight: 700; }
.selhint { margin: 8px 0 0; }
.tlist.pickable .tline { cursor: default; }
.tline.picked, .tline.picked:hover, .tline.picked.now { background: color-mix(in srgb, #7c5cff 20%, transparent); box-shadow: inset 3px 0 0 #7c5cff; }
.selbar { z-index: 6; border: 1px solid #7c5cff; border-radius: 8px; padding: 8px 10px; margin: 6px 0; display: grid; gap: 6px; background: var(--panel, var(--bg)); box-shadow: 0 2px 8px #0002; }
.selbar.idle { opacity: .55; }
.selbar .selrow { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.selbar .selrow label { min-width: 4.5em; color: var(--muted); font-size: 13px; }
.selbar .selrow input[type="text"] { flex: 1 1 14em; min-width: 0; }
.selbar .selcount { flex: 1 1 auto; font-size: 13px; font-weight: 600; }
/* A line under the same speaker hides its name, but an admin can still click where it would be to name that line. */
.tlist:not(.filtered) .tline.same .tw.editable { visibility: visible; color: transparent; }
.tlist:not(.filtered) .tline.same .tw.editable:hover, .tlist:not(.filtered) .tline.same .tw.editable:focus-visible { color: var(--muted); }
.tline.same .tw.auto::after { content: none; }
.tlist.filtered .tline.same .tw { visibility: visible; }
.tlist details, .techdetails { margin-top: 6px; }
.player-title .links { margin-left: auto; }
.live-t { max-height: 320px; overflow-y: auto; }
.live-t .tline { grid-template-columns: 6.5em 1fr; cursor: default; }
.live-h { font-size: 14px; margin: 14px 0 6px; }
@media (max-width: 600px) { .tline { grid-template-columns: 3.6em 1fr; } .tline .tw { grid-column: 2; } .tline .tx { grid-column: 1 / -1; } }
`;

/** Helpers. Needs a global TZ (server timezone) defined before it. */
export const BASE_JS = String.raw`
var CONTACT = __CONTACT__;   // where to report a mistake (CONTACT_URL), or ""
function el(tag, attrs) {
  var e = document.createElement(tag);
  if (attrs) for (var k in attrs) {
    if (k === "text") e.textContent = attrs[k];
    else if (k === "on") for (var ev in attrs.on) e.addEventListener(ev, attrs.on[ev]);
    else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) e.setAttribute(k, attrs[k]);
  }
  for (var i = 2; i < arguments.length; i++) {
    var c = arguments[i];
    if (c === null || c === undefined || c === false) continue;
    e.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return e;
}
// replaceChildren() turns a null argument into the text "null"; skip them.
function fill(node) {
  var kids = [];
  for (var i = 1; i < arguments.length; i++) if (arguments[i] !== null && arguments[i] !== undefined && arguments[i] !== false) kids.push(arguments[i]);
  node.replaceChildren.apply(node, kids);
  return node;
}
function pill(status) { return el("span", { "class": "pill s-" + status, text: String(status).replace(/_/g, " ") }); }
var fmtDT = new Intl.DateTimeFormat(undefined, { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
var fmtClock = new Intl.DateTimeFormat(undefined, { timeZone: TZ, hour: "numeric", minute: "2-digit", second: "2-digit" });
function fmt(iso) { return iso ? fmtDT.format(new Date(iso)) : "?"; }
function mb(n) { return n === null || n === undefined ? "" : (n / 1048576).toFixed(n > 1e8 ? 0 : 1) + " MB"; }
function hms(s) { s = Math.round(s); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(r).padStart(2, "0"); }
/** A meeting's length in words ("1 hour 5 min"), not as a clock time. */
function lenOf(s) {
  var m = Math.round(s / 60), h = Math.floor(m / 60); m = m % 60;
  if (!h) return Math.max(m, 1) + " min";
  return h + (h === 1 ? " hour" : " hours") + (m ? " " + m + " min" : "");
}
/** "Pacific Time" for the server's zone id, where the browser knows the name. */
var TZNAME = (function () {
  try {
    var p = new Intl.DateTimeFormat("en", { timeZone: TZ, timeZoneName: "longGeneric" }).formatToParts(new Date()).filter(function (x) { return x.type === "timeZoneName"; })[0];
    return p ? p.value : TZ;
  } catch (e) { return TZ; }
})();
function icon(name) {
  var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "ico"); s.setAttribute("aria-hidden", "true");
  s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", "1.6");
  s.setAttribute("stroke-linejoin", "round"); s.setAttribute("stroke-linecap", "round");
  function path(d, fill) {
    var p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d);
    if (fill) { p.setAttribute("fill", "currentColor"); p.setAttribute("stroke", "none"); }
    s.appendChild(p);
  }
  if (name === "user") {
    var c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    c.setAttribute("cx", "12"); c.setAttribute("cy", "8"); c.setAttribute("r", "3.1"); s.appendChild(c);
    path("M5.2 19.2v-.8c0-2.5 2.7-4.4 6.8-4.4s6.8 1.9 6.8 4.4v.8");
  } else if (name === "calendar") {
    path("M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 15h2m4 0h2");
  } else if (name === "horn") {
    path("M14 7v10l-8.4-3.2v-3.6z");
    path("M16.2 8.6a3.2 3.2 0 0 1 0 6.8");
    path("M18.4 6.6a6 6 0 0 1 0 10.8");
  } else {
    path("M4.5 6.5h15v11h-15z");
    path("M10 9.2v5.6l5-2.8z", true);
  }
  return s;
}
function ago(iso) {
  var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return m + " min ago";
  var h = Math.round(m / 60);
  return h < 48 ? h + " h ago" : Math.round(h / 24) + " days ago";
}

// signIn: on 401, go to the sign-in page (admin pages); else just fail.
function api(method, url, body, signIn) {
  var opts = { method: method, headers: {} };
  if (body !== undefined) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
  return fetch(url, opts).then(function (r) {
    if (r.status === 401 && signIn) { location.href = "/login?next=" + encodeURIComponent(location.pathname); throw new Error("sign in first"); }
    var ct = r.headers.get("content-type") || "";
    var p = ct.indexOf("json") >= 0 ? r.json() : r.text();
    return p.then(function (d) {
      if (!r.ok) throw new Error((d && d.error) || d || ("HTTP " + r.status));
      return d;
    });
  });
}

// Site nav (same on every page) in a <nav> placed before the box; the box
// holds who is signed in and the account links.
var NAV = [["Meetings", "/", function (p) { return p === "/" || p.indexOf("/m/") === 0; }],
  ["Search", "/search", function (p) { return p === "/search"; }]];
function syncPublicLinks() {
  var params = new URLSearchParams(location.search);
  var city = location.pathname === "/" ? params.get("m") : location.pathname === "/search" ? params.get("source") : "";
  document.querySelectorAll("#sitenav a, #sitefoot a").forEach(function (a) {
    if (a.origin !== location.origin) return;
    if (a.pathname === "/search") a.search = city ? "?source=" + encodeURIComponent(city) : "";
    if (a.pathname === "/") a.search = city ? "?m=" + encodeURIComponent(city) : "";
  });
  var signin = document.querySelector("#me a[href^='/login?']");
  if (signin) signin.href = "/login?next=" + encodeURIComponent(location.pathname + location.search);
}
function siteNav(box, extra) {
  var nav = document.getElementById("sitenav");
  if (!nav) { nav = el("nav", { "class": "site", id: "sitenav", "aria-label": "Site" }); box.parentNode.insertBefore(nav, box); }
  var p = location.pathname;
  var items = NAV.map(function (n) { return [n[0], n[1], n[2](p)]; }).concat(extra || []);
  fill.apply(null, [nav].concat(items.map(function (n) { return el("a", { href: n[1], text: n[0], "aria-current": n[2] ? "page" : null }); })));
}
// The page's foot: what the site is, where the data and the embeds are, and (if the operator set one) where to report a mistake.
function renderFooter() {
  if (document.getElementById("sitefoot")) return;
  var links = [el("a", { href: "/search", text: "Search transcripts" }), el("a", { href: "/developers", text: "For developers" }), el("a", { href: "/api/docs", text: "API documentation" })];
  if (CONTACT) links.push(el("a", { href: CONTACT, text: "Report a mistake" }));
  var nav = el("div", { "class": "footlinks" });
  links.forEach(function (a, i) { if (i) nav.appendChild(document.createTextNode(" · ")); nav.appendChild(a); });
  document.body.appendChild(el("footer", { id: "sitefoot" },
    el("div", { "class": "foot" }, el("p", { text: "Minutes is a project of the Langford Open Governance Society, independent of municipal government. Transcripts can contain mistakes: check the video before quoting." }), nav)));
}
// Who may edit speakers in place (set by renderMe once it knows who is signed in; the transcript waits for it, see speakerEditor).
var EDIT = { ok: false, hooks: [] };
function whenEditing(fn) { if (EDIT.ok) fn(); else EDIT.hooks.push(fn); }
function allowEditing() { if (EDIT.ok) return; EDIT.ok = true; EDIT.hooks.splice(0).forEach(function (h) { h(); }); }
function renderMe(box, admin) {
  if (!admin) { siteNav(box); renderFooter(); syncPublicLinks(); }
  api("GET", "/api/me").then(function (d) {
    var u = d.user;
    var isAdmin = !!u && u.caps.indexOf("admin.view") >= 0;
    if (u && u.caps.indexOf("admin.manage") >= 0) allowEditing();   // the speaker editing in the transcript: admins only
    if (isAdmin && !admin) { siteNav(box, [["Admin", "/admin", location.pathname.indexOf("/admin") === 0]]); syncPublicLinks(); }
    if (!u) { fill(box, el("a", { href: "/login?next=" + encodeURIComponent(location.pathname + location.search), text: "Sign in" })); return; }
    var menu = el("div", { "class": "usermenu", role: "menu" }, el("div", { "class": "who", text: u.email }));
    menu.hidden = true;
    if (!u.verified && d.signup) menu.appendChild(el("a", { href: "/account", role: "menuitem", text: "Confirm your email" }));
    if (admin) menu.appendChild(el("a", { href: "/", role: "menuitem", text: "Public site" }));
    menu.appendChild(el("a", { href: "/account", role: "menuitem", text: "Account" }));
    menu.appendChild(el("a", { href: "#", role: "menuitem", text: "Sign out", on: { click: function (ev) {
      ev.preventDefault(); api("POST", "/api/logout").then(function () { location.href = admin ? "/login" : "/"; });
    } } }));
    var btn = el("button", { type: "button", "class": "userbtn", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": "Account menu",
      on: { click: function (ev) {
        ev.stopPropagation();
        var open = menu.hidden;
        menu.hidden = !open;
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        if (open) { var first = menu.querySelector("a"); if (first) first.focus(); }
      } } }, icon("user"));
    fill(box, el("div", { "class": "ume" }, btn, menu));
    if (!box.dataset.menu) {
      box.dataset.menu = "1";
      document.addEventListener("click", function () { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); });
      document.addEventListener("keydown", function (ev) {
        if (ev.key !== "Escape" || menu.hidden) return;
        menu.hidden = true; btn.setAttribute("aria-expanded", "false"); btn.focus();
      });
    }
  }, function () {});
}
`;

/**
 * Replay player. play(r, mediaBase, box): r is a recording from
 * /api/recordings (public) or /api/admin/recordings; mediaBase is the URL
 * prefix for its files ("/media/" or "/admin/media/").
 */
export const PLAYER_JS = String.raw`
function mediaUrl(base, slug, file) { return base + encodeURIComponent(slug) + "/" + encodeURIComponent(file); }

function transcriptNote(r) {
  var t = r.transcript;
  if (!t) return r.video ? "Waiting for the transcriber." : "";
  if (t.status === "done") return "";
  if (t.status === "failed") return "Transcription failed: " + (t.error || "unknown error");
  return "Transcribing" + (t.progress !== null ? " " + t.progress + "%" : "") + (t.stage ? " (" + t.stage + ")" : "") + "...";
}

// o (optional): { bare: no title or download links, chapters: false hides
// the chapter buttons, transcript: false leaves the panel out }.
// A YouTube video, embedded from YouTube's privacy-enhanced domain and driven through the player's own postMessage protocol (no script
// is loaded from YouTube). Returns { frame, v }: v quacks enough like a <video> (currentTime, play, pause, paused, addEventListener for
// timeupdate and loadedmetadata) for the transcript panel to follow it and to seek it.
var YT_ORIGIN = "https://www.youtube-nocookie.com";
function youtubeFrame(id, o) {
  o = o || {};
  var q = "enablejsapi=1&rel=0&playsinline=1&origin=" + encodeURIComponent(location.origin) + (o.start ? "&start=" + Math.floor(o.start) : "");
  var frame = el("iframe", { src: YT_ORIGIN + "/embed/" + encodeURIComponent(id) + "?" + q, title: o.title || "Video", "class": "ytframe",
    allow: "fullscreen; picture-in-picture; encrypted-media", allowfullscreen: "", referrerpolicy: "strict-origin-when-cross-origin" });
  var time = o.start || 0, state = -1, ready = false, handlers = {};
  function post(msg) { if (frame.contentWindow) frame.contentWindow.postMessage(JSON.stringify(msg), YT_ORIGIN); }
  function command(func, args) { post({ event: "command", func: func, args: args || [], id: 1, channel: "widget" }); }
  function fire(type) { (handlers[type] || []).slice().forEach(function (h) { h.fn(); if (h.once) handlers[type].splice(handlers[type].indexOf(h), 1); }); }
  frame.addEventListener("load", function () { post({ event: "listening", id: 1, channel: "widget" }); });
  window.addEventListener("message", function (ev) {
    if (ev.source !== frame.contentWindow || ev.origin !== YT_ORIGIN) return;
    var d;
    try { d = JSON.parse(ev.data); } catch (e) { return; }
    var info = d && d.info;
    if (!info || typeof info !== "object") return;
    if (typeof info.playerState === "number") state = info.playerState;
    if (typeof info.currentTime === "number") {
      time = info.currentTime;
      if (!ready) { ready = true; fire("loadedmetadata"); }
      fire("timeupdate");
    }
  });
  var v = {
    get currentTime() { return time; },
    set currentTime(t) { time = t; command("seekTo", [t, true]); fire("timeupdate"); },
    get paused() { return state !== 1; },
    playbackRate: 1,
    play: function () { command("playVideo"); return Promise.resolve(); },
    pause: function () { command("pauseVideo"); },
    addEventListener: function (type, fn, opts) { (handlers[type] = handlers[type] || []).push({ fn: fn, once: !!(opts && opts.once) }); }
  };
  return { frame: frame, v: v };
}

// Quality: the original and the smaller copies the server made (r.renditions, biggest first). "auto" picks one from the
// screen and the connection at the start, and steps down if playback keeps stalling. The choice is remembered.
function wrap_(kids) { var d = document.createDocumentFragment(); kids.forEach(function (k) { d.appendChild(k); }); return d; }
function qualityOptions(r, base) {
  var opts = [{ key: "orig", label: "Original", height: 100000, url: mediaUrl(base, r.slug, r.video), file: r.video }];
  (r.renditions || []).forEach(function (x) { opts.push({ key: String(x.height), label: x.height + "p", height: x.height, url: mediaUrl(base, r.slug, x.file), file: x.file }); });
  return opts;
}
function autoQuality(opts) {
  var c = navigator.connection || {};
  var low = c.saveData || /^(slow-2g|2g)$/.test(c.effectiveType || "");
  if (low) return opts[opts.length - 1];
  var want = Math.min(window.innerWidth, 960) * 9 / 16 * Math.min(window.devicePixelRatio || 1, 2);
  if (/^3g$/.test(c.effectiveType || "")) want = Math.min(want, 400);
  var best = opts[0];
  opts.forEach(function (x) { if (x.height >= want && x.height < best.height) best = x; });   // the smallest that is still sharp enough
  return best;
}
function qualityPref() { try { return localStorage.getItem("minutes.quality") || "auto"; } catch (e) { return "auto"; } }
function saveQualityPref(k) { try { localStorage.setItem("minutes.quality", k); } catch (e) { /* private window */ } }

function play(r, base, box, extraLinks, o) {
  o = o || {};
  var f = r.files || {};
  var opts = qualityOptions(r, base), pref = qualityPref();
  var cur = opts.filter(function (x) { return x.key === pref; })[0] || (opts.length > 1 ? autoQuality(opts) : opts[0]);
  var src = cur.url;
  var v = el("video", { controls: "", preload: "metadata", src: src, crossorigin: "anonymous", poster: f.thumb ? mediaUrl(base, r.slug, f.thumb) : null });
  // Subtitles: the Whisper transcript on by default; Zoom's own captions as
  // a second, optional track (reference only).
  if (f.vtt) v.appendChild(el("track", { kind: "subtitles", srclang: "en", label: "Transcript", src: mediaUrl(base, r.slug, f.vtt), "default": "" }));
  if (f.zoomCaptions) v.appendChild(el("track", { kind: "subtitles", srclang: "en", label: "Zoom captions", src: mediaUrl(base, r.slug, f.zoomCaptions) }));
  var chapters = el("div", { "class": "chapters" });
  var showChapters = o.chapters !== false && r.chapters.length > 1;
  r.chapters.forEach(function (c) {
    chapters.appendChild(el("button", { text: hms(c.at) + "  " + c.title, on: { click: function () { v.currentTime = c.at; v.play(); } } }));
  });
  var links = el("span", { "class": "links" }, el("a", { href: src, download: r.video, text: "Video" }));
  [["txt", "Transcript"], ["srt", "SRT"], ["zoomCaptions", "Zoom captions"]].forEach(function (x) {
    if (f[x[0]]) { links.appendChild(document.createTextNode(" · ")); links.appendChild(el("a", { href: mediaUrl(base, r.slug, f[x[0]]), download: f[x[0]], text: x[1] })); }
  });
  (extraLinks || []).forEach(function (a) { links.appendChild(document.createTextNode(" · ")); links.appendChild(a); });
  // Switching keeps the place, the speed and whether it was playing.
  function useQuality(q) {
    if (q.url === cur.url) return;
    var t = v.currentTime, was = !v.paused, rate = v.playbackRate;
    cur = q;
    v.src = q.url;
    var dl = v.parentNode && v.parentNode.querySelector("a[download]");
    if (dl && q.file) { dl.setAttribute("href", q.url); dl.setAttribute("download", q.file); }
    v.addEventListener("loadedmetadata", function () { v.currentTime = t; v.playbackRate = rate; if (was) v.play(); }, { once: true });
    if (qsel) qsel.value = pickKey(); 
  }
  var auto = pref === "auto" || !opts.some(function (x) { return x.key === pref; });
  function pickKey() { return auto ? "auto" : cur.key; }
  var qsel = null;
  if (opts.length > 1) {
    qsel = el("select", { "aria-label": "Video quality", "class": "quality" }, el("option", { value: "auto", text: "Quality: Auto" }),
      wrap_(opts.map(function (x) { return el("option", { value: x.key, text: x.label }); })));
    qsel.value = pickKey();
    qsel.addEventListener("change", function () {
      saveQualityPref(qsel.value);
      auto = qsel.value === "auto";
      useQuality(auto ? autoQuality(opts) : opts.filter(function (x) { return x.key === qsel.value; })[0]);
      qsel.value = pickKey();
    });
    // Auto steps down one size after repeated stalls (not the first buffering, and not while paused or seeking).
    var stalls = [], started = false;
    v.addEventListener("playing", function () { started = true; });
    v.addEventListener("waiting", function () {
      if (!auto || !started || v.seeking) return;
      var now = Date.now();
      stalls = stalls.filter(function (x) { return now - x < 30000; }); stalls.push(now);
      if (stalls.length < 3) return;
      var i = opts.indexOf(cur);
      if (i >= 0 && i < opts.length - 1) { stalls = []; useQuality(opts[i + 1]); }
    });
  }
  var tpanel = el("div", { "class": "transcript" });
  fill(box,
    o.bare ? null : el("div", { "class": "player-title" }, o.noTitle ? null : el("h3", { text: r.title || r.slug }), links),
    v, qsel, showChapters ? chapters : null, o.transcript === false ? null : tpanel);
  box.hidden = false;
  if (o.transcript === false) return v;
  if (f.transcript) loadTranscript(mediaUrl(base, r.slug, f.transcript), v, tpanel, r.slug, o.flag);
  else tpanel.appendChild(el("div", { "class": "hint", text: transcriptNote(r) || "No transcript." }));
  return v;
}

// Reporting a line (the public can): a button on each line opens a small form under it, a reason and a comment, sent to the admins.
// Nothing is shown to other readers. Only the meeting page asks for this (o.flag), never an embed.
var FLAG_REASONS = [["speaker", "Incorrect speaker"], ["transcription", "Incorrect transcription"], ["timing", "Out of sync with the video"],
  ["private", "Private or sensitive information"], ["offensive", "Offensive or inappropriate"], ["other", "Something else"]];
function addFlag(row, index, sg, meetingId) {
  row.classList.add("flaggable");
  var btn = el("button", { type: "button", "class": "flagbtn", text: "Report", title: "Report a problem with this line", "aria-label": "Report a problem with this line at " + hms(sg.start) });
  row.appendChild(btn);
  var form = null;
  btn.addEventListener("click", function (ev) {
    ev.stopPropagation();
    if (form) { form.remove(); form = null; btn.setAttribute("aria-expanded", "false"); return; }
    var sel = el("select", { "aria-label": "What is wrong with this line?" }, el("option", { value: "", text: "What is wrong with this line?" }));
    FLAG_REASONS.forEach(function (r) { sel.appendChild(el("option", { value: r[0], text: r[1] })); });
    var text = el("textarea", { maxlength: "1000", rows: "3", "aria-label": "Comment", placeholder: "Optional: what should it say, or who is speaking? Please don't include personal details." });
    var trap = el("input", { type: "text", name: "website", tabindex: "-1", autocomplete: "off", "aria-hidden": "true", "class": "flagtrap" });
    var msg = el("div", { "class": "msg", role: "status" });
    var send = el("button", { type: "submit", "class": "primary", text: "Send report" });
    var cancel = el("button", { type: "button", text: "Cancel" });
    form = el("form", { "class": "flagform" }, el("div", { "class": "hint", text: "Line at " + hms(sg.start) + ". An administrator will look at your report; it is not shown to anyone else." }), sel, text, trap,
      el("div", { "class": "actions" }, send, cancel), msg);
    form.addEventListener("click", function (e) { e.stopPropagation(); });
    cancel.addEventListener("click", function () { form.remove(); form = null; btn.setAttribute("aria-expanded", "false"); });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!sel.value) { msg.className = "msg err"; msg.textContent = "Choose what is wrong with this line."; return; }
      if (sel.value === "other" && !text.value.trim()) { msg.className = "msg err"; msg.textContent = "Please say what is wrong."; return; }
      send.disabled = true; msg.className = "msg"; msg.textContent = "Sending...";
      api("POST", "/api/meetings/" + encodeURIComponent(meetingId) + "/flags", { index: index, start: sg.start, reason: sel.value, comment: text.value, website: trap.value }).then(function () {
        fill(form, el("div", { "class": "msg ok", text: "Thank you. An administrator will review this line." }));
        btn.textContent = "Reported"; btn.disabled = true; btn.setAttribute("aria-expanded", "false");
        var f = form; setTimeout(function () { f.remove(); }, 4000);
      }, function (er) { send.disabled = false; msg.className = "msg err"; msg.textContent = er.message; });
    });
    row.appendChild(form);
    btn.setAttribute("aria-expanded", "true");
    sel.focus();
  });
}

// Suggesting who a voice is (the public can): a voice still called "Speaker N" gets a small "Who is this?" button on its lines; the
// name goes to the admins, who decide, and nothing shows to other readers until they accept it.
var suggestedFor = {};
function addSuggest(row, sg, label, meetingId) {
  row.classList.add("suggestible");
  var btn = el("button", { type: "button", "class": "suggestbtn", text: suggestedFor[label] ? "Suggested" : "Who is this?", title: "Suggest who this voice is",
    "aria-label": "Suggest who " + label + " is" });
  if (suggestedFor[label]) btn.disabled = true;
  row.appendChild(btn);
  var form = null;
  btn.addEventListener("click", function (ev) {
    ev.stopPropagation();
    if (form) { form.remove(); form = null; btn.setAttribute("aria-expanded", "false"); return; }
    var name = el("input", { type: "text", maxlength: "60", placeholder: "Their name, as you know it", "aria-label": "Their name", autocomplete: "off" });
    var note = el("input", { type: "text", maxlength: "300", placeholder: "How do you know? (optional)", "aria-label": "How do you know?" });
    var trap = el("input", { type: "text", name: "website", tabindex: "-1", autocomplete: "off", "aria-hidden": "true", "class": "flagtrap" });
    var msg = el("div", { "class": "msg", role: "status" });
    var send = el("button", { type: "submit", "class": "primary", text: "Send suggestion" });
    var cancel = el("button", { type: "button", text: "Cancel" });
    form = el("form", { "class": "flagform" }, el("div", { "class": "hint", text: "Who do you think " + label + " is? An administrator checks suggestions before a name appears." }), name, note, trap,
      el("div", { "class": "actions" }, send, cancel), msg);
    form.addEventListener("click", function (e) { e.stopPropagation(); });
    cancel.addEventListener("click", function () { form.remove(); form = null; btn.setAttribute("aria-expanded", "false"); });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!name.value.trim()) { msg.className = "msg err"; msg.textContent = "Please type a name."; return; }
      send.disabled = true; msg.className = "msg"; msg.textContent = "Sending...";
      api("POST", "/api/meetings/" + encodeURIComponent(meetingId) + "/speakers", { label: label, name: name.value, note: note.value, website: trap.value }).then(function () {
        suggestedFor[label] = true;
        fill(form, el("div", { "class": "msg ok", text: "Thank you. An administrator will look at your suggestion." }));
        [].forEach.call(document.querySelectorAll(".suggestbtn"), function (b) { if (b.getAttribute("data-label") === label) { b.textContent = "Suggested"; b.disabled = true; } });
        var f = form; setTimeout(function () { f.remove(); }, 4000);
      }, function (er) { send.disabled = false; msg.className = "msg err"; msg.textContent = er.message; });
    });
    row.appendChild(form);
    btn.setAttribute("aria-expanded", "true");
    name.focus();
  });
  btn.setAttribute("data-label", label);
}

function loadTranscript(url, v, box, slug, flagId) {
  fill(box, el("div", { "class": "hint", text: "Loading transcript..." }));
  api("GET", url).then(function (t) {
    var segs = (t && t.segments) || [];
    var search = el("input", { type: "search", placeholder: "Search transcript", "aria-label": "Search transcript" });
    var list = el("div", { "class": "tlist" });
    // One colour per speaker, in order of first appearance (golden-angle hues).
    var hues = {}, nh = 0;
    function who(sg) { return sg.label || sg.zoom_speaker || ""; }
    function hue(name) { if (!(name in hues)) hues[name] = Math.round((nh++ * 137.5 + 210) % 360); return hues[name]; }
    var prevWho = null;
    var rows = segs.map(function (sg, si) {
      var w = who(sg);
      var same = prevWho !== null && w === prevWho && w !== "";
      prevWho = w;
      var row = el("div", { "class": "tline" + (same ? " same" : ""), on: { click: function (ev) {
        if (ev.target.closest && ev.target.closest(".tw.editable, .tw.editing, .spkchoose")) return;   // renaming a voice or line (and its prompt) doesn't seek
        v.currentTime = sg.start; v.play();
      } } },
        el("button", { "class": "tt", type: "button", text: hms(sg.start), "aria-label": "Play from " + hms(sg.start) }),
        el("span", { "class": "tw" + (sg.auto ? " auto" : ""), text: w, style: w ? "--h: " + hue(w) : null, title: sg.auto ? "Named automatically because this voice sounds like a taught person. Not checked yet." : null }),   // always there, even empty: it holds the speaker column, or the words slide into it
        el("span", { "class": "tx", text: (sg.text || "").trim() }));
      row.querySelector(".tt").addEventListener("click", function (ev) { ev.stopPropagation(); v.currentTime = sg.start; v.play(); });
      if (flagId) { addFlag(row, si, sg, flagId); if (/^Speaker \d{1,3}$/.test(w)) addSuggest(row, sg, w, flagId); }
      row._seg = sg; list.appendChild(row); return row;
    });
    // Search: every match is highlighted in place, a count says how many, and Previous / Next (or Enter / Shift+Enter) step through
    // them. The transcript stays whole (rows are never hidden) so a match can be read in its context.
    var count = el("span", { "class": "scount", "aria-live": "polite" });
    var sstatus = el("div", { "class": "sstatus", "aria-live": "polite" }), editHost = el("div", { "class": "spkhost" });
    var prevB = el("button", { type: "button", "class": "snav", text: "Previous", "aria-label": "Previous match", disabled: "disabled" });
    var nextB = el("button", { type: "button", "class": "snav", text: "Next", "aria-label": "Next match", disabled: "disabled" });
    var marks = [], at = -1, marked = [];
    function clearMarks() {
      marked.forEach(function (row) { var tx = row.querySelector(".tx"); tx.textContent = (row._seg.text || "").trim(); });
      marked = []; marks = []; at = -1;
    }
    function show(i, scroll) {
      if (!marks.length) return;
      if (at >= 0 && marks[at]) marks[at].classList.remove("cur");
      at = (i + marks.length) % marks.length;
      marks[at].classList.add("cur");
      count.textContent = (at + 1) + " of " + marks.length + (marks.length === 1 ? " match" : " matches");
      if (scroll) marks[at].scrollIntoView({ block: "center", inline: "nearest" });
    }
    function runSearch() {
      var q = search.value.trim(), ql = q.toLowerCase();
      clearMarks();
      list.classList.toggle("filtered", !!q);
      if (!q) { count.textContent = ""; prevB.disabled = nextB.disabled = true; return; }
      rows.forEach(function (row) {
        var text = (row._seg.text || "").trim(), low = text.toLowerCase();
        if (low.indexOf(ql) < 0) return;
        var tx = row.querySelector(".tx"), pos = 0, i;
        fill(tx);
        while ((i = low.indexOf(ql, pos)) >= 0) {
          if (i > pos) tx.appendChild(document.createTextNode(text.slice(pos, i)));
          var m = el("mark", { text: text.slice(i, i + ql.length) });
          tx.appendChild(m); marks.push(m);
          pos = i + ql.length;
        }
        if (pos < text.length) tx.appendChild(document.createTextNode(text.slice(pos)));
        marked.push(row);
      });
      prevB.disabled = nextB.disabled = !marks.length;
      if (!marks.length) { count.textContent = "No matches"; return; }
      // Start at the first match at or after the current time in the video, else the first.
      var first = 0;
      for (var k = 0; k < marks.length; k++) { if (marks[k].parentNode.parentNode._seg.start >= v.currentTime - 1) { first = k; break; } }
      show(first, true);
    }
    search.addEventListener("input", runSearch);
    search.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); show(at + (e.shiftKey ? -1 : 1), true); }
      else if (e.key === "Escape" && search.value) { search.value = ""; runSearch(); }
    });
    prevB.addEventListener("click", function () { show(at - 1, true); });
    nextB.addEventListener("click", function () { show(at + 1, true); });
    var cur = null;
    v.addEventListener("timeupdate", function () {
      var tnow = v.currentTime, found = null;
      for (var i = 0; i < rows.length; i++) { if (rows[i]._seg.start <= tnow + 0.05) found = rows[i]; else break; }
      if (found !== cur) {
        if (cur) cur.classList.remove("now");
        cur = found;
        if (cur) {
          cur.classList.add("now");
          // Follow the video only while nobody is working in the list: a picked line or an open name box stays put.
          var busy = list.querySelector(".tline.picked, .tw.editing, .spkchoose, .flagform, .suggestform") || (list.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
          if (!search.value && !busy) cur.scrollIntoView({ block: "nearest" });
        }
      }
    });
    fill(box,
      el("div", { "class": "thead" }, el("h4", { text: "Transcript" }), search, el("div", { "class": "snavbar" }, count, prevB, nextB), sstatus),
      segs.length ? list : el("div", { "class": "hint", text: "No speech was found." }),
      el("div", { "class": "hint", text: "Made automatically: words and speaker labels can be wrong, so check the video before quoting. Times in " + TZNAME + "." +
        (t.names_applied ? " Some speaker names were added by hand." : "") +
        (t.names_auto ? " Names marked \u2731 were matched automatically from the speaker's voice and have not been checked yet." : "") }),
      editHost,
      el("details", { "class": "techdetails" }, el("summary", { "class": "hint", text: "How it was made" }),
        el("div", { "class": "hint", text: "Whisper " + (t.model || "") + " transcript. " +
          (t.diarization ? t.diarization.speakers_found + " voices found (pyannote); a voice shows a Zoom name only when one participant matched one voice."
                         : "Names are Zoom's active-speaker label, not voice ID.") })));
    // Admins only (the page checks who is signed in): rename a voice from its name in the transcript, and review every voice.
    if (slug && segs.length && typeof speakerEditor === "function") whenEditing(function () { speakerEditor(slug, v, list, rows, who, hue, editHost, sstatus); });
  }, function (e) { fill(box, el("div", { "class": "hint", text: "Couldn't load the transcript: " + e.message })); });
}

// Live draft transcript (live.json) into box; returns a stop function.
function followLive(url, box, note) {
  var shown = 0;
  fill(box, el("div", { "class": "empty", text: "Live transcript: waiting for the first chunk (about 2 minutes of audio)..." }));
  function tick() {
    api("GET", url).then(function (t) {
      if (!t || !t.segments || t.segments.length === shown) return;
      var atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 8;
      if (!shown) fill(box);
      t.segments.slice(shown).forEach(function (sg) {
        box.appendChild(el("div", { "class": "tline" }, el("span", { "class": "tt", text: sg.at ? fmtClock.format(new Date(sg.at)) : "" }),
          el("span", { "class": "tx", text: sg.text })));
      });
      shown = t.segments.length;
      if (atBottom) box.scrollTop = box.scrollHeight;
      if (note) note.textContent = "Transcribed in chunks of about 2 minutes while recording; updated " + ago(t.updated) +
        ". Speakers are added once the meeting ends.";
    }).catch(function () {});
  }
  tick();
  var timer = setInterval(tick, 5000);
  return function () { clearInterval(timer); };
}
`;

/**
 * Renaming speakers in place and the pane that reviews them: only the meeting page and the admin page include this (never an
 * embed or another public page: a test keeps /api/admin out of those). It does nothing unless renderMe found the signed-in
 * person may manage (BASE_JS `allowEditing`).
 */
export const SPEAKER_JS = String.raw`
// --- Speakers: renaming voices in place, and the pane that lists them all (admins only) ---
// The transcript's speaker column is editable for someone who may manage (admin.manage); everyone else gets the plain transcript
// and none of this is built. Names belong to a VOICE (the transcriber's "Speaker 4"), so a rename applies to every line of that voice
// and is saved with PUT .../speakers, which also shows it on the public page. The pane lists the voices so a typo can be reviewed.
function editKey(n) { return String(n).toLowerCase().replace(/[^a-z0-9]/g, ""); }
function editDist(a, b) {
  var prev = [], i, j;
  for (j = 0; j <= b.length; j++) prev[j] = j;
  for (i = 1; i <= a.length; i++) {
    var cur = [i];
    for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

function speakerEditor(slug, v, list, rows, who, hue, host, status) {
  var base = "/api/admin/recordings/" + encodeURIComponent(slug) + "/speakers";
  var D = null, dl = el("datalist", { id: "spk-names-" + slug });
  var pane = el("details", { "class": "spkpane", id: "speakers" }), body = el("div", { "class": "spkbody" });
  var summaryFn = function () {};   // updates the pane in place (a full redraw would swallow a click on Teach right after typing a name)
  var say = function (text, cls) { status.className = "sstatus" + (cls ? " " + cls : ""); status.textContent = text; };
  function nameOf(orig) { return (D.names && D.names[orig]) || (D.auto && D.auto[orig] && D.auto[orig].name) || orig; }
  function isAuto(orig) { return !!(D.auto && D.auto[orig] && !(D.names && D.names[orig])); }
  function shownAt(i) { return (D.lineNames && D.lineNames[i]) || nameOf(D.lines[i]); }
  function info(orig) { return D.labels.filter(function (l) { return l.label === orig; })[0]; }

  function refreshRows() {
    var prev = null;
    rows.forEach(function (row) {
      if (row._orig || (D.lineNames && D.lineNames[row._i])) {
        var name = shownAt(row._i), tw = row.querySelector(".tw"), own = !!(D.lineNames && D.lineNames[row._i]);
        row._seg.label = name;
        if (tw) {
          var au = !own && isAuto(row._orig);
          tw.classList.toggle("lined", own);
          tw.classList.toggle("auto", au);
          tw.setAttribute("title", own ? (row._orig ? "Named on its own: it keeps this name if its voice is renamed. Click to change." : "Named by hand: this line had no speaker. Click to change.") : !row._orig ? "No speaker was found for this line: click to name one" : au ? "Named automatically from the voice (not checked yet). Confirm or reject it above the transcript, or click to rename." : "Rename this line, or its whole voice");
        }
        if (tw && !tw.classList.contains("editing")) { tw.textContent = name; tw.style.setProperty("--h", hue(name)); }
      }
      var w = who(row._seg);
      row.classList.toggle("same", prev !== null && w === prev && w !== "");
      prev = w;
    });
  }
  function options(orig) {
    fill(dl);
    var seen = {};
    function add(n) { if (n && !seen[n]) { seen[n] = 1; dl.appendChild(el("option", { value: n })); } }
    var l = info(orig);
    if (l && l.voices) l.voices.candidates.forEach(function (c) { add(c.name); });
    D.people.forEach(function (p) { add(p.name); });
    Object.keys(D.names).forEach(function (k) { add(D.names[k]); });
  }
  function save(orig, val) {
    var names = {};
    Object.keys(D.names).forEach(function (k) { names[k] = D.names[k]; });
    if (val) names[orig] = val; else delete names[orig];
    say("Saving...");
    return api("PUT", base, { names: names }).then(function (r) {
      D.names = r.names;
      var n = D.lines.filter(function (x) { return x === orig; }).length;
      say((val ? orig + " is now " + val : "Removed the name of " + orig) + " (" + n + (n === 1 ? " line" : " lines") + "). Shown on the public page too.", "ok");
      refreshRows(); summaryFn();
    }, function (e) { say(e.message, "err"); refreshRows(); summaryFn(); });
  }

  // One line's own name (lines.ts): kept apart from its voice's name, so correcting one line never changes another.
  function recount() {
    D.labels.forEach(function (l) { l.overridden = 0; });
    D.lineNames.forEach(function (n, i) { if (n) { var l = info(D.lines[i]); if (l) l.overridden++; } });
  }
  function saveLine(i, val) {
    var row = rows[i];
    say("Saving...");
    return api("POST", base + "/line", { start: row._seg.start, name: val }).then(function (r) {
      D.lineNames[i] = r.name; recount();
      say((val ? "This line is now " + val + ". Other lines of " + D.lines[i] + " are unchanged." : "This line follows its voice again.") + trainNote(r.training, "the lines named so"), "ok");
      refreshRows(); summaryFn();
    }, function (e) { say(e.message, "err"); refreshRows(); summaryFn(); });
  }
  function choose(row, val) {
    var i = row._i, orig = row._orig, l = info(orig), tw = row.querySelector(".tw");
    var old = row.querySelector(".spkchoose"); if (old) old.remove();
    var n = l ? l.segments : 1;
    if (!orig) { saveLine(i, val); return; }   // a line with no speaker has no voice to rename: only this line
    if (n <= 1) { save(orig, val); return; }
    var box = el("div", { "class": "spkchoose" });
    var first = el("button", { type: "button", text: "Just this line", on: { click: function () { box.remove(); saveLine(i, val); } } });
    var all = el("button", { type: "button", text: "All " + n + " lines of " + orig, title: "Use when " + orig + " is one person all through", on: { click: function () { box.remove(); save(orig, val); } } });
    var no = el("button", { type: "button", text: "Cancel", on: { click: function () { box.remove(); refreshRows(); } } });
    fill(box, el("span", { text: "Call it " + val + ": " }), first, all, no);
    tw.parentNode.appendChild(box);
    (l && (D.names[orig] || l.overridden) ? first : all).focus();
  }

  // The speaker column: click a name to rename this line (or its whole voice).
  function startEdit(row) {
    var tw = row.querySelector(".tw");
    if (!tw || tw.classList.contains("editing")) return;
    var orig = row._orig;
    options(orig);
    var i0 = row._i, here = (D.lineNames && D.lineNames[i0]) || D.names[orig] || "";
    var input = el("input", { type: "text", "class": "spkedit", maxlength: "60", value: here, placeholder: orig, list: dl.id, "aria-label": "Name for this line" });
    tw.classList.add("editing");
    fill(tw, input);
    input.focus(); input.select();
    var done = false;
    function finish(commit) {
      if (done) return;
      done = true;
      tw.classList.remove("editing");
      var val = input.value.replace(/\s+/g, " ").trim();
      tw.textContent = shownAt(i0);
      if (!commit || val === here) return;
      if (!val) { if (D.lineNames && D.lineNames[i0]) saveLine(i0, ""); else if (orig) save(orig, ""); }
      else choose(row, val);
    }
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", function () { finish(true); });
  }
  function makeEditable() {
    rows.forEach(function (row, i) {
      row._orig = D.lines[i] || ""; row._i = i;
      var tw = row.querySelector(".tw");
      var sb = row.querySelector(".suggestbtn"); if (sb) sb.remove();   // admins name voices directly
      if (!tw || tw._editable) return;
      tw._editable = true;
      tw.classList.add("editable");
      tw.setAttribute("tabindex", "0"); tw.setAttribute("role", "button"); tw.setAttribute("title", "Rename this line, or its whole voice");
      tw.addEventListener("click", function (ev) { ev.stopPropagation(); startEdit(row); });
      tw.addEventListener("keydown", function (ev) { if (ev.target === tw && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); startEdit(row); } });   // not the input's own keys
    });
  }

  // The pane: every voice of the meeting, with its name, how much it speaks, a first line to hear it by, and what to review.
  function similar(names) {
    var out = {};
    for (var i = 0; i < names.length; i++) for (var j = i + 1; j < names.length; j++) {
      var a = names[i], b = names[j], ka = editKey(a), kb = editKey(b);
      if (a === b || ka.length < 4 || kb.length < 4) continue;
      if (ka === kb || editDist(ka, kb) <= (Math.min(ka.length, kb.length) >= 8 ? 2 : 1)) { (out[a] = out[a] || []).push(b); (out[b] = out[b] || []).push(a); }
    }
    return out;
  }
  function renderPane() {
    var sumBox = el("div", { "class": "spksum" }), warnEls = {}, inputsBy = {};
    var tmsg = el("div", { "class": "msg" });
    function lineBox(byLine) {
      var names = Object.keys(byLine).sort();
      if (!names.length) return null;
      var box = el("div", { "class": "spklines" }, el("div", { "class": "hint", text: "Lines named one by one. A line keeps its own name when its voice is renamed; the page and search show it, and so does the public page. These lines are also clean examples of who spoke, so you can teach a person's voice from them." }));
      names.forEach(function (n) {
        box.appendChild(el("div", { "class": "sub" }, n + " · " + byLine[n] + (byLine[n] === 1 ? " line " : " lines "),
          el("button", { type: "button", text: "Teach from these lines", title: "Learn how " + n + " sounds from the longest stretches of these lines, so later meetings suggest the name", on: { click: function () {
            if (!confirm("Learn " + n + " from the lines you named " + n + " in this meeting? Only lines you named by hand are used.")) return;
            tmsg.className = "msg"; tmsg.textContent = "Saving...";
            api("POST", base + "/teach-lines", { name: n, scope: D.scope }).then(function (x) {
              tmsg.className = "msg ok"; tmsg.textContent = "Learning " + x.added + " clip(s) of " + x.person + ". The transcriber reads them next.";
              loadRoster();
            }, function (e) { tmsg.className = "msg err"; tmsg.textContent = e.message; });
          } } })));
      });
      box.appendChild(tmsg);
      return box;
    }
    function renderSummary() {
      var used = {}, unnamed = 0;
      D.labels.forEach(function (l) {
        var n = nameOf(l.label);
        if (!D.names[l.label]) unnamed++;
        var u = used[n] = used[n] || { voices: 0, lines: 0 };
        u.voices++; u.lines += l.segments;
      });
      var given = [], byLine = {};
      Object.keys(D.names).forEach(function (k) { if (given.indexOf(D.names[k]) < 0) given.push(D.names[k]); });
      D.lineNames.forEach(function (n) { if (n) { byLine[n] = (byLine[n] || 0) + 1; if (given.indexOf(n) < 0) given.push(n); } });
      var like = similar(given);
      var chips = el("div", { "class": "chips" });
      given.slice().sort().forEach(function (n) {
        var u = used[n] || { voices: 0, lines: 0 };
        if (byLine[n]) u = { voices: u.voices, lines: u.lines + byLine[n] };
        chips.appendChild(el("span", { "class": "chip" + (like[n] ? " warn" : ""), title: like[n] ? "Looks like " + like[n].join(", ") + ": a typo, or two people?" : null,
          text: n + (u.voices > 1 ? " (" + u.voices + " voices merged)" : "") + " · " + u.lines + (u.lines === 1 ? " line" : " lines") }));
      });
      fill(sumBox, el("div", { "class": "hint", text: "Naming a voice names every line it speaks, here and on the public page. You can also click a speaker's name in the transcript. " +
        (unnamed ? unnamed + (unnamed === 1 ? " voice is" : " voices are") + " still unnamed." : "Every voice has a name.") }),
        Object.keys(like).length ? el("div", { "class": "msg err", text: "Similar names: " + Object.keys(like).sort().join(", ") + ". Check for typos, or give both voices exactly the same name to merge them." }) : null,
        chips.childNodes.length ? el("div", null, el("div", { "class": "hint", text: "Names in this meeting" }), chips) : null,
        lineBox(byLine));
      Object.keys(warnEls).forEach(function (orig) {
        var n = nameOf(orig);
        warnEls[orig].textContent = like[n] ? "Looks like " + like[n].join(", ") + ". Same person? Type exactly the same name." : "";
      });
      Object.keys(inputsBy).forEach(function (orig) { if (document.activeElement !== inputsBy[orig]) inputsBy[orig].value = D.names[orig] || ""; });
    }
    summaryFn = renderSummary;
    var table = el("div", { "class": "spkrows" });
    D.labels.slice().sort(function (a, b) { return b.seconds - a.seconds; }).forEach(function (l) {
      var inp = el("input", { type: "text", maxlength: "60", value: D.names[l.label] || "", placeholder: isAuto(l.label) ? D.auto[l.label].name + " \u2731 (automatic, not confirmed)" : l.label, list: dl.id, "aria-label": "Name for " + l.label });
      var note = el("div", { "class": "msg" });
      inp.addEventListener("focus", function () { options(l.label); });
      inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } });
      inp.addEventListener("change", function () {
        var val = inp.value.replace(/\s+/g, " ").trim();
        if (val !== (D.names[l.label] || "")) save(l.label, val);
      });
      var sug = null;
      if (l.voices && l.voices.candidates.length) {
        var c0 = l.voices.candidates[0];
        sug = el("div", { "class": "sub" }, (l.voices.suggested ? "Sounds like " : "Might be ") + c0.name + " (" + Math.round(c0.score * 100) + "%) ",
          el("button", { type: "button", text: "Use " + c0.name, on: { click: function () { inp.value = c0.name; save(l.label, c0.name); } } }));
      }
      var teach = el("button", { type: "button", text: "Teach this voice", title: "Remember how this voice sounds, as the name in the box, so later meetings suggest it", on: { click: function () {
        var name = inp.value.trim();
        if (!name) { note.className = "msg err"; note.textContent = "Type who this is first."; return; }
        if (!confirm("Learn this voice as " + name + "? It uses this voice's longest turns in this meeting. If it is really two people, remove the samples afterwards.")) return;
        note.className = "msg"; note.textContent = "Saving...";
        api("POST", base + "/teach", { label: l.label, name: name, scope: D.scope }).then(function (x) {
          note.className = "msg ok"; note.textContent = "Learning " + x.added + " clip(s) of " + x.person + ". The transcriber reads them next (a few minutes, longer while a transcript is being made).";
          loadRoster();
        }, function (e) { note.className = "msg err"; note.textContent = e.message; });
      } } });
      var play = el("button", { type: "button", "class": "spkplay", text: "Hear it", "aria-label": "Play " + l.label + " from " + hms(l.first.t), on: { click: function () { v.currentTime = l.first.t; v.play(); } } });
      var warn = el("div", { "class": "msg err" });
      warnEls[l.label] = warn; inputsBy[l.label] = inp;
      table.appendChild(el("div", { "class": "spkrow" },
        el("div", null, inp, warn, sug, el("div", { "class": "actions" }, teach), note),
        el("div", { "class": "spkmeta" }, el("div", { "class": "title", text: l.label + " · " + hms(l.seconds) + " · " + l.segments + (l.segments === 1 ? " line" : " lines") }),
          el("div", { "class": "hint", text: "\u201c" + l.first.text + "\u201d" }), play,
          l.overridden ? el("div", { "class": "hint", text: l.overridden + (l.overridden === 1 ? " line" : " lines") + " named on their own. If several people share this voice, name lines one by one." }) : null)));
    });
    // Municipality, the taught people, and a clip by its times.
    var scopeSel = null;
    if (D.scopes && D.scopes.length > 1) {
      scopeSel = el("select", { "aria-label": "Municipality whose voices to use" });
      D.scopes.forEach(function (sc) { scopeSel.appendChild(el("option", { value: sc, text: sc, selected: sc === D.scope ? "selected" : null })); });
      scopeSel.addEventListener("change", function () { load(scopeSel.value); });
    }
    var roster = el("div", { "class": "spkroster" });
    var tName = el("input", { type: "text", maxlength: "60", placeholder: "Who speaks?", list: dl.id, "aria-label": "Person to teach" });
    var tStart = el("input", { type: "text", size: "8", placeholder: "12:30", "aria-label": "Clip starts at" });
    var tEnd = el("input", { type: "text", size: "8", placeholder: "13:10", "aria-label": "Clip ends at" });
    var tMsg = el("div", { "class": "msg" });
    function loadRoster() {
      if (!D.scope) return;
      api("GET", "/api/admin/voices?scope=" + encodeURIComponent(D.scope)).then(function (r) {
        var cards = r.people.map(function (p) {
          var card = el("div", { "class": "spkperson" }, el("div", { "class": "title", text: p.name + " · " + p.ready + " of " + p.samples.length + " samples ready" }));
          p.samples.forEach(function (sm) {
            var tag = sm.status === "ready" ? (sm.similarity !== null ? "fits " + Math.round(sm.similarity * 100) + "%" : "ready") : sm.status === "failed" ? "failed: " + sm.error : "waiting for the transcriber";
            card.appendChild(el("div", { "class": "sub" }, hms(sm.start) + " to " + hms(sm.end) + " of " + sm.slug + " · " + tag + " ",
              el("button", { type: "button", text: "Remove", on: { click: function () { api("DELETE", "/api/admin/voices/samples/" + sm.id).then(loadRoster, function (e) { alert(e.message); }); } } })));
          });
          card.appendChild(el("button", { type: "button", "class": "danger", text: "Forget " + p.name, on: { click: function () {
            if (confirm("Forget " + p.name + " and all of their voice samples?")) api("DELETE", "/api/admin/voices/people/" + p.id).then(loadRoster, function (e) { alert(e.message); });
          } } }));
          return card;
        });
        fill.apply(null, [roster].concat(cards.length ? cards : [el("div", { "class": "hint", text: "Nobody is taught for " + D.scope + " yet." })]));
      }, function (e) { fill(roster, el("div", { "class": "msg err", text: e.message })); });
    }
    var tBtn = el("button", { type: "button", text: "Teach this stretch", on: { click: function () {
      tMsg.className = "msg"; tMsg.textContent = "Saving...";
      api("POST", "/api/admin/voices/samples", { scope: D.scope, name: tName.value, slug: slug, start: tStart.value, end: tEnd.value }).then(function () {
        tMsg.className = "msg ok"; tMsg.textContent = "Saved. The transcriber learns it next.";
        loadRoster();
      }, function (e) { tMsg.className = "msg err"; tMsg.textContent = e.message; });
    } } });
    var taught = D.scope ? el("details", { "class": "spktaught" }, el("summary", { text: "Taught voices for " + D.scope }),
      el("div", { "class": "hint", text: "Pick 5 to 90 seconds where only one person speaks, from the video's time. Several clips from different meetings work best; a clip that fits the others poorly is a bad one to remove." }),
      el("div", { "class": "actions" }, tName, tStart, el("span", { text: "to" }), tEnd, tBtn), tMsg, roster) : null;
    if (D.scope) loadRoster();
    renderSummary();
    fill.apply(null, [body, sumBox].concat([scopeSel ? el("div", { "class": "hint" }, "Voices of ", scopeSel) : null,
      D.voices && D.voices.reason ? el("div", { "class": "hint", text: D.voices.reason }) : null, table, taught]));
    pane.querySelector("summary").textContent = "Speakers in this meeting (" + D.labels.length + ")";
  }

  // Names found automatically (autoname.ts): listed above the transcript for review, each with Confirm / Reject, and starred in the transcript.
  var autoStrip = el("div", { "class": "autostrip", hidden: "hidden" });
  function reviewAuto(orig, action) {
    say("Saving...");
    api("POST", base + "/auto", orig ? { label: orig, action: action } : { all: true, action: action }).then(function (r) {
      Object.keys(r.names).forEach(function (k) { if (action === "confirm") D.names[k] = r.names[k]; delete D.auto[k]; });
      say((action === "confirm" ? "Confirmed " : "Rejected ") + r.count + (r.count === 1 ? " name." : " names.") + (action === "confirm" ? " Shown on the public page without the star." + (r.learned ? " Learning " + r.learned + " clip" + (r.learned === 1 ? "" : "s") + " of the voice, so later meetings match it better." : "") : ""), "ok");
      refreshRows(); renderAuto(); summaryFn();
    }, function (e) { say(e.message, "err"); });
  }
  function renderAuto() {
    var keys = Object.keys(D.auto || {}).filter(function (k) { return !D.names[k]; });
    autoStrip.hidden = !keys.length;
    if (!keys.length) { fill(autoStrip); return; }
    var info1 = function (orig) { return D.labels.filter(function (l) { return l.label === orig; })[0]; };
    var rowsEl = keys.map(function (orig) {
      var a = D.auto[orig], l = info1(orig);
      return el("div", { "class": "autorow" },
        el("span", { "class": "autowho" }, el("span", { "class": "star", text: "\u2731 " }), orig + " \u2192 " + a.name + " (" + Math.round(a.score * 100) + "% match" + (l ? ", " + l.segments + (l.segments === 1 ? " line" : " lines") : "") + ")"),
        l ? el("button", { type: "button", text: "Hear it", "aria-label": "Play " + orig, on: { click: function () { v.currentTime = l.first.t; v.play(); } } }) : null,
        el("button", { type: "button", text: "Confirm", on: { click: function () { reviewAuto(orig, "confirm"); } } }),
        el("button", { type: "button", text: "Reject", on: { click: function () { reviewAuto(orig, "reject"); } } }));
    });
    fill(autoStrip,
      el("div", { "class": "hint", text: keys.length + (keys.length === 1 ? " voice was" : " voices were") + " named automatically because they sound like people you taught. They show a \u2731 in the transcript, here and on the public page, until you confirm them." }),
      rowsEl.reduce(function (box, r) { box.appendChild(r); return box; }, el("div")),
      keys.length > 1 ? el("div", { "class": "autorow" }, el("button", { type: "button", text: "Confirm all", on: { click: function () { if (confirm("Confirm all " + keys.length + " automatic names?")) reviewAuto(null, "confirm"); } } }), el("button", { type: "button", text: "Reject all", on: { click: function () { if (confirm("Reject all " + keys.length + " automatic names?")) reviewAuto(null, "reject"); } } })) : null);
  }

  function load(scope) {
    return api("GET", base + "?lines=1" + (scope ? "&scope=" + encodeURIComponent(scope) : "")).then(function (d) {
      D = d;
      if (!D.lineNames) D.lineNames = D.lines.map(function () { return null; });
      if (!D.auto) D.auto = {};
      makeEditable(); refreshRows(); renderAuto(); renderPane();
    }, function (e) {
      // The internet-facing address has no /admin or /api/admin (the ingress answers "404 page not found", see deploy/k8s/public.yaml):
      // an admin looking at a meeting from there gets the plain transcript and a plain note, not a red error.
      if (/\b404\b/.test(e.message)) fill(host, el("div", { "class": "hint", text: "Speakers can be renamed from the admin site: the admin pages are not reachable from this address." }));
      else say("Can't load the speakers: " + e.message, "err");
    });
  }

  // Several lines at once, built into the list: a click selects a line, Shift-click everything from the last click to this one, Ctrl- (or
  // Cmd-) click adds or removes single lines until a plain click starts over. A bar above the transcript then names them all, or replaces
  // their words. Names show at once; words reload the page (lines can disappear). Plain clicks no longer seek: the time does that.
  var picked = {}, anchor = -1, bar = null, selCount = null, barBtns = [], pickable = false;
  var lbase = "/api/admin/recordings/" + encodeURIComponent(slug) + "/lines";
  function pickedIdx() { var out = []; rows.forEach(function (r, i) { if (picked[i]) out.push(i); }); return out; }
  function paintPick() {
    rows.forEach(function (r, i) { r.classList.toggle("picked", !!picked[i]); });
    var n = pickedIdx().length;
    if (!bar) return;
    bar.classList.toggle("idle", !n);   // always there, so nothing moves when a line is picked
    selCount.textContent = n ? n + (n === 1 ? " line selected" : " lines selected") + ". Shift-click adds a range, Ctrl-click adds or removes one, Esc clears."
      : "No lines selected. Click a line to select it, then name or edit it here.";
    barBtns.forEach(function (b) { b.disabled = !n; });
    [].forEach.call(bar.querySelectorAll("input"), function (inp) { inp.disabled = !n; });
  }
  function clearPick() { picked = {}; anchor = -1; paintPick(); }
  function bulkStarts() { return pickedIdx().map(function (i) { return rows[i]._seg.start; }); }
  function trainNote(tr, what) {
    if (!tr || !tr.person) return "";
    return " " + (tr.created ? tr.person + " is a new voice, made from " + what + ". " : tr.person + "'s voice was updated from " + what + ". ") + (tr.added || tr.removed ? "(" + tr.added + " clip" + (tr.added === 1 ? "" : "s") + " added, " + tr.removed + " removed.) " : "") + "Check them under Training.";
  }
  function bulkSpeaker(name) {
    var idx = pickedIdx();
    if (!idx.length) return;
    say("Saving...");
    api("POST", lbase + "/speaker", { starts: bulkStarts(), name: name }).then(function (r) {
      idx.forEach(function (i) { D.lineNames[i] = r.name; });
      recount();
      say((r.name ? r.count + (r.count === 1 ? " line is now " : " lines are now ") + r.name + "." : r.count + (r.count === 1 ? " line follows" : " lines follow") + " their voices again.") + trainNote(r.training, "the lines named so"), "ok");
      refreshRows(); summaryFn();
    }, function (e) { say(e.message, "err"); });
  }
  function bulkText(mode, text) {
    var n = pickedIdx().length;
    if (!n) return;
    if (mode === "one" && n > 1 && !confirm("Replace these " + n + " lines with one line saying \u201c" + text + "\u201d? The other " + (n - 1) + " lines are left out of the transcript, here and on the public page. You can restore them.")) return;
    if (mode === "each" && !confirm("Change the words of these " + n + " lines to \u201c" + text + "\u201d? This shows on the public page too. You can restore them.")) return;
    say("Saving...");
    api("POST", lbase + "/text", { starts: bulkStarts(), mode: mode, text: text }).then(function () {
      say("Saved. Reloading the transcript...", "ok");
      setTimeout(function () { location.reload(); }, 700);
    }, function (e) { say(e.message, "err"); });
  }
  function buildBar() {
    selCount = el("span", { "class": "selcount", "aria-live": "polite" });
    var spk = el("input", { type: "text", maxlength: "60", placeholder: "Speaker name", list: dl.id, "aria-label": "Speaker name for the selected lines" });
    var words = el("input", { type: "text", maxlength: "200", placeholder: "[crowd chatter]", "aria-label": "Words for the selected lines" });
    var setSpk = el("button", { type: "button", text: "Set speaker", on: { click: function () {
      var name = spk.value.replace(/\s+/g, " ").trim();
      if (!name) { say("Type a speaker name first.", "err"); spk.focus(); return; }
      bulkSpeaker(name);
    } } });
    var voiceBtn = el("button", { type: "button", text: "Back to voice names", title: "Take away the names set on these lines: each follows its own voice again", on: { click: function () { bulkSpeaker(""); } } });
    function need() { var t = words.value.replace(/\s+/g, " ").trim(); if (!t) { say("Type the words first.", "err"); words.focus(); } return t; }
    var one = el("button", { type: "button", text: "Replace with one line", title: "The first selected line gets these words; the others are left out of the transcript", on: { click: function () { var t = need(); if (t) bulkText("one", t); } } });
    var each = el("button", { type: "button", text: "Same words on every line", on: { click: function () { var t = need(); if (t) bulkText("each", t); } } });
    var back = el("button", { type: "button", text: "Restore original words", title: "Undo word changes and put back lines that were left out", on: { click: function () {
      if (confirm("Restore the original words of the selected lines, and any of them that were left out?")) bulkText("restore", "");
    } } });
    var none = el("button", { type: "button", text: "Clear selection", on: { click: clearPick } });
    var all = el("button", { type: "button", text: "Select all", on: { click: function () { rows.forEach(function (r, i) { picked[i] = true; }); paintPick(); } } });
    barBtns = [setSpk, voiceBtn, one, each, back, none];
    bar = el("div", { "class": "selbar idle" },
      el("div", { "class": "selrow" }, selCount, all, none),
      el("div", { "class": "selrow" }, el("label", { text: "Speaker" }), spk, setSpk, voiceBtn),
      el("div", { "class": "selrow" }, el("label", { text: "Words" }), words, one, each, back));
    options(null);
    paintPick();
    [spk, words].forEach(function (inp) { inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); (inp === spk ? setSpk : one).click(); } }); });
    list.parentNode.insertBefore(bar, list.nextSibling);   // under the list: it neither pushes the lines down nor follows the scroll
  }
  // What a click on a line does for an admin. A plain click on the time (plays) or the speaker column (renames) keeps doing that; a Shift-,
  // Ctrl- or Cmd-click is always a selection, wherever on the line it lands, so a range can be dragged out over named and unnamed lines alike.
  // Inputs, links and other buttons (report, suggest) are never taken over.
  var HARD = ".tw.editing, .spkchoose, .flagform, .suggestform, input, textarea, select, a, button:not(.tt)", SOFT = ".tt, .tw.editable";
  var modified = function (ev) { return ev.shiftKey || ev.ctrlKey || ev.metaKey; };
  var skipPick = function (ev) { var t = ev.target; return !t.closest || t.closest(HARD) || (!modified(ev) && t.closest(SOFT)); };
  list.addEventListener("mousedown", function (ev) {
    if (pickable && modified(ev) && ev.target.closest && ev.target.closest(".tline") && !skipPick(ev)) ev.preventDefault();   // no text highlight while selecting
  }, true);
  list.addEventListener("click", function (ev) {
    if (!pickable) return;
    var t = ev.target, row = t.closest && t.closest(".tline");
    if (!row || row._i === undefined || skipPick(ev)) return;
    ev.stopPropagation();
    var i = row._i, add = ev.ctrlKey || ev.metaKey;
    if (ev.shiftKey) {
      var from = anchor >= 0 ? anchor : i, lo = Math.min(from, i), hi = Math.max(from, i);
      if (!add) picked = {};
      for (var k = lo; k <= hi; k++) picked[k] = true;
      if (anchor < 0) anchor = i;
    } else if (add) { picked[i] = !picked[i]; anchor = i; }
    else {
      var only = pickedIdx().length === 1 && picked[i];
      picked = {}; if (!only) picked[i] = true;
      anchor = i;
    }
    paintPick();
  }, true);
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape" || !pickable || !pickedIdx().length) return;
    var a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    clearPick();
  });
  fill(pane, el("summary", { text: "Speakers in this meeting" }), body);
  fill(host, dl, autoStrip, pane, el("div", { "class": "hint selhint", text: "Click a line's words to select it. Shift-click anywhere on a line selects a range, Ctrl-click (Cmd on a Mac) adds or removes single lines. Then name or edit the selected lines together." }));
  load(null).then(function () { buildBar(); pickable = true; list.classList.add("pickable"); });
}
`;

/** The public site's own styles (home and meeting pages). */
export const PUBLIC_CSS = String.raw`
main { max-width: 1100px; margin: 0 auto; padding: 12px 24px 40px; }
@media (max-width: 900px) { main { padding: 12px 16px 32px; } }
.intro { color: var(--muted); margin: 0 auto 4px; font-size: 14px; max-width: 1100px; padding: 0 24px; }
@media (max-width: 900px) { .intro { padding: 0 16px; } }
.hsearch { max-width: 1100px; margin: 10px auto 0; padding: 0 24px; display: flex; gap: 8px; }
.hsearch input { flex: 1; min-width: 0; }
@media (max-width: 900px) { .hsearch { padding: 0 16px; } }
.mcard { display: flex; gap: 12px; align-items: flex-start; text-decoration: none; color: inherit; border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; }
.mcard .p { flex: none; width: 128px; aspect-ratio: 16 / 9; object-fit: cover; border-radius: 5px; background: var(--bg); border: 1px solid var(--line); }
.mcard .ph { display: flex; align-items: center; justify-content: center; color: var(--muted); }
.mcard .ph .ico { width: 28px; height: 28px; }
.mcard .b { min-width: 0; flex: 1; }
@media (max-width: 480px) { .mcard .p { width: 88px; } .mcard .ph .ico { width: 22px; height: 22px; } }
.mcard:hover, .mcard:focus-visible { border-color: var(--accent); outline: none; }
.mh { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-bottom: 3px; }
.mh .pill { margin: 0; }
.muni { font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: var(--accent); color: var(--accent-ink); }
.mcard .t { font-weight: 600; overflow-wrap: anywhere; }
/* A meeting with nothing to watch (cancelled, not recorded) reads quieter than one with a video. */
.mcard.quiet { background: transparent; }
.mcard.quiet .t { font-weight: 500; color: var(--muted); }
.mcard .s { color: var(--muted); font-size: 13px; margin-top: 2px; overflow-wrap: anywhere; }
.s-upcoming { color: var(--accent); } .s-processing { color: var(--warn); } .s-ready { color: var(--ok); }
.s-nofile { color: var(--muted); }
.filters { display: grid; grid-template-columns: 1fr 1fr 1fr 2fr; gap: 8px; margin-bottom: 12px; }
@media (max-width: 700px) { .filters { grid-template-columns: 1fr 1fr; } .filters .q { grid-column: 1 / -1; } }
.more { margin-top: 10px; width: 100%; }
.pager { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; color: var(--muted); font-size: 13px; }
.upd { display: grid; grid-template-columns: 9.5em 1fr; gap: 4px 12px; padding: 7px 2px; border-bottom: 1px solid var(--line); font-size: 14px; }
.upd:last-child { border-bottom: 0; }
.upd .w { color: var(--muted); font-variant-numeric: tabular-nums; }
.upd a { overflow-wrap: anywhere; }
.upd .ev { white-space: nowrap; color: var(--muted); }
.upd .ev::before { content: "\2013  "; }
@media (max-width: 600px) { .upd { grid-template-columns: 1fr; gap: 0; } }
/* Recent updates: municipality and time on one line, the meeting under them, the event on its own line. */
.side .upd { display: block; }
.side .upd .w { float: right; margin-left: 12px; }
.side .upd .src { color: var(--muted); font-size: 13px; min-height: 1.2em; }
.side .upd a { display: block; clear: both; }
.side .upd .ev { display: block; clear: both; margin-top: 2px; white-space: normal; }
.side .upd .ev::before { content: none; }
.side .upd .horn { display: inline-block; width: 16px; height: 16px; margin-right: 6px; vertical-align: -3px; color: var(--accent); }
.side .upd .horn .ico { width: 16px; height: 16px; }
.crumbs { margin: 4px 0 12px; font-size: 14px; }
.mtitle { font-size: 22px; line-height: 1.25; text-transform: none; letter-spacing: -.01em; color: var(--ink); margin: 0 0 6px; overflow-wrap: anywhere; font-weight: 700; }
.facts { color: var(--muted); font-size: 14px; display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; }
.banner { border: 1px solid var(--line); border-left: 4px solid var(--accent); border-radius: 8px; padding: 10px 12px; margin-top: 12px; }
.banner.live { border-left-color: var(--live); } .banner.warn { border-left-color: var(--warn); } .banner.off { border-left-color: var(--muted); }
.banner b { display: block; }
.joinbox { margin-top: 6px; overflow-wrap: anywhere; } .joinbox .l { font-weight: 600; }
.linkrow { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-bottom: 8px; }
.docs { list-style: none; margin: 0; padding: 0; }
.docs li { padding: 5px 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
.docs li:last-child { border-bottom: 0; }
.docs .k { color: var(--muted); font-size: 12px; margin-left: 6px; }
.share-row { display: flex; gap: 8px; flex-wrap: wrap; }
.share-row input { flex: 1 1 260px; width: auto; min-width: 0; }
details.embed { margin-top: 12px; }
details.embed summary { cursor: pointer; font-weight: 600; }
.opt { display: inline-flex; gap: 6px; align-items: center; font-weight: 400; margin: 8px 14px 0 0; }
.opt input { width: auto; }
textarea { width: 100%; margin-top: 8px; font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; padding: 8px; border: 1px solid var(--line);
  border-radius: 7px; background: var(--bg); color: var(--ink); resize: vertical; }
`;

/** Public-site helpers: dates with a year, countdowns, cards, change text. Needs BASE_JS. */
export const PUBLIC_JS = String.raw`
var fmtFull = new Intl.DateTimeFormat(undefined, { timeZone: TZ, weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function whenOf(iso) { return iso ? fmtFull.format(new Date(iso)) : "?"; }
function until(iso) {
  var m = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (m <= 0) return "now";
  if (m < 60) return "in " + m + " min";
  var h = Math.floor(m / 60);
  if (h < 24) return "in " + h + " h" + (m % 60 ? " " + (m % 60) + " min" : "");
  var d = Math.round(m / 1440);
  return "in " + d + (d === 1 ? " day" : " days");
}
// ?t=90, ?t=1m30s, ?t=1h2m3s, ?t=1:02:03 -> seconds (0 if absent or not a time).
function startFrom(search) {
  var m = /[?&]t=([^&#]*)/.exec(search || "");
  if (!m) return 0;
  var s; try { s = decodeURIComponent(m[1]); } catch (e) { return 0; }
  var n = /^(\d+)(?::(\d+))?(?::(\d+))?$/.exec(s);
  if (n) { var a = [n[1], n[2], n[3]].filter(function (x) { return x !== undefined; }).map(Number); return a.length === 1 ? a[0] : a.length === 2 ? a[0] * 60 + a[1] : a[0] * 3600 + a[1] * 60 + a[2]; }
  var u = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
  return u && s ? (+(u[1] || 0)) * 3600 + (+(u[2] || 0)) * 60 + (+(u[3] || 0)) : 0;
}
function safeUrl(u) { return typeof u === "string" && /^https?:[/][/]/i.test(u) ? u : null; }
function ext(href, text) { return el("a", { href: safeUrl(href) || "#", text: text, target: "_blank", rel: "noopener noreferrer" }); }

// stage -> [label shown, colour class]
var STAGES = { upcoming: ["upcoming", "upcoming"], live: ["live", "live"], stitching: ["processing", "processing"],
  video_ready: ["video", "ready"], ready: ["video + transcript", "ready"], failed: ["not recorded", "nofile"],
  not_recorded: ["not recorded", "nofile"], cancelled: ["cancelled", "cancelled"] };
function stagePill(stage) {
  if (stage === "upcoming") return null;   // the date and the "Upcoming" heading already say so; a pill is for what is different (live, cancelled, video)
  var s = STAGES[stage] || [stage, "nofile"];
  return el("span", { "class": "pill s-" + s[1], text: s[0] });
}

// A municipality's badge in the color its feed was given (readable text: black or white by brightness).
function inkFor(hex) {
  var n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "#111" : "#fff";
}
function muniBadge(m) {
  var s = el("span", { "class": "muni", text: m.source });
  if (m.sourceColor && /^#[0-9a-f]{6}$/i.test(m.sourceColor)) { s.style.background = m.sourceColor; s.style.color = inkFor(m.sourceColor); }
  return s;
}

function meetingCard(m) {
  var sub = [whenOf(m.start), m.body && m.body !== m.title ? m.body : null, m.duration ? lenOf(m.duration) : null].filter(Boolean).join(" · ");
  var quiet = m.stage === "cancelled" || m.stage === "not_recorded" || m.stage === "failed";
  return el("a", { "class": "mcard" + (quiet ? " quiet" : ""), href: "/m/" + encodeURIComponent(m.id) },
    m.poster ? el("img", { "class": "p", src: m.poster, alt: "", loading: "lazy", width: "128", height: "72" }) : el("span", { "class": "p ph", "aria-hidden": "true" }, icon(m.hasVideo ? "film" : "calendar")),
    el("div", { "class": "b" },
      el("div", { "class": "mh" }, m.source ? muniBadge(m) : null, stagePill(m.stage)),
      el("div", { "class": "t", text: m.title }), el("div", { "class": "s", text: sub })));
}

function changeText(c) {
  var d = c.doc ? c.doc.title : "";   // the feed's own kind ("AgendaCover") is an internal label: the title says what it is
  switch (c.kind) {
    case "added": return "Announced for " + whenOf(c.to);
    case "date_changed": return "Moved from " + whenOf(c.from) + " to " + whenOf(c.to);
    case "time_changed": return "Time changed from " + whenOf(c.from) + " to " + whenOf(c.to);
    case "cancelled": return "Cancelled";
    case "reinstated": return "Back on the schedule";
    case "document_added": return "Added " + d;
    case "document_changed": return "Updated " + d;
    case "document_removed": return "Removed " + d;
    case "join_started": return "The recorder is joining the meeting";
    case "join_waiting": return "Waiting to be let in";
    case "join_admitted": return "Let into the meeting" + (c.detail ? " (" + c.detail + ")" : "");
    case "join_not_admitted": return c.detail || "The recorder was not let in";
    case "recording_started": return "Recording started" + (c.detail ? " (" + c.detail + ")" : "");
    case "recording_ended": return "Recording ended" + (c.detail ? " (" + c.detail + ")" : "");
    case "stitch_started": return "Joining the recording's parts into one video";
    case "stitch_ended": return "Video ready" + (c.detail ? " (" + c.detail + ")" : "");
    case "encoding_started": return "Making smaller copies" + (c.detail ? " (" + c.detail + ")" : "");
    case "encoding_ended": return "Smaller copies ready" + (c.detail ? " (" + c.detail + ")" : "");
    case "transcript_started": return "Transcription started";
    case "transcript_done": return "Transcript ready";
    case "transcript_failed": return "Transcription failed";
  }
  return c.kind;
}
`;
