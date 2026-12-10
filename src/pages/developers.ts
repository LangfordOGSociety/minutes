/**
 * /developers : how to connect to this site from other software.
 * Public, no sign-in. The account page still holds keys and the embed builder.
 *
 * Same String.raw rules as the other pages. __TZ__ is replaced at startup.
 */
import { BASE_CSS, BASE_JS, PUBLIC_CSS } from "./common.js";

export const DEVELOPERS_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>For developers · minutes</title>
<meta name="description" content="Read meetings over the API, ask an assistant through MCP, or receive webhooks when a recording or transcript is ready.">
<link rel="icon" href="data:,">
<style>
${BASE_CSS}
${PUBLIC_CSS}
.lead { font-size: 26px; letter-spacing: -.02em; margin: 8px 0 6px; }
.intro { margin-top: 0; }
.method h2 { display: flex; align-items: center; gap: 10px; }
.method h2 svg { flex: none; color: var(--accent); }
.method ul { margin: 8px 0; padding-left: 1.2em; }
.method li { margin: 4px 0; }
.method code, .method pre { font-size: 13px; }
</style>
</head>
<body>
<header>
  <h1><a href="/">minutes</a></h1>
  <span class="me" id="me"></span>
</header>
<main>
  <h2 class="lead">For developers</h2>
  <p class="intro">Three ways to use these meetings from your own software. The same public pages you see here: no hidden meetings, and never a join passcode.</p>

  <section class="method" id="api">
    <h2>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="M8 8l-4 4 4 4M16 8l4 4-4 4"/></svg>
      API
    </h2>
    <p>Read the list of meetings, one meeting, what changed, and what was said. Those reads need no account.</p>
    <ul>
      <li><code>GET /api/v1/meetings</code> upcoming or past, with <code>source</code>, <code>body</code>, dates, and a title search.</li>
      <li><code>GET /api/v1/meetings/{id}</code> one meeting, its recording, and its public history. <code>{id}</code> is the slug in <code>/m/{id}</code>.</li>
      <li><code>GET /api/v1/search?q=</code> passages from transcripts, each with a link that starts the video at that second.</li>
      <li><code>GET /api/changes</code> announcements, moves, cancellations, documents, and transcripts.</li>
    </ul>
    <p>Downloading a video or a transcript needs an API token. Sign in, confirm your email, and make a key on your <a href="/account#keys">account page</a>. Send it as <code>Authorization: Bearer mnt_...</code>. A token can be limited to read-only, or allowed to download.</p>
    <pre>curl "https://YOUR-HOST/api/v1/meetings?scope=upcoming"</pre>
    <p>The <a href="/api/docs">API documentation</a> is the full reference, and <a href="/api/v1/openapi.json">openapi.json</a> is the same description for code. To put a player on another site, use <code>/embed/{id}</code>. The <a href="/account#embed">embed builder</a> writes the iframe for you once you are signed in.</p>
  </section>

  <section class="method" id="mcp">
    <h2>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><circle cx="6" cy="12" r="2.2"/><circle cx="18" cy="7" r="2.2"/><circle cx="18" cy="17" r="2.2"/><path d="M8.2 12h7.2M16.2 8.6l-6.2 2.2M16.2 15.4l-6.2-2.2"/></svg>
      MCP
    </h2>
    <p><code>POST /mcp</code> speaks the Model Context Protocol, so an assistant can look up meetings, read a transcript, and search what was said. The reply is JSON-RPC over plain HTTP. There is no session.</p>
    <p>Every call needs an API token in <code>Authorization: Bearer</code>. A sign-in cookie is not accepted. Any token works. The read scope that every token has is enough. Each call is counted on that key, and revoking the key cuts the assistant off.</p>
    <ul>
      <li><code>list_municipalities</code> the municipalities and bodies, with counts.</li>
      <li><code>find_meetings</code> by municipality, body, date, and time of day. Times are local to this server.</li>
      <li><code>get_meeting</code> status, the city's documents, and how to join while it is upcoming or live.</li>
      <li><code>get_transcript</code> the transcript as lines, or a stretch of it.</li>
      <li><code>search_transcripts</code> passages, each with the speaker, the second, and a link.</li>
    </ul>
    <p>How to connect Claude, Cursor, and other clients is on the <a href="/api/docs#mcp">API documentation</a>.</p>
  </section>

  <section class="method" id="webhooks">
    <h2>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="M14 7a4 4 0 0 1 0 6l-1.2 1.2a4 4 0 0 1-5.6-5.6L8.4 7.4"/><path d="M10 17a4 4 0 0 1 0-6l1.2-1.2a4 4 0 0 1 5.6 5.6L15.6 16.6"/></svg>
      Webhooks
    </h2>
    <p>An administrator can register a public https address. This site POSTs JSON when something happens. The body is the public meeting, plus the capture or the recording. It does not include the join link, the passcode, or an email.</p>
    <ul>
      <li><code>meeting.scheduled</code> a meeting was put on the capture schedule.</li>
      <li><code>recording.started</code> and <code>recording.ended</code> the capture began and ended.</li>
      <li><code>stitch.started</code> and <code>stitch.ended</code> the recording's parts are being joined into one video, and the video is ready.</li>
      <li><code>encoding.started</code> and <code>encoding.ended</code> smaller copies of the video are being made, and are ready.</li>
      <li><code>transcription.started</code> and <code>transcription.ended</code> the transcript was started, and is ready or failed.</li>
      <li><code>diarization.ended</code> speakers have been separated, when a speaker count was written.</li>
    </ul>
    <p>The same moments appear in the meeting's History on its page (recording started and ended, video ready, smaller copies, transcription), at the time they happened. <code>stitch.*</code>, <code>encoding.started</code> and <code>transcription.started</code> carry the meeting and a <code>recording</code> object: <code>slug</code>, <code>at</code>, and for stitching the number of <code>parts</code> and the video's length in <code>seconds</code>; for encoding the <code>heights</code> being made and the <code>encoder</code>. Events that were already in the past when webhooks were turned on, or more than three hours old when noticed, are not sent.</p>
    <p>Each request is signed. The header <code>X-Minutes-Signature</code> is <code>t=</code> the unix time, <code>v1=</code> the hex HMAC-SHA256 of <code>&lt;time&gt;.&lt;body&gt;</code> using a secret shown once when the webhook is created. A failed delivery is retried. A redirect or a 4xx response is not. Treat the delivery id as something you may see twice.</p>
    <p>Create one, send a test, and read the recent deliveries on the admin page, under <a href="/admin#webhooks">Webhooks</a>. That page is for administrators.</p>
  </section>
</main>
<script>
"use strict";
var TZ = __TZ__;
${BASE_JS}
renderMe(document.getElementById("me"), false);
</script>
</body>
</html>
`;
