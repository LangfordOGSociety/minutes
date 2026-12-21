/**
 * Web interface: the public site, the capture admin, sign-in.
 *
 * node:http only (no runtime deps beyond playwright). Routes:
 *
 * Public (anyone; capability "watch"):
 *   GET    /                         upcoming and past meetings, recent changes (pages/public.ts)
 *   GET    /m/:slug                  one meeting: status, video, transcript, history (pages/meeting.ts)
 *   GET    /api/meetings             ?scope=upcoming|past &body &from &to &q &limit &offset
 *   GET    /api/meetings/:slug       detail + recording + public history; /status is polled
 *   GET    /api/changes              recent announcements, moves, cancellations, documents
 *   GET    /search                   search every public transcript (pages/search.ts)
 *   GET    /developers               API, MCP, and webhooks (pages/developers.ts)
 *   POST   /mcp                      MCP (JSON-RPC, needs an API token): find_meetings by municipality, date and time, get_meeting, get_transcript, search_transcripts
 *   GET    /api/search               ?q= &body &from &to &limit &offset: passages with highlighted snippets and a link at the second
 *   GET    /api/recordings           published recordings, public fields only
 *   GET    /media/:slug/:file        a published recording's video, subtitles, transcript, live draft
 *   GET    /api/status?within=45     busy: a capture running or due (the deploy guard); counts only
 *
 * Accounts:
 *   GET    /login, /account          sign in, change password (pages/login.ts)
 *   GET    /api/me                   who is signed in, and what they may do
 *   POST   /api/login                {email, password}; sets the session cookie
 *   POST   /api/logout
 *   POST   /api/account/password     {current, password}
 *   POST   /api/signup               {email, password, name?} -> emails a code (only with mail set up)
 *   POST   /api/signup/verify        {email, code} -> verified and signed in
 *   POST   /api/account/verify       {code}  (signed in, not yet verified)
 *   POST   /api/account/verify/resend
 *   POST   /api/password/forgot      {email} -> emails a reset code (if the account exists)
 *   POST   /api/password/reset       {email, code, password}
 *
 * Admin (admin.view to read, admin.manage to change). All under /admin and
 * /api/admin, so a proxy can keep them off the internet by path:
 *   GET    /admin                    the capture page (pages/admin.ts)
 *   GET    /admin/media/:slug/:file  a recording's media, parts and transcript files (never manifest.json: it holds the passcode)
 *   GET    /api/admin/info           timezone, tzdata, lead time
 *   GET    /api/admin/recordings     every recording, incl. failed attempts
 *   POST   /api/admin/recordings/:slug/retranscribe  ask the transcriber to do it again (when it failed, or is done)
 *   GET    /api/admin/recordings/:slug/speakers  the transcript's speaker labels (first line, time spoken) and their names
 *   PUT    /api/admin/recordings/:slug/speakers  {names: {"Speaker 4": "Mayor Smith"}}: replaces the set; shown on every transcript view
 *   GET    /api/admin/jobs           scheduled / running / finished captures
 *   POST   /api/admin/jobs           {link, start, slug?, name?, email?}
 *   PATCH  /api/admin/jobs/:id       edit a scheduled capture
 *   DELETE /api/admin/jobs/:id       cancel, or stop a running capture
 *   POST   /api/admin/jobs/:id/retry another attempt at a finished capture's meeting
 *   GET    /api/admin/jobs/:id/screen  PNG of what the bot's display shows now
 *   GET    /api/admin/jobs/:id/log   tail of that capture's log
 *   GET    /api/admin/session        saved Zoom login state
 *   POST   /api/admin/session/check  check (and refresh) the saved login now
 *   GET    /api/account/tokens       your API tokens (tokens.own: needs a confirmed email)
 *   POST   /api/account/tokens       {label, scopes?, expiresInDays?} -> {token (shown once), record}
 *   DELETE /api/account/tokens/:id   revoke
 *   GET    /api/account/usage        your API usage (?days=30)
 *   GET    /api/account/alerts       your saved searches (alerts.own: confirmed email; needs mail set up)
 *   POST   /api/account/alerts       {query, body?} -> emails you when a new meeting's transcript matches
 *   DELETE /api/account/alerts/:id
 *   GET    /alerts/:token/stop       the email's link: a page that asks (POST /api/alerts/stop {token} stops it)
 *   GET    /api/admin/tokens         everyone's tokens;  DELETE /api/admin/tokens/:id  revoke
 *   PATCH  /api/admin/tokens/:id     {downloadBps}: that token's own download speed cap (0 = the default)
 *   GET    /api/admin/usage          per day, token, user, top files (?days, ?user)
 *   GET    /api/v1/openapi.json, /api/docs   the API's description
 *   GET    /api/v1/meetings[/:id[/status|/files[/:name]]], /changes, /me   the API; downloads need a bearer token
 *   GET    /api/admin/audit          audit log, newest first (?action, actor, target, before, limit)
 *   GET    /admin/feeds              feeds: where meetings are found (pages/feeds.ts)
 *   GET    /admin/flags              reports on transcript lines, to review (pages/flags.ts)
 *   GET    /admin/training           the lines that train voices, to review and hear (pages/training.ts)
 *   GET    /admin/words              word corrections per municipality (pages/words.ts)
 *   GET|POST /api/admin/corrections[?scope=], DELETE /api/admin/corrections/:id   the rules (corrections.ts), applied when serving
 *   GET    /api/admin/training?meeting=&speaker=&from=&to=&source=&limit=&offset=  every training sample with its meeting, words and a media address to hear it
 *   POST   /api/meetings/:id/flags   {index, start, reason, comment}: a reader reports a transcript line (public, 10 an hour per client)
 *   POST   /api/meetings/:id/speakers {label, name, note}: a reader suggests a name for a voice still called Speaker N (public, 10 an hour per client)
 *   GET    /api/admin/speaker-suggestions   the open suggestions by voice; POST .../:id/accept {name?} | .../:id/reject
 *   GET    /api/admin/flags?status=open|resolved|dismissed|all&reason=   the reports and their counts
 *   POST   /api/admin/flags/:id/resolve {action: corrected|fixed|dismissed, text?, note?}: every open report of that line
 *   POST   /api/admin/flags/:id/reopen
 *   GET    /api/admin/feeds          parsers and feeds, with health and recent runs
 *   POST   /api/admin/feeds          {name, parser, config, slugPrefix, policy, intervalMin, enabled}
 *   PATCH  /api/admin/feeds/:id      same fields, all optional
 *   DELETE /api/admin/feeds/:id
 *   POST   /api/admin/feeds/:id/run  poll now
 *   POST   /api/admin/documents/run  fetch the meeting documents that are due now (docs.ts)
 *   GET    /doc/:id/:name            a meeting's stored document (public meetings only)
 *   POST   /api/admin/feeds/preview  {parser, config, feedId?}: fetch + parse (+ diff), nothing saved
 *   GET    /api/admin/feeds/:id/changes  what its runs changed
 *   GET    /api/admin/meetings?view=review|upcoming|recent
 *   POST   /api/admin/meetings/:id/approve | reject | unreject   the review queue (unreject: back to waiting)
 *   POST   /api/admin/meetings/:id/merge {into} | split   dedup by hand
 *   GET|PATCH|DELETE /api/admin/meetings/:id   (id or slug) edit details {title, body, agendaUrl, pageUrl, streamUrl, startLocal}; delete
 *   POST   /api/admin/meetings/:id/hide | show        pull a meeting (and its files) from the public site
 *   GET    /api/admin/meetings/:id/changes            its history
 *   GET    /api/admin/users          accounts
 *   PATCH  /api/admin/users/:id      {role?, disabled?}
 *   GET    /api/admin/voices[?scope=]  taught voices (the roster and its samples; never an embedding)
 *   POST   /api/admin/voices/people  {scope, name} | DELETE /api/admin/voices/people/:id
 *   POST   /api/admin/voices/samples {personId | scope+name, slug, start, end}: learn a clip (seconds or mm:ss) | DELETE .../samples/:id
 *   POST   /api/admin/recordings/:slug/speakers/teach  {label, name}: learn that voice from its longest turns
 *   POST   /api/admin/recordings/:slug/speakers/line  {start, name}: name ONE line (empty name = take it away)
 *   POST   /api/admin/recordings/:slug/speakers/auto  {label|all, action: confirm|reject}: review the names found automatically (autoname.ts)
 *   POST   /api/admin/recordings/:slug/speakers/teach-lines  {name, starts?}: learn a person from the lines named one by one (only the selected ones with starts)
 *   POST   /api/admin/recordings/:slug/lines/speaker  {starts: [..], name}: name SEVERAL lines at once (empty name = back to their voice's)
 *   POST   /api/admin/recordings/:slug/lines/text  {starts: [..], mode: one|each|restore, text}: the words of several lines at once
 *                                                  (one = the first gets them and the others are dropped; each = every line; restore = the original)
 *   GET    /api/admin/webhooks       registered webhooks (no signing secret)
 *   POST   /api/admin/webhooks       {label, url, events} -> {webhook, secret (shown once)}
 *   PATCH  /api/admin/webhooks/:id   {label?, url?, events?, enabled?, rotateSecret?}
 *   DELETE /api/admin/webhooks/:id
 *   POST   /api/admin/webhooks/:id/test   send a webhook.test delivery
 *   GET    /api/admin/webhooks/:id/deliveries
 *
 * Every admin write, and every password change, is recorded in the audit
 * log (audit.ts) with the fields it changed, redacted.
 *
 * Hardening: security headers on everything, a CSP with the pages' script
 * hashes, writes only from this origin with a JSON body, X-Forwarded-* only
 * from TRUSTED_PROXIES, caps on URL, header and body size and on how long a
 * request may take to arrive.
 */
import { execFile } from "node:child_process";
import { pipeline } from "node:stream";
import { Bucket, Throttle, paced } from "./throttle.js";
import { closeSync, createReadStream, existsSync, openSync, readFileSync, readSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { ctlHandler, listenCtl } from "./ctl.js";
import { Accounts, AccountError, FailureLimiter, SESSION_MAX_AGE_S, capsFor, checkEmail, checkNewPassword, type Capability, type User } from "./accounts.js";
import { Audit, type Actor } from "./audit.js";
import { NightlyBackup, type NightlyOpts } from "./backup.js";
import { openDb } from "./db.js";
import { BadRequest, Scheduler, type Job, type SchedulerOpts } from "./jobs.js";
import type { Mailer } from "./mail.js";
import { Proxies, SECURITY_HEADERS, YOUTUBE_FRAME, embedAncestors, pageCsp } from "./net.js";
import { EMBED_PAGE } from "./pages/embed.js";
import { EMBED_LIST_PAGE } from "./pages/embedlist.js";
import "./feeds/parsers/index.js";
import { Poller, healthOf } from "./feeds/poller.js";
import { parserById, parsers } from "./feeds/registry.js";
import { FeedError, Feeds, type Feed } from "./feeds/store.js";
import { Sync, shownLink } from "./feeds/sync.js";
import { DocMirror } from "./docs.js";
import { browserFetcher, type DocFetcher } from "./docfetch.js";
import { isArchive, platformFor as platformOf } from "./platforms/registry.js";
import type { Meeting } from "./meetings.js";
import { ConfigError } from "./feeds/types.js";
import { FEEDS_PAGE } from "./pages/feeds.js";
import { ADMIN_PAGE } from "./pages/admin.js";
import { LOGIN_PAGE } from "./pages/login.js";
import { PUBLIC_PAGE } from "./pages/public.js";
import { DEVELOPERS_PAGE } from "./pages/developers.js";
import { MEETING_PAGE } from "./pages/meeting.js";
import { NEWS_KINDS, OVER_AFTER_MS, PUBLIC_KINDS, collapseDocFlaps, filterMeetings, publicChange, recordingOf, teamsJoin, toPublicMeeting, visible, type PublicMeeting } from "./site.js";
import type { Recording } from "./recordings.js";
import { zonedTime } from "./feeds/time.js";
import { platformFor } from "./platforms/registry.js";
import { startBackground } from "./background.js";
import { mcpHandle, type McpBackend } from "./mcp.js";
import { Registry, routeOf } from "./metrics.js";
import { accessLine } from "./accesslog.js";
import { AUDIO_DELETED, AUDIO_HOLD, FILE_RE, listRecordings, publicFiles, toPublic } from "./recordings.js";
import { SessionKeeper, type KeeperOpts } from "./session.js";
import { LoginCodes } from "./logincodes.js";
import { LOGINS, LoginFileError, describeState, loginKind, sanitizeState, teamsLogin } from "./logins.js";
import { saveStorageState } from "./login.js";
import { API_DOCS_PAGE, openApi } from "./apidocs.js";
import { Tokens, TokenError, activeToken, type ApiToken } from "./tokens.js";
import { Search, type Seg as SearchSeg } from "./search.js";
import { readLines, setLine, setLinesMany, clearLine, lineNameFor } from "./lines.js";
import { EditError, addEdit, addEdits, clearEdits, cleanText, editSegments, readEdits, shownSegments } from "./edits.js";
import { AUTO_MIN, autoName, confirmAuto, rejectAuto } from "./autoname.js";
import { NamesError, applyNames, nameSegments, cleanNames, cleanPersonName, kindOf, labelsOf, namedFile, readNames, writeNames, readAuto, writeAuto, appliedNames } from "./speakers.js";
import { Alerts, AlertError, type Alert } from "./alerts.js";
import { Ops } from "./ops.js";
import { VoiceError, Voices, bestTurns, lineTurns, moveEmbeddings } from "./voices.js";
import { FlagError, Flags, REASONS, type Action } from "./flags.js";
import { CorrectionError, Corrections, fixSegments } from "./corrections.js";
import { SuggestionError, Suggestions, cleanSuggestedName, isUnnamedLabel } from "./suggestions.js";
import { FLAGS_PAGE } from "./pages/flags.js";
import { WORDS_PAGE } from "./pages/words.js";
import { TRAINING_PAGE } from "./pages/training.js";
import { WebhookError, Webhooks, type DeliveryResult, type WebhookEvent } from "./webhooks.js";
import { prepareVocab } from "./agendavocab.js";
import { STOP_PAGE } from "./pages/stop.js";
import { latestFrame } from "./thumbs.js";
import { SEARCH_PAGE } from "./pages/search.js";
import { SLUG_RE, logger, notify, setOperatorSink } from "./util.js";

const log = logger("web");

export interface ServeOpts extends Omit<SchedulerOpts, "entry"> {
  /** Unix socket for `minutes ctl` (start / stop / restart a capture from inside the container). Off when unset. */
  ctlSocket?: string;
  host: string;
  port: number;
  tz: string;
  /** Mark the session cookie Secure (and use the __Host- prefix). Off only
   *  for plain-http development. */
  secureCookie: boolean;
  /** Comma-separated IPs/CIDRs whose X-Forwarded-For/-Proto are believed. */
  trustedProxies?: string;
  /** Outgoing mail (mail.ts). Without it, sign-up and password reset are off. */
  mailer?: Mailer | null;
  /** Where a reader reports a mistake (a `mailto:` or https address): shown in every page's footer when set. */
  contactUrl?: string;
  /** The site's address, for links in emails and in page metadata (canonical, previews, oEmbed). */
  publicUrl?: string;
  /** Download speed caps in bytes/second (#36; throttle.ts): all API downloads together, and each token. 0 or unset = unlimited. */
  downloadBps?: number;
  tokenDownloadBps?: number;
  /** Make poster images for recordings that have a video and none yet (thumbs.ts). Default on; tests turn it off. */
  thumbnails?: boolean;
  /** Heights of the smaller copies made of each recording for slow connections, best first (default 720, 480, 360; `false` = none; renditions.ts). */
  renditions?: number[] | false;
  /** How many days to keep the sound of a YouTube meeting after its transcript is done, for transcribing again (default 0: delete at once; parts.ts). */
  keepAudioDays?: number;
  /** Remove a failed capture attempt's folder this many days after it, when it recorded nothing worth keeping or a later attempt succeeded (parts.ts). Unset = keep. */
  keepFailedDays?: number;
  /** Serve Prometheus metrics on this port (its own listener: never reachable through the ingress). Unset = no metrics server. */
  metricsPort?: number;
  /** Write an access-log line with the User-Agent for every request (LOG_USER_AGENT=1): off by default, see accesslog.ts. */
  logUserAgent?: boolean;
  /** Delete a recording's raw capture parts once its MP4 is verified and this many days old (parts.ts). Unset = keep them. */
  keepPartsDays?: number;
  /** How long the recordings list and the public model are kept before being rebuilt, in ms (default 5000; 0 = rebuild every time,
   *  which the tests use). Any write request, and any change to a meeting or a capture, rebuilds them at once. */
  snapshotMs?: number;
  /** Searches allowed per minute per client address (default 60; 429 beyond). */
  searchesPerMinute?: number;
  /** Also email the operator's messages (captures, transcripts, login, backups, feeds) to this address. Needs mail. */
  operatorEmail?: string;
  /** Who may frame /embed/<meeting> (net.ts embedAncestors): "*" (default), "none", or origins. */
  embedOrigins?: string;
  /** Where the optional Teams sign-in is kept (default <out>/.auth/teams-auth.json; env TEAMS_AUTH). */
  teamsAuth?: string;
  session: Omit<KeeperOpts, "auth" | "out" | "leadMs" | "kind">;
  /** How long `POST /api/sessions/upload` waits for the check of the sign-in it was sent before answering "checking" (default 8 s). */
  uploadCheckWaitMs?: number;
  /** Nightly backups; null = off. */
  backup: Omit<NightlyOpts, "auth" | "notifyUrl"> | null;
  /** Poll feeds on their schedule (off in tests: they use Run now). */
  pollFeeds?: boolean;
  /** Mirror meeting documents (docs.ts): a fetcher, or false for off (tests). Default: the headed browser on DISPLAY (:99). */
  docMirror?: DocFetcher | false;
  /** Read a stored PDF's text (default: pdftotext). */
  docText?: (file: string) => Promise<string | null>;
}

const MEDIA_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mkv": "video/x-matroska",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".json": "application/json",
  ".vtt": "text/vtt; charset=utf-8",
  ".srt": "application/x-subrip; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};
const MAX_URL = 2048;

/** Public read-only endpoints other sites may call from a browser (no cookies are involved: tokens go in a header). */
const CORS_EXPOSE = "Content-Length, Content-Range, Accept-Ranges, Retry-After, WWW-Authenticate";
/** Files the admin's /admin/media may serve: media, subtitles and the transcript's own JSON, not the manifest (it holds the join link and passcode). */
export const adminMediaOk = (f: string): boolean => !f.endsWith(".json") || /(\.transcript|\.speakers|\.zoom-captions)\.json$|^(live|speaker-names)\.json$/.test(f);
const corsPath = (p: string[]) => (p[0] === "api" && (p[1] === "v1" || p[1] === "meetings" || p[1] === "changes" || p[1] === "search")) || p[0] === "media" || p[0] === "oembed" || p[0] === "mcp";
function openCors(res: http.ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Expose-Headers", CORS_EXPOSE);
}

/** Count the body bytes written to a response (so Range responses count what they sent, an aborted download what got out). */
function countBytes(res: http.ServerResponse): () => number {
  let n = 0;
  const len = (c: unknown) => (typeof c === "string" ? Buffer.byteLength(c) : c instanceof Uint8Array ? c.byteLength : 0);
  const write = res.write.bind(res) as (...a: unknown[]) => boolean, end = res.end.bind(res) as (...a: unknown[]) => http.ServerResponse;
  res.write = ((c: unknown, ...a: unknown[]) => { n += len(c); return write(c, ...a); }) as typeof res.write;
  res.end = ((c?: unknown, ...a: unknown[]) => { n += len(c); return end(c, ...a); }) as typeof res.end;
  return () => n;
}

/** An alert as its owner sees it: never the token that stops it from an email. */
const publicAlert = (a: Alert) => ({ id: a.id, query: a.query, body: a.body, createdAt: a.createdAt, lastSentAt: a.lastSentAt });

/** A token as its owner (or an admin) sees it: never its hash. */
const publicToken = (t: ApiToken) => ({ id: t.id, prefix: t.prefix, label: t.label, scopes: t.scopes, createdAt: t.createdAt, expiresAt: t.expiresAt,
  lastUsedAt: t.lastUsedAt, revokedAt: t.revokedAt, active: activeToken(t), downloadBps: t.limits?.downloadBps ?? null });

/** A whole-number query parameter within bounds, else the default. */
const int = (s: string | null, d: number, lo: number, hi: number) => Math.min(Math.max(Number.parseInt(s ?? "", 10) || d, lo), hi);

function send(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const isText = typeof body === "string" || Buffer.isBuffer(body);
  const data = isText ? body as string | Buffer : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": isText ? "text/plain; charset=utf-8" : "application/json",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(data);
}

function readBody(req: http.IncomingMessage, limit = 16 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    if (Number(req.headers["content-length"] ?? 0) > limit) { reject(new BadRequest("request too large", 413)); return; }
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) { reject(new BadRequest("request too large", 413)); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function cookies(req: http.IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** Where to go after signing in: a path on this site only. */
export function safeNext(v: string | null): string {
  return v && /^\/(?![/\\])[^\s]*$/.test(v) ? v : "/";
}

/** A job as the admin page sees it: never the link (it can hold the
 *  passcode) or the email, only the meeting ID and whether an email is set. */
function adminJob(j: Job) {
  const { link, email, ...rest } = j;
  return { ...rest, meetingId: platformFor(link)?.publicId(link) ?? "?", hasEmail: !!email };
}

/** A join link as admins may see it: platform + meeting number, a URL
 *  without the passcode, and whether a passcode is on file. Null = none. */
/** A join link that came as a document (Microsoft Teams, from a city's schedule page): shown like any other join link. */
function teamsLinkOf(m: Meeting) {
  const t = teamsJoin(m);
  return t ? { label: t.platform + (t.id ? " " + t.id : ""), url: t.url, passcode: /[?&]p=/.test(t.url) } : null;
}

function joinLinkOf(link: string | undefined) {
  if (!link) return null;
  const p = platformOf(link);
  return { label: shownLink(link), url: p?.publicUrl?.(link) ?? null, passcode: /[?&]pwd=/.test(link) };
}

/** A user as the pages see them. */
function meOf(u: User) {
  return { email: u.email, name: u.name, role: u.role, mustChangePassword: u.mustChangePassword,
    verified: !!u.emailVerifiedAt, caps: capsFor(u) };
}

/** A user as the admin's Users list shows them. */
function adminUser(u: User) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, verified: !!u.emailVerifiedAt, disabled: !!u.disabledAt,
    mustChangePassword: u.mustChangePassword, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt };
}

const UNVERIFIED_DAYS = 7;

/** What the audit log keeps of a job (redacted on the way in). */
function jobSnap(j: Job): Record<string, unknown> {
  return { slug: j.slug, link: j.link, start: j.start, name: j.name, email: j.email ?? null, status: j.status };
}

/** Writes must come from our own pages: a cross-site form or fetch can't
 *  set a JSON content type without a preflight we never answer, and the
 *  Origin, when present, has to be us. */
function sameOrigin(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

function tail(file: string, bytes = 64 * 1024): string {
  if (!existsSync(file)) return "";
  const size = statSync(file).size;
  const start = Math.max(0, size - bytes);
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    let s = buf.toString("utf8");
    if (start > 0) s = s.slice(s.indexOf("\n") + 1);
    // Agent chatter is noise in a browser log view.
    return s.split("\n").filter((l) => !/agent signal:|_XSERVTrans|dumped \d/.test(l)).join("\n");
  } finally {
    closeSync(fd);
  }
}

/** pace: buckets to throttle this response through (API downloads; see throttle.ts). */
/** What the public may keep: a video, a smaller copy or a poster is written once, so a browser or a cache in front may keep it for an hour. Everything
 *  else (a transcript, the live draft) is asked about each time. Admin media never uses this. */
const sharedCache = (file: string): string => (/\.(mp4|jpg)$/i.test(file) ? "public, max-age=3600" : "no-cache");

function serveFile(req: http.IncomingMessage, res: http.ServerResponse, file: string, pace: Bucket[] = [], cache = "no-cache"): void {
  const stream = (s: NodeJS.ReadableStream) => {
    if (!pace.length) return void s.pipe(res);
    // pipeline ends everything if the client goes away mid-download.
    pipeline(s, paced(pace), res, () => { /* aborts are normal */ });
  };
  const type = MEDIA_TYPES[path.extname(file).toLowerCase()];
  if (!type || !existsSync(file)) return send(res, 404, "not found");
  const st = statSync(file), size = st.size;
  const etag = `W/"${size.toString(16)}-${Math.round(st.mtimeMs).toString(16)}"`;
  const base = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": cache, ETag: etag, "Last-Modified": st.mtime.toUTCString() };
  // A whole file asked about again: unchanged is a 304 with no body (a Range request is always answered).
  if (!req.headers.range) {
    const inm = req.headers["if-none-match"], ims = Date.parse(String(req.headers["if-modified-since"] ?? ""));
    if ((inm !== undefined && inm.split(",").map((x) => x.trim()).includes(etag)) || (inm === undefined && ims >= Math.floor(st.mtimeMs / 1000) * 1000)) {
      res.writeHead(304, { "Cache-Control": cache, ETag: etag, "Last-Modified": base["Last-Modified"] });
      return void res.end();
    }
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(end, size - 1);
    if (start > end || start >= size) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      return void res.end();
    }
    res.writeHead(206, { ...base, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) });
    if (req.method === "HEAD") return void res.end();
    return stream(createReadStream(file, { start, end }));
  }
  res.writeHead(200, { ...base, "Content-Length": String(size) });
  if (req.method === "HEAD") return void res.end();
  stream(createReadStream(file));
}

function screenshot(display: string, width: number, height: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile("ffmpeg", ["-loglevel", "error", "-f", "x11grab", "-draw_mouse", "0", "-video_size", `${width}x${height}`, "-i", `${display}.0`,
      "-frames:v", "1", "-vf", "scale=960:-1", "-f", "image2pipe", "-vcodec", "png", "-"],
      { encoding: "buffer", maxBuffer: 16 * 1024 * 1024, timeout: 10_000 },
      (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

export interface App {
  server: http.Server;
  /** The Prometheus registry (metrics.ts); `metricsServer()` serves it. */
  metrics: Registry;
  metricsServer(): http.Server;
  accounts: Accounts;
  sched: Scheduler;
  audit: Audit;
  tokens: Tokens;
  search: Search;
  alerts: Alerts;
  /** Mirrored meeting documents and the join links read from them. */
  docs: DocMirror;
  /** Look at transcript status now and tell the operator about new ones (it also runs by itself). */
  checkTranscripts(): void;
  /** Outbound webhooks (webhooks.ts). */
  webhooks: Webhooks;
  /** Taught voices (voices.ts): admin only, never public. */
  voices: Voices;
  /** One pass of automatic speaker names now (autoname.ts); the server runs it every 2 minutes. */
  autoNames: () => void;
  /** Reports on transcript lines (flags.ts): readers make them, admins review them. */
  flags: Flags;
  /** Names readers suggest for voices nobody has named (suggestions.ts). */
  suggestions: Suggestions;
  /** Email alert matches for meetings not handled yet (it also runs after each search index pass). */
  processAlerts(): Promise<number>;
  /** Re-read transcripts into the search index now (it also runs by itself). */
  syncSearch(force?: boolean): void;
  /** Make any missing poster images now; resolves with how many were made. */
  syncThumbs(): Promise<number>;
  /** Stop timers and captures, close the database. */
  close(): Promise<void>;
}

/** Everything but listening and signal handling (tests use this). */
export function createApp(o: ServeOpts, entry: string): App {
  const db = openDb(path.join(o.out, "minutes.db"));
  const accounts = new Accounts(db);
  const audit = new Audit(db);
  const tokens = new Tokens(db);
  const search = new Search(db);
  const alerts = new Alerts(db);
  const nameCache = new Map<string, string>();
  const throttle = new Throttle({ globalBps: o.downloadBps, tokenBps: o.tokenDownloadBps });
  const proxies = new Proxies(o.trustedProxies);
  const cookieName = o.secureCookie ? "__Host-minutes_session" : "minutes_session";
  const cookieAttrs = `Path=/; HttpOnly; SameSite=Lax${o.secureCookie ? "; Secure" : ""}`;
  const failsByIp = new FailureLimiter(30, 15 * 60_000);
  const failsByAccount = new FailureLimiter(10, 15 * 60_000);
  // Counted on every attempt, not only failures: these send mail.
  const signupsByIp = new FailureLimiter(5, 3_600_000);
  const mailsByIp = new FailureLimiter(10, 3_600_000);
  const mailsByAccount = new FailureLimiter(3, 3_600_000);
  // Full-text search is the one public endpoint that does real work per request: 60 a minute per client.
  const searchesByIp = new FailureLimiter(o.searchesPerMinute ?? 60, 60_000);
  const suggestByIp = new FailureLimiter(10, 3_600_000);   // names suggested for voices an hour per client (suggestions.ts)
  const flagsByIp = new FailureLimiter(30, 3_600_000);   // reports on transcript lines an hour per client (flags.ts)
  const mcpByIp = new FailureLimiter(10, 60_000);   // refused MCP attempts (no or bad token) a minute per client
  const mcpByToken = new FailureLimiter(120, 60_000);   // MCP calls a minute per token
  const codeFailsByIp = new FailureLimiter(30, 15 * 60_000);
  const mailer = o.mailer ?? null;
  const site = (o.publicUrl ?? "").replace(/\/$/, "");
  const frameAncestors = embedAncestors(o.embedOrigins);
  const prune = () => {
    try {
      accounts.pruneSessions();
      tokens.prune();
      for (const email of accounts.deleteUnverified(UNVERIFIED_DAYS)) {
        audit.record({ id: null, label: "system" }, "user.expire", { type: "user", label: email }, { verified: false }, null);
        log.info(`deleted an account never verified in ${UNVERIFIED_DAYS} days`);
      }
    } catch (e) { log.warn("pruning accounts failed", e); }
  };
  const pruneTimer = setInterval(prune, 3_600_000);
  pruneTimer.unref();
  log.info(mailer ? `mail from ${mailer.from}: sign-up and password reset are on` : "no SMTP_URL: sign-up and password reset are off");
  /** Send without failing the request; mail problems go to the log. */
  const mail = (to: string, subject: string, text: string, note?: string) =>
    mailer!.send({ to, subject, text: text + `\n\n-- \nminutes${site ? " · " + site : ""}\nAn automatic message; replies aren't read.\n`, note })
      .catch((e) => log.error("sending mail failed", e));
  if (!accounts.count("admin")) {
    log.warn("no admin account yet: run `minutes user add --admin <email>` on the server to create one");
  }

  // Each platform's saved sign-in: Zoom's is --auth, Teams' (optional) lives on the recordings volume so the admin page can replace it.
  const teamsAuth = o.teamsAuth ?? path.join(o.out, ".auth", "teams-auth.json");
  const authFiles: Record<string, string | null> = { zoom: o.auth, teams: teamsAuth };
  const sched = new Scheduler({ ...o, entry, authFor: (id) => (id === "teams" ? (existsSync(teamsAuth) ? teamsAuth : null) : o.auth) }, db);
  sched.start();
  const feeds = new Feeds(db);
  const sync = new Sync(db, sched, o.tz, o.session.notifyUrl);
  const poller = new Poller(feeds, { tz: o.tz }, sync);
  if (o.pollFeeds !== false) poller.start();
  // Meeting documents are kept (and read for join links) under <out>/.documents, which listRecordings never looks at.
  const docs = new DocMirror({ db, dir: path.join(o.out, ".documents"), meetings: sched.meetings, sync, feedOf: (id) => feeds.get(id),
    fetcher: o.docMirror || browserFetcher({ display: process.env.DISPLAY ?? ":99" }), textOf: o.docText });
  if (o.docMirror !== false) docs.start();
  /** A feed as the admin page sees it. */
  const adminFeed = (f: Feed) => ({ ...f, httpCache: undefined, health: healthOf(f), running: poller.isRunning(f.id),
    parserLabel: parserById(f.parser)?.label ?? f.parser, runs: feeds.runs(f.id, 10) });
  /** Where the meeting's link came from when a document gave it ("Dial in Instructions"), else null. */
  const joinSourceOf = (m: Meeting): string | null => {
    if (!m.link) return null;
    const det = sync.changes({ meetingId: m.id, kinds: ["link_detected"], limit: 1 })[0];
    return det && det.after?.link === shownLink(m.link) ? String(det.after.document ?? "a document") : null;
  };
  /** A capture as the admin page shows it: the meeting's title and municipality beside the folder name. */
  const jobView = (j: Job) => { const m = sched.meetings.get(j.meetingRef); return { ...adminJob(j), title: m?.title ?? null, source: m ? sourceOf(m) : null }; };
  /** A recording as the admin page shows it: with its municipality. */
  const recView = <R extends { slug: string }>(r: R) => { const j = sched.jobBySlug(r.slug), m = j ? sched.meetings.get(j.meetingRef) : undefined; return { ...r, source: m ? sourceOf(m) : null }; };
  /** A meeting as the admin sees it: the link only as platform + number. */
  const adminMeeting = (m: Meeting) => {
    const job = sched.activeJobFor(m.id) ?? sched.jobsOf(m.id).at(-1);
    const dup = m.duplicateOf ? sched.meetings.get(m.duplicateOf) : undefined;
    return { id: m.id, title: m.title, body: m.body ?? null, start: m.start, slug: m.slug, status: m.status, review: m.review ?? null,
      removedAt: m.removedAt ?? null, visibility: m.visibility, link: shownLink(m.link), joinLink: joinLinkOf(m.link) ?? teamsLinkOf(m), joinSource: joinSourceOf(m), streamUrl: m.streamUrl ?? null,
      agendaUrl: m.agendaUrl ?? null, pageUrl: m.pageUrl ?? null,
      feedId: m.feedId ?? null, feedName: m.feedId ? feeds.get(m.feedId)?.name ?? "(deleted feed)" : null,
      duplicateOf: dup ? { id: dup.id, title: dup.title, slug: dup.slug, start: dup.start } : null,
      capture: job ? { id: job.id, slug: job.slug, status: job.status } : null };
  };
  const feedSnap = (f: Feed) => ({ name: f.name, parser: f.parser, config: f.config, slugPrefix: f.slugPrefix, color: f.color, policy: f.policy,
    intervalMin: f.intervalMin, enabled: f.enabled });
  const keeper = new SessionKeeper({ ...o.session, auth: o.auth, out: o.out, leadMs: o.leadMs }, () => sched.list());
  keeper.start();
  const teamsKeeper = new SessionKeeper({ ...o.session, auth: teamsAuth, out: o.out, leadMs: o.leadMs, kind: teamsLogin }, () => sched.list());
  teamsKeeper.start();
  const keepers: Record<string, SessionKeeper> = { zoom: keeper, teams: teamsKeeper };
  const loginCodes = new LoginCodes();
  const codeByIp = new FailureLimiter(10, 60_000);   // wrong sign-in codes a minute per client
  const backups = o.backup
    ? new NightlyBackup({ ...o.backup, auth: o.auth, notifyUrl: o.session.notifyUrl }, db, (t) => notify(o.session.notifyUrl, t))
    : null;
  if (backups) {
    backups.start();
    log.info(`nightly backups to ${o.backup!.dir} after ${o.backup!.atHour}:00, kept ${o.backup!.keepDays} days`);
  } else {
    log.warn("no BACKUP_DIR: nightly backups are off");
  }

  const inter = readFileSync(new URL(import.meta.resolve("#inter")));
  const pages = Object.fromEntries(Object.entries({ public: PUBLIC_PAGE, admin: ADMIN_PAGE, login: LOGIN_PAGE, feeds: FEEDS_PAGE, flags: FLAGS_PAGE, training: TRAINING_PAGE, words: WORDS_PAGE, meeting: MEETING_PAGE, embed: EMBED_PAGE, embedlist: EMBED_LIST_PAGE, search: SEARCH_PAGE, developers: DEVELOPERS_PAGE, stop: STOP_PAGE }).map(([k, html]) => {
    const body = html.replace("__TZ__", JSON.stringify(o.tz)).replace("__CONTACT__", () => JSON.stringify(o.contactUrl ?? "").replace(/</g, "\\u003c"));
    // The account page previews the embeds it builds, in a frame of our own /embed pages.
    return [k, { body, csp: pageCsp(body, "'none'", k === "login" ? "'self'" : "") }];
  })) as Record<"public" | "admin" | "login" | "feeds" | "flags" | "training" | "words" | "meeting" | "embed" | "embedlist" | "search" | "developers" | "stop", { body: string; csp: string }>;
  const sendPage = (res: http.ServerResponse, p: { body: string; csp: string }) =>
    send(res, 200, p.body, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": p.csp });

  // Snapshots: the recordings list and the public model are built from every meeting, job and recording folder, so they are
  // built once and kept until something changes: a meeting or a capture (their version counters), any write request (`epoch`),
  // or SNAP_MS passing (files change under us: the capture, the transcriber, and time itself moves a meeting's stage).
  const SNAP_MS = o.snapshotMs ?? 5000;
  let epoch = 0;
  const snapKey = () => `${sched.version}.${sched.meetings.version}.${epoch}`;
  // How long a snapshot is kept before the disk is looked at again: SNAP_MS, or 20 times what the last rebuild took if that is longer, so a slow
  // volume (CephFS answering a stat in a millisecond instead of a microsecond) costs at most about 5% of the time however many folders there are.
  const snapshot = <T>(build: () => T): (() => T) => {
    let kept: { key: string; at: number; v: T; ttl: number } | null = null;
    return () => {
      const key = snapKey(), now = Date.now();
      if (kept && kept.key === key && now - kept.at < kept.ttl) return kept.v;
      const v = build();
      const took = Date.now() - now;
      kept = { key, at: now, v, ttl: SNAP_MS === 0 ? 0 : Math.max(SNAP_MS, took * 20) };
      return v;
    };
  };
  const recordings = snapshot(() => listRecordings(o.out, sched, o.tz));
  const publicRecs = snapshot(() => {
    const list = recordings().filter((r) => r.public).map(toPublic);
    return { list, bySlug: new Map(list.map((r) => [r.slug, r])) };
  });
  const publicRecordings = () => publicRecs().list;
  let listedFor: ReturnType<typeof publicSite> | null = null;   // the public model the search index's listing was last brought in step with
  /** Search the listed transcripts: who may be found is kept on the index rows (migration 19), refreshed whenever the public model was rebuilt, so a hide shows at the next search. */
  const listedSearch = (q: string, f: Parameters<Search["searchListed"]>[1]) => {
    const site = publicSite();
    if (listedFor !== site) {
      search.setListing(site.entries.filter((e) => e.rec?.public && e.rec.files.transcript).map((e) => ({ recSlug: e.rec!.slug, meetingId: e.m.id, body: e.m.body ?? null, source: e.p.source, start: e.m.start })));
      listedFor = site;
    }
    return search.searchListed(q, f);
  };
  let sitemapKept: { site: ReturnType<typeof publicSite>; base: string; xml: string } | null = null;

  let closed = false;   // set by close(); the alert pass checks it
  /** Email people whose alerts match meetings that got transcripts (alerts.ts). Needs mail; harmless without. */
  let alertsBusy = false;
  const processAlerts = async (): Promise<number> => {
    if (!mailer || closed || alertsBusy) return 0;
    alertsBusy = true;
    try {
      const meetings = publicSite().entries.filter((e) => e.rec?.public && e.rec.files.transcript)
        .map((e) => ({ id: e.m.id, slug: e.m.slug, title: e.m.title, body: e.m.body ?? null, start: e.m.start }));
      return await alerts.process({
        meetings, search, site, tz: o.tz,
        recipient: (id) => { const u = accounts.get(id); return u && !u.disabledAt && u.emailVerifiedAt && !u.mustChangePassword ? { id: u.id, email: u.email, name: u.name } : null; },
        send: (to, subject, text) => mailer.send({ to: to.email, subject, text: text + `\n\n-- \nminutes${site ? " · " + site : ""}\nAn automatic message; replies aren't read.\n` }),
      });
    } catch (e) { log.warn("processing alerts failed", e); return 0; }
    finally { alertsBusy = false; }
  };
  /** Tell the operator (CAPTURE_NOTIFY_URL) about captures and transcripts (ops.ts). */
  const ops = new Ops(db, {
    notify: (text, opts) => notify(o.session.notifyUrl, text, opts), site,
    titleOf: (j) => { const m = sched.meetings.get(j.meetingRef); return m && m.title !== j.slug ? m.title : j.slug; },
    platformOf: (j) => platformFor(j.link)?.label ?? "The platform",
  });
  /** Leave the agenda's names for the transcriber (agendavocab.ts): when a capture starts (the live draft uses them) and again when it ends (an agenda may have been published late). */
  const agendaVocab = (j: Job) => {
    const m = sched.meetings.get(j.meetingRef);
    if (!m?.agendaUrl) return;
    prepareVocab({ dir: path.join(o.out, j.slug), agendaUrl: m.agendaUrl }).catch((e) => log.warn(`agenda vocabulary for ${j.slug} failed`, e));
  };
  // The counter is created with the other metrics, after this. Deliveries that happen first are still counted.
  let noteDelivery: (event: string, result: DeliveryResult) => void = () => {};
  const webhooks = new Webhooks(db, { onDelivery: (event, result) => noteDelivery(event, result) });
  const flags = new Flags(db);
  const suggestions = new Suggestions(db);
  /** The original segments of a transcript for a report (start, words, label), read again only when the file changed. */
  const flagSegs = new Map<string, { stamp: string; segs: { start: number; text: string; label: string }[] }>();
  const segmentsOf = (slug: string, file: string): { start: number; text: string; label: string }[] | null => {
    const full = path.join(o.out, slug, file);
    try {
      const st = statSync(full), stamp = `${st.size}:${Math.round(st.mtimeMs)}`;
      const have = flagSegs.get(full);
      if (have?.stamp === stamp) return have.segs;
      const raw = (JSON.parse(readFileSync(full, "utf8")) as { segments?: { start?: number; text?: string; label?: string; zoom_speaker?: string }[] }).segments ?? [];
      const segs = raw.map((x) => ({ start: Number(x.start), text: String(x.text ?? ""), label: String(x.label || x.zoom_speaker || "") }));
      if (flagSegs.size >= 4) flagSegs.delete(flagSegs.keys().next().value as string);
      flagSegs.set(full, { stamp, segs });
      return segs;
    } catch { return null; }
  };
  // Taught voices: a clip is cut and turned into an embedding by the transcriber (it has pyannote); the answer is read back here.
  const corrections = new Corrections(db);
  /** The word corrections of the municipality a recording belongs to (the same scope its voices use). */
  const fixFor = (slug: string) => corrections.fixFor(voiceScopes(slug).derived);
  const voices = new Voices(db, { out: o.out, hasVideo: (slug) => !!recordings().find((r) => r.slug === slug)?.video });
  // Older transcripts carried their voice embeddings in the public transcript file: move them out (once; a marker file says so).
  setImmediate(() => { try { moveEmbeddings(o.out); } catch (e) { log.warn("moving voice embeddings failed", e); } });
  /**
   * The municipalities a recording may be taught under, for voices: the feed's slug prefix of its meeting (a hand-scheduled
   * recording has none, and its folder may not start with the municipality's name), else the prefix its folder starts with,
   * else its first word; and every feed's prefix, so an admin can pick. `derived` is the best guess.
   */
  const voiceScopes = (slug: string): { derived: string | null; all: string[] } => {
    const prefixes = feeds.list().map((f) => f.slugPrefix).filter((p) => p && /^[a-z0-9][a-z0-9-]{0,39}$/.test(p));
    const job = sched.jobBySlug(slug);
    const m = job ? sched.meetings.get(job.meetingRef) : undefined;
    const fromFeed = m?.feedId ? feeds.get(m.feedId)?.slugPrefix : undefined;
    const byName = prefixes.filter((p) => slug.startsWith(`${p}-`)).sort((a, b) => b.length - a.length)[0];
    const first = slug.split("-")[0].toLowerCase();
    const derived = (fromFeed && prefixes.includes(fromFeed) ? fromFeed : undefined) ?? byName ?? (/^[a-z0-9][a-z0-9-]{0,39}$/.test(first) ? first : null);
    return { derived, all: [...new Set([...(derived ? [derived] : []), ...prefixes])] };
  };
  /** The scope to use for a recording: the one asked for if it is allowed, else the derived one. */
  const voiceScope = (slug: string, wanted?: unknown): string | null => {
    const { derived, all } = voiceScopes(slug);
    return typeof wanted === "string" && all.includes(wanted) ? wanted : derived;
  };
  /** Every name an admin gives a line trains that person (voices.syncLineSamples), made if nobody has the name yet; /admin/training lists what was learned. */
  const trainLines = (slug: string, dir: string, transcript: unknown, names: string[]): { name: string; person: string | null; added: number; removed: number; created: boolean }[] => {
    const scope = voiceScope(slug, null);
    if (!scope) return [];
    const own = readLines(dir);
    return names.map((n) => {
      try { return { name: n, ...voices.syncLineSamples(scope, n, slug, lineTurns(transcript, own, n, 10)) }; }
      catch (e) { log.warn(`couldn't update the voice samples of ${n}`, e); return { name: n, person: null, added: 0, removed: 0, created: false }; }
    });
  };
  /** What a webhook may say about a meeting: the public page, never the join link. */
  const hookMeeting = (id: string) => {
    const m = sched.meetings.get(id);
    if (!m) return null;
    const slug = encodeURIComponent(m.slug);
    return {
      id: m.id, slug: m.slug, title: m.title, body: m.body ?? null, start: m.start, status: m.status,
      url: site ? `${site}/m/${slug}` : null,
      // The iframe src, transcript panel on. A root path when PUBLIC_URL is unset.
      embedUrl: `${site}/embed/${slug}?transcript=1`,
    };
  };
  const hookCapture = (j: Job) => ({
    id: j.id, slug: j.slug, status: j.status, outcome: j.outcome ?? null, start: j.start,
    launchedAt: j.launchedAt ?? null, endedAt: j.endedAt ?? null,
    error: j.error ? j.error.replace(/([?&]pwd=)[^&\s]*/gi, "$1[redacted]").slice(0, 300) : null,
  });
  const speakersOf = (slug: string): number | null => {
    try {
      const st = JSON.parse(readFileSync(path.join(o.out, slug, "transcript.status.json"), "utf8")) as { speakers?: unknown };
      return typeof st.speakers === "number" ? st.speakers : null;
    } catch { return null; }
  };
  /** Transcripts and smaller copies. The first pass only records what is already on disk. */
  const observeRecordings = (recs: Recording[]): void => {
    const holdT = !webhooks.seen("seeded:transcripts");
    const holdE = !webhooks.seen("seeded:encoding");
    for (const r of recs) {
      const job = sched.jobBySlug(r.slug);
      const meeting = job ? hookMeeting(job.meetingRef) : null;
      const t = r.transcript;
      if (t?.status === "done" && t.finished) {
        webhooks.emit("transcription.ended", `transcription.ended:${r.slug}:${t.finished}`, { meeting, recording: { slug: r.slug, finished: t.finished } }, holdT);
        const dKey = `diarization.ended:${r.slug}:${t.finished}`;
        if (!webhooks.seen(dKey)) {
          const speakers = speakersOf(r.slug);
          if (typeof speakers === "number") webhooks.emit("diarization.ended", dKey, { meeting, recording: { slug: r.slug, speakers } }, holdT);
          else webhooks.mark(dKey);
        }
      }
      if (!r.active && !r.audioOnly && r.renditions.length) {
        const heights = r.renditions.map((x) => x.height).sort((a, b) => a - b);
        webhooks.emit("encoding.ended", `encoding.ended:${r.slug}:${heights.join(",")}`, { meeting, recording: { slug: r.slug, heights } }, holdE);
      }
    }
    if (holdT) webhooks.mark("seeded:transcripts");
    if (holdE) webhooks.mark("seeded:encoding");
  };
  // The recording's own events, as they enter a meeting's history (background.ts): stitching, smaller copies starting, transcription starting.
  // Events from before this ran (the archive, noticed for the first time) or more than 3 hours old are noted, not sent.
  const HOOK_OF: Partial<Record<string, WebhookEvent>> = { stitch_started: "stitch.started", stitch_ended: "stitch.ended", encoding_started: "encoding.started", transcript_started: "transcription.started" };
  sync.onObserved = ({ meeting, kind, at, after }) => {
    const event = HOOK_OF[kind];
    if (!event) return;
    const slug = typeof after?.recording === "string" ? after.recording : "";
    const { recording: _r, detail: _d, ...rest } = after ?? {};
    webhooks.emit(event, `${event}:${slug}:${at.toISOString()}`, { meeting: hookMeeting(meeting.id), recording: { slug, at: at.toISOString(), ...rest } }, Date.now() - at.getTime() > 3 * 3_600_000);
  };
  sched.onScheduled = (j) => webhooks.emit("meeting.scheduled", `meeting.scheduled:${j.id}`, { meeting: hookMeeting(j.meetingRef), capture: hookCapture(j) });
  sched.onEvent = (e) => {
    ops.job(e);
    if (e.kind === "started" || e.kind === "finished") agendaVocab(e.job);
    if (e.kind === "started") webhooks.emit("recording.started", `recording.started:${e.job.id}`, { meeting: hookMeeting(e.job.meetingRef), capture: hookCapture(e.job) });
    if (e.kind === "finished") webhooks.emit("recording.ended", `recording.ended:${e.job.id}`, { meeting: hookMeeting(e.job.meetingRef), capture: hookCapture(e.job) });
  };
  const emailOperator = !!mailer && !!o.operatorEmail;
  if (emailOperator) {
    setOperatorSink((text, opts) => mailer!.send({ to: o.operatorEmail!, subject: `minutes: ${text.split("\n")[0]}`.slice(0, 150),
      text: `${text}\n\n-- \nminutes${site ? " · " + site : ""}${opts.priority === "high" || opts.priority === "urgent" ? "\nThis one needs a look." : ""}\n` }));
    log.info(`operator messages are also emailed to ${o.operatorEmail}`);
  }
  /** Voices that match a taught person closely get their name automatically (autoname.ts), marked for review. Looks again only when the
   *  recording's voices or the roster of its municipality changed. */
  const autoSeen = new Map<string, string>();
  const autoNames = (): void => {
    for (const r of recordings()) {
      if (!r.files.transcript) continue;
      const dir = path.join(o.out, r.slug), scope = voiceScope(r.slug, null), ef = path.join(dir, `${r.slug}.embeddings.json`);
      if (!scope || !existsSync(ef)) continue;
      let stamp: string;
      try { stamp = `${voices.stamp(scope)}|${statSync(ef).mtimeMs}|${statSync(path.join(dir, `${r.slug}.transcript.json`)).mtimeMs}`; } catch { continue; }
      if (autoSeen.get(r.slug) === stamp) continue;
      autoSeen.set(r.slug, stamp);
      try {
        const sug = voices.suggest(scope, dir, r.slug);
        const done = autoName(dir, sug.byLabel);
        if (done.added.length || done.changed.length || done.removed.length) log.info(`${r.slug}: automatic names: ${done.added.length} added, ${done.changed.length} changed, ${done.removed.length} removed`);
      } catch (e) { log.warn(`automatic names for ${r.slug} failed`, e); }
    }
  };
  // The periodic passes (search index, transcript history, posters, copies, parts, failed attempts, sound): src/background.ts.
  const bg = startBackground({ out: o.out, thumbnails: o.thumbnails, renditions: o.renditions, keepPartsDays: o.keepPartsDays, keepFailedDays: o.keepFailedDays,
    keepAudioDays: o.keepAudioDays, notifyOperator: !!o.session.notifyUrl || emailOperator },
  { sched, sync, search, ops, audit, recordings, fixFor, invalidate: () => { epoch++; }, indexed: () => void processAlerts(),
    observe: observeRecordings, deliver: () => webhooks.pump(), voices: () => { if (voices.pending()) voices.ingest(); }, autoNames });
  const { syncSearch, syncThumbs, checkTranscripts: opsTranscripts } = bg;

  /** The feed a meeting came from, by its name: what the public pages call its municipality. */
  const sourceOf = (m: Meeting): string | null => (m.feedId ? feeds.get(m.feedId)?.name ?? null : null);
  /** Every meeting the public may see, with what became of it (see site.ts). Read-only: shared by every request until it is rebuilt. */
  const publicSite = snapshot(() => {
    const now = Date.now();
    const recs = new Map<string, Recording>(recordings().map((r) => [r.slug, r]));
    const copies = docs.copiesAll();
    const feedBy = new Map(feeds.list().map((f) => [f.id, f]));
    const entries: { m: Meeting; p: PublicMeeting; rec: Recording | undefined; jobs: readonly Job[] }[] = [];
    const bySlug = new Map<string, (typeof entries)[number]>(), byJobSlug = new Map<string, (typeof entries)[number]>();
    for (const m of sched.meetings.list()) {
      if (!visible(m)) continue;
      const jobs = sched.jobsOf(m.id), rec = recordingOf(jobs, recs);
      // Gone from its feed before it happened: nothing to show (a recording keeps it).
      if (m.removedAt && !rec?.video && Date.parse(m.start) > now - OVER_AFTER_MS) continue;
      const f = m.feedId ? feedBy.get(m.feedId) : undefined;
      const p = toPublicMeeting(m, jobs, rec, now, copies.get(m.id), f?.name ?? null, f?.color ?? null);   // the only place the secret link is read: for the join and embed it yields
      // What the snapshot keeps of the meeting has no link (or the feed's own id): nothing later in a request can leak it by being handed `e.m`.
      const e = { m: { ...m, link: "", externalId: undefined, lastSeenAt: undefined } as Meeting, p, rec, jobs };
      entries.push(e);
      bySlug.set(m.slug, e);
      for (const j of jobs) if (!byJobSlug.has(j.slug)) byJobSlug.set(j.slug, e);
    }
    // A shared link may carry a capture's folder name (slug-2, or an old recording link).
    const find = (slug: string) => bySlug.get(slug) ?? byJobSlug.get(slug);
    const byId = new Map(entries.map((e) => [e.m.id, e]));
    return { entries, find, byId, now };
  });

  // --- metrics (metrics.ts): traffic per route, feed runs, and gauges read at scrape time ---
  const reg = new Registry();
  const mReq = reg.counter("minutes_http_requests_total", "HTTP requests by route (ids and slugs replaced), audience, method and status class.");
  const mDur = reg.histogram("minutes_http_request_duration_seconds", "HTTP request time by route, until the response closed.", [0.005, 0.025, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]);
  const mBytes = reg.counter("minutes_http_response_bytes_total", "Response body bytes written, by route.");
  const mViews = reg.counter("minutes_meeting_page_views_total", "Meeting page loads (GET /m/:slug, 200), by meeting; meetings past the first 300 count as other.");
  const viewed = new Set<string>();
  const mFeedRuns = reg.counter("minutes_feed_runs_total", "Feed runs finished, by feed, trigger and status.");
  const mFeedDur = reg.histogram("minutes_feed_run_duration_seconds", "How long a feed run took.", [0.5, 1, 2, 5, 10, 20, 30, 60]);
  const mFeedChanges = reg.counter("minutes_feed_changes_total", "Meeting changes found by feed runs.");
  const mHooks = reg.counter("minutes_webhook_deliveries_total", "Webhook deliveries by event and result (ok, retry or dropped).");
  noteDelivery = (event, result) => mHooks.inc({ event, result });
  const gHooks = reg.gauge("minutes_webhooks", "Webhooks, by whether they are enabled.");
  const gMeetings = reg.gauge("minutes_meetings", "Public meetings by municipality and stage.");
  const gMeetingsAll = reg.gauge("minutes_meetings_known", "Meetings in the database, by visibility: public, hidden or duplicate, and waiting for review.");
  const gTranscribed = reg.gauge("minutes_meetings_with_transcript", "Public meetings that have a transcript, by municipality.");
  const gRecs = reg.gauge("minutes_recordings", "Recordings on disk by transcript state.");
  const gRecBytes = reg.gauge("minutes_recordings_video_bytes", "Size of the stitched videos on disk.");
  const gRecSecs = reg.gauge("minutes_recordings_seconds", "Total length of the recorded video.");
  const gCaptures = reg.gauge("minutes_captures", "Capture attempts by status.");
  const gFeed = reg.gauge("minutes_feed_info", "1 for each feed, with its interval in minutes and whether it is enabled.");
  const gFeedLast = reg.gauge("minutes_feed_last_run_timestamp_seconds", "When a feed last finished a run.");
  const gFeedOk = reg.gauge("minutes_feed_last_success_timestamp_seconds", "When a feed last ran without an error.");
  const gFeedNext = reg.gauge("minutes_feed_next_run_timestamp_seconds", "When a feed is due next.");
  const gFeedFail = reg.gauge("minutes_feed_consecutive_failures", "Failed runs in a row.");
  const gDb = reg.gauge("minutes_database_bytes", "Size of minutes.db and its write-ahead log.");
  const gProc = reg.gauge("minutes_process", "Node process: resident memory, heap and event-loop delay (seconds, 99th percentile).");
  const gStart = reg.gauge("minutes_process_start_time_seconds", "When the process started.");
  const gBuild = reg.gauge("minutes_build_info", "1, labelled with the Node version.");
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  gStart.set({}, Math.floor(Date.now() / 1000 - process.uptime()));
  gBuild.set({ node: process.version }, 1);
  feeds.onFinish = (e) => {
    const f = feeds.get(e.feedId);
    if (!f) return;
    mFeedRuns.inc({ feed: f.name, trigger: e.trigger, status: e.status });
    mFeedDur.observe({ feed: f.name }, Math.max(0, Date.parse(e.finishedAt) - Date.parse(e.startedAt)) / 1000);
    if (e.changes) mFeedChanges.inc({ feed: f.name }, e.changes);
  };
  reg.onScrape(() => {
    const site = publicSite(), recs = recordings(), jobs = sched.list();
    gMeetings.reset(); gTranscribed.reset(); gMeetingsAll.reset(); gRecs.reset(); gCaptures.reset();
    for (const e of site.entries) {
      const l = { municipality: e.p.source ?? "(by hand)" };
      gMeetings.set({ ...l, stage: e.p.stage }, (gMeetings.get({ ...l, stage: e.p.stage }) ?? 0) + 1);
      if (e.p.hasTranscript) gTranscribed.set(l, (gTranscribed.get(l) ?? 0) + 1);
    }
    const all = sched.meetings.list();
    gMeetingsAll.set({ state: "public" }, site.entries.length);
    gMeetingsAll.set({ state: "waiting_for_review" }, all.filter((m) => m.review === "pending").length);
    gMeetingsAll.set({ state: "hidden_or_duplicate" }, all.filter((m) => m.visibility !== "public" || m.duplicateOf).length);
    let bytes = 0, secs = 0;
    for (const r of recs) {
      const st = r.transcript?.status ?? (r.video ? "none" : "no_video");
      gRecs.set({ transcript: st }, (gRecs.get({ transcript: st }) ?? 0) + 1);
      bytes += r.audioOnly ? 0 : r.videoBytes ?? 0; secs += r.duration ?? 0;
    }
    gRecBytes.set({}, bytes); gRecSecs.set({}, secs);
    for (const j of jobs) gCaptures.set({ status: j.status }, (gCaptures.get({ status: j.status }) ?? 0) + 1);
    for (const g of [gFeed, gFeedLast, gFeedOk, gFeedNext, gFeedFail]) g.reset();
    for (const f of feeds.list()) {
      const l = { feed: f.name };
      gFeed.set({ ...l, interval_minutes: String(f.intervalMin), enabled: String(f.enabled) }, 1);
      if (f.lastRunAt) gFeedLast.set(l, Date.parse(f.lastRunAt) / 1000);
      if (f.lastOkAt) gFeedOk.set(l, Date.parse(f.lastOkAt) / 1000);
      if (f.nextRunAt && f.enabled) gFeedNext.set(l, Date.parse(f.nextRunAt) / 1000);
      gFeedFail.set(l, f.failures);
    }
    const hooksN = webhooks.counts();
    gHooks.set({ enabled: "true" }, hooksN.enabled);
    gHooks.set({ enabled: "false" }, hooksN.disabled);
    let db = 0;
    for (const f of ["minutes.db", "minutes.db-wal"]) { try { db += statSync(path.join(o.out, f)).size; } catch { /* no wal yet */ } }
    gDb.set({}, db);
    const mem = process.memoryUsage();
    gProc.set({ what: "resident_bytes" }, mem.rss); gProc.set({ what: "heap_used_bytes" }, mem.heapUsed);
    gProc.set({ what: "event_loop_delay_p99_seconds" }, (loop.percentile(99) || 0) / 1e9);
    loop.reset();
  });
  const metricsServer = (): http.Server => http.createServer((req, res) => {
    if (req.method === "GET" && (req.url ?? "").split("?")[0] === "/metrics") {
      res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8", "Cache-Control": "no-store" });
      return void res.end(reg.render());
    }
    res.writeHead(404).end("not found");
  });

  const server = http.createServer({ maxHeaderSize: 16 * 1024, requestTimeout: 30_000, headersTimeout: 15_000 }, async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const t0 = process.hrtime.bigint(), written = countBytes(res), rpath = (req.url ?? "/").split("?")[0], rmethod = req.method ?? "GET";
    res.on("close", () => {
      try {
        const { route, audience, slug } = routeOf(rpath.length > 300 ? "/x/x/x/x" : rpath);
        const method = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(rmethod) ? rmethod : "other";
        mReq.inc({ route, audience, method, status: `${Math.floor(res.statusCode / 100)}xx` });
        mDur.observe({ route }, Number(process.hrtime.bigint() - t0) / 1e9);
        mBytes.inc({ route }, written());
        if (o.logUserAgent) {
          const ua = req.headers["user-agent"];
          process.stderr.write(accessLine({ method, path: rpath, route, audience, status: res.statusCode, ms: Number(process.hrtime.bigint() - t0) / 1e6,
            ip: proxies.clientIp(req), ua: typeof ua === "string" ? ua : undefined }));
        }
        if (slug && method === "GET" && res.statusCode === 200) {
          let id = slug.slice(0, 100);
          try { id = decodeURIComponent(id); } catch { /* keep it raw */ }
          if (!viewed.has(id)) { if (viewed.size < 300) viewed.add(id); else id = "other"; }
          mViews.inc({ meeting: id });
        }
      } catch { /* never let counting break a response */ }
    });
    try {
      if ((req.url ?? "").length > MAX_URL) return send(res, 414, "URL too long");
      if (proxies.https(req)) res.setHeader("Strict-Transport-Security", "max-age=15552000");
      const url = new URL(req.url ?? "/", "http://x");
      let parts: string[];
      try { parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent); } catch { return send(res, 400, "bad URL"); }
      const method = req.method ?? "GET";
      const read = method === "GET" || method === "HEAD";
      if (!read) { epoch++; res.once("close", () => { epoch++; }); }   // what a write changed shows at once, and once it is done
      const ip = proxies.clientIp(req);

      // Who's asking. A user who must change their password can do nothing
      // else until they have.
      const token = cookies(req)[cookieName];
      const sess = accounts.session(token);
      const user: User | null = sess?.user ?? null;
      const caps = capsFor(user);
      const actor: Actor = { id: user?.id ?? null, label: user?.email ?? "anonymous", ip };
      if (sess?.renewed) res.setHeader("Set-Cookie", `${cookieName}=${token}; ${cookieAttrs}; Max-Age=${SESSION_MAX_AGE_S}`);
      const signIn = (u: User) => {
        accounts.endSession(token);
        const t = accounts.createSession(u.id, { ip, userAgent: req.headers["user-agent"] });
        return { "Set-Cookie": `${cookieName}=${t}; ${cookieAttrs}; Max-Age=${SESSION_MAX_AGE_S}` };
      };
      /** False (and the response sent) if this request may not do `cap`. */
      const allow = (cap: Capability, page = false): boolean => {
        if (caps.includes(cap)) return true;
        if (page) {
          const to = user ? "/account?denied=1" : "/login?next=" + encodeURIComponent(url.pathname + url.search);
          res.writeHead(302, { Location: to, "Cache-Control": "no-store" }).end();
        } else {
          send(res, user ? 403 : 401, { error: user ? (user.mustChangePassword ? "change your password first" : "your account can't do that") : "sign in first" });
        }
        return false;
      };
      if (method === "OPTIONS" && corsPath(parts)) {
        res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Range, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id", "Access-Control-Max-Age": "86400" });
        return void res.end();
      }
      if (!read && !sameOrigin(req) && !(parts[0] === "mcp" && parts.length === 1)) return send(res, 403, "cross-origin request refused");
      const jsonBody = async (): Promise<Record<string, unknown> | null> => {
        if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) { send(res, 415, "send JSON"); return null; }
        try {
          const b = JSON.parse(await readBody(req));
          if (b && typeof b === "object" && !Array.isArray(b)) return b as Record<string, unknown>;
        } catch (e) {
          if (e instanceof BadRequest) throw e;
        }
        send(res, 400, { error: "body must be a JSON object" });
        return null;
      };
      /** A readable transcript file with the recording's speaker names put in (speakers.ts); false if there's nothing to apply. */
      const serveWithNames = (slug: string, file: string): boolean => {
        const text = namedFile(path.join(o.out, slug), slug, file, nameCache, fixFor(slug));
        if (text === null) return false;
        const buf = Buffer.from(text, "utf8");
        res.writeHead(200, { "Content-Type": MEDIA_TYPES[path.extname(file).toLowerCase()] ?? "text/plain", "Content-Length": String(buf.length), "Cache-Control": "no-cache" });
        if (req.method === "HEAD") res.end(); else res.end(buf);
        return true;
      };
      const media = (slug: string, file: string, allowed: (slug: string, file: string) => boolean, shared = false) => {
        if (!read || !SLUG_RE.test(slug) || !FILE_RE.test(file) || !allowed(slug, file)) return send(res, 404, "not found");
        if (serveWithNames(slug, file)) return;
        return serveFile(req, res, path.join(o.out, slug, file), [], shared ? sharedCache(file) : "no-cache");
      };

      // The site's own address: PUBLIC_URL, else what the request says (a plausible Host only).
      const base = () => {
        if (site) return site;
        const host = String(req.headers.host ?? "");
        return /^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:]+\](:\d{1,5})?$/i.test(host) ? `${proxies.https(req) ? "https" : "http"}://${host}` : "";
      };
      const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      // --- the API (/api/v1): public reads need nothing; downloads need a bearer token ---
      // /api/v1/meetings and /changes are the public endpoints below, reached as `rp`.
      const v1 = parts[0] === "api" && parts[1] === "v1";
      const rp = v1 ? ["api", ...parts.slice(2)] : parts;
      let tokenAuth: { t: ApiToken; user: User } | null = null;
      let usageFile: string | null = null;
      if (v1) {
        openCors(res);
        const seg = parts.slice(2);
        const route = "/" + seg.map((x, i) => (seg[0] === "meetings" && i === 1 ? ":id" : seg[0] === "meetings" && i === 3 ? ":name" : x)).join("/");
        const authz = req.headers.authorization;
        if (authz !== undefined) {
          const m = /^Bearer +(\S{1,200})$/i.exec(authz);
          const t = m ? tokens.authenticate(m[1]) : null;
          const u = t ? accounts.get(t.userId) : undefined;
          if (!t || !u || u.disabledAt || u.mustChangePassword) {
            return send(res, 401, { error: "invalid, expired or revoked token" }, { "WWW-Authenticate": 'Bearer error="invalid_token"' });
          }
          tokenAuth = { t, user: u };
          const sent = countBytes(res);
          res.on("close", () => {
            try { tokens.record({ tokenId: t.id, userId: u.id, route, file: usageFile, status: res.statusCode, bytes: sent(), ip }); }
            catch (e) { log.warn("recording API usage failed", e); }
          });
          const verdict = tokens.limiter(t, route);
          if (!verdict.allow) return send(res, 429, { error: "rate limit reached" }, { "Retry-After": String(Math.max(1, Math.ceil(verdict.retryAfterS))) });
        }
        if (!read) return send(res, 405, { error: "the API is read-only" }, { Allow: "GET, HEAD, OPTIONS" });
        if (seg[0] === "openapi.json" && seg.length === 1) return send(res, 200, openApi(base()), { "Cache-Control": "public, max-age=300" });
        if (seg[0] === "me" && seg.length === 1) {
          if (!tokenAuth) return send(res, 401, { error: "send Authorization: Bearer <token>" }, { "WWW-Authenticate": "Bearer" });
          const t = tokenAuth.t;
          return send(res, 200, { prefix: t.prefix, label: t.label, scopes: t.scopes, createdAt: t.createdAt, expiresAt: t.expiresAt, lastUsedAt: t.lastUsedAt,
            canDownload: t.scopes.includes("download") && capsFor(tokenAuth.user).includes("api.download") });
        }
        if (seg[0] === "meetings" && seg[2] === "files" && (seg.length === 3 || seg.length === 4)) {
          const e = publicSite().find(seg[1]);
          const rec = e?.rec?.public ? toPublic(e.rec) : null;
          if (!e || !e.rec || !rec) return send(res, 404, { error: "no recording for that meeting" });
          const listed = ([["video", rec.video], ["subtitles", rec.files.vtt], ["subtitles-srt", rec.files.srt], ["transcript-text", rec.files.txt],
            ["transcript-json", rec.files.transcript], ["zoom-captions", rec.files.zoomCaptions], ["thumbnail", rec.files.thumb],
            ...rec.renditions.map((x) => ["video-smaller", x.file] as [string, string])] as [string, string | null | undefined][])
            .filter((x): x is [string, string] => !!x[1]);
          if (seg.length === 3) {
            return send(res, 200, listed.map(([kind, name]) => ({ name, kind, ...(kind === "video-smaller" ? { height: rec.renditions.find((x) => x.file === name)?.height } : {}), bytes: statSync(path.join(o.out, e.rec!.slug, name)).size,
              url: `/api/v1/meetings/${encodeURIComponent(e.m.slug)}/files/${encodeURIComponent(name)}` })));
          }
          // A download: needs a token with the download scope whose owner may still download.
          if (!tokenAuth) return send(res, 401, { error: "downloads need an API token: send Authorization: Bearer <token>" }, { "WWW-Authenticate": "Bearer" });
          if (!tokenAuth.t.scopes.includes("download")) return send(res, 403, { error: "this token doesn't have the download scope" });
          if (!capsFor(tokenAuth.user).includes("api.download")) return send(res, 403, { error: "confirm your email address before downloading" });
          const name = seg[3];
          if (!FILE_RE.test(name) || !listed.some((x) => x[1] === name)) return send(res, 404, { error: "no such file" });
          usageFile = `${e.m.slug}/${name}`;
          res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
          if (serveWithNames(e.rec.slug, name)) return;
          return serveFile(req, res, path.join(o.out, e.rec.slug, name), throttle.buckets(tokenAuth.t.id, tokenAuth.t.limits?.downloadBps));
        }
        if (!((seg[0] === "meetings" && seg.length >= 1 && seg.length <= 3) || (seg[0] === "changes" && seg.length === 1) || (seg[0] === "search" && seg.length === 1))) return send(res, 404, { error: "no such endpoint" });
      }

      // --- for search engines ---
      if (read && url.pathname === "/robots.txt") {
        const b = base();
        return send(res, 200, ["User-agent: *", "Disallow: /admin", "Disallow: /api/", "Allow: /api/docs", "Disallow: /login", "Disallow: /account", "Disallow: /embed/", "Disallow: /oembed", "Disallow: /mcp",
          ...(b ? [`Sitemap: ${b}/sitemap.xml`] : [])].join("\n") + "\n", { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" });
      }
      if (read && url.pathname === "/sitemap.xml") {
        const b = base();
        if (!b) return send(res, 404, "not found");
        // Built once per snapshot (and per address it is asked at), not per request: crawlers read all of it.
        const site = publicSite();
        if (sitemapKept?.site !== site || sitemapKept.base !== b) {
          const urls = [{ loc: `${b}/` }, { loc: `${b}/search` }, { loc: `${b}/developers` }, { loc: `${b}/api/docs` },
            ...site.entries.slice(0, 40_000).map((e) => ({ loc: `${b}/m/${encodeURIComponent(e.m.slug)}`, lastmod: e.m.updatedAt }))];
          sitemapKept = { site, base: b, xml: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
            urls.map((u) => `<url><loc>${esc(u.loc)}</loc>${"lastmod" in u && u.lastmod ? `<lastmod>${esc(u.lastmod)}</lastmod>` : ""}</url>`).join("\n") + "\n</urlset>\n" };
        }
        const xml = sitemapKept.xml;
        return send(res, 200, xml, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" });
      }

      // --- pages ---
      if (read && url.pathname === "/assets/inter-latin.woff2") {
        return send(res, 200, inter, { "Content-Type": "font/woff2", "Cache-Control": "public, max-age=604800" });
      }
      if (read && url.pathname === "/api/docs") {
        const page = API_DOCS_PAGE.replace(/https:\/\/YOUR-SITE/g, () => esc(base() || "https://YOUR-SITE"));
        return send(res, 200, page, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": pageCsp(page), "Cache-Control": "no-cache" });
      }
      if (read && url.pathname === "/") return sendPage(res, pages.public);
      if (read && url.pathname === "/search") return sendPage(res, pages.search);
      if (read && url.pathname === "/developers") return sendPage(res, pages.developers);
      if (read && (url.pathname === "/login" || url.pathname === "/account")) return sendPage(res, pages.login);
      if (read && url.pathname === "/admin/flags") {
        return allow("admin.view", true) ? sendPage(res, pages.flags) : undefined;
      }
      if (read && url.pathname === "/admin/words") {
        return allow("admin.view", true) ? sendPage(res, pages.words) : undefined;
      }
      if (read && url.pathname === "/admin/training") {
        return allow("admin.view", true) ? sendPage(res, pages.training) : undefined;
      }
      if (read && url.pathname === "/admin/feeds") {
        return allow("admin.view", true) ? sendPage(res, pages.feeds) : undefined;
      }
      if (read && (url.pathname === "/admin" || url.pathname === "/admin/")) {
        return allow("admin.view", true) ? sendPage(res, pages.admin) : undefined;
      }

      // --- public ---
      if (parts[0] === "media" && parts.length === 3) {
        if (!allow("watch")) return;
        openCors(res);
        const r = publicRecs().bySlug.get(parts[1]);
        return media(parts[1], parts[2], (_, f) => !!r && publicFiles(r).has(f), true);
      }
      if (parts[0] === "doc" && parts.length === 3 && read) {
        if (!allow("watch")) return;
        const d = /^\d{1,9}$/.test(parts[1]) ? docs.get(Number(parts[1])) : undefined;
        const dm = d && sched.meetings.get(d.meetingId);
        const f = d && docs.filePath(d);
        if (!d || d.status !== "stored" || !dm || !visible(dm) || !f || !existsSync(f) || parts[2] !== d.name) return send(res, 404, "not found");
        const inline = /^(application\/pdf|image\/)/.test(d.contentType ?? "");
        res.writeHead(200, { "Content-Type": d.contentType ?? "application/octet-stream", "Content-Length": String(statSync(f).size), "Cache-Control": "no-cache",
          "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(d.name ?? "document")}`,
          "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:" });
        return req.method === "HEAD" ? void res.end() : void createReadStream(f).pipe(res);
      }
      if (parts[0] === "api" && parts[1] === "recordings" && parts.length === 2 && read) {
        if (!allow("watch")) return;
        // ?limit=N (with ?offset=) pages it and gives the total in X-Total-Count; without it, every public recording as before.
        const lim = url.searchParams.get("limit"), all = publicRecordings();
        if (lim === null) return send(res, 200, all);
        const off = Math.max(Number.parseInt(url.searchParams.get("offset") ?? "", 10) || 0, 0);
        return send(res, 200, all.slice(off, off + int(lim, 50, 1, 500)), { "X-Total-Count": String(all.length) });
      }
      if (parts[0] === "api" && parts[1] === "sessions" && parts[2] === "upload" && parts.length === 3 && method === "POST") {
        // `minutes login --to <site> --code <code>` hands over the session it just saved. The one-time code (made on the Sign-ins tab) is the
        // only credential: no cookies, so it is exempt from nothing but the same-origin rule a browser's request would face (a CLI sends no Origin).
        const wait = codeByIp.blockedFor(ip);
        if (wait > 0) return send(res, 429, { error: "too many wrong codes; try again in a moment" }, { "Retry-After": String(Math.ceil(wait / 1000)) });
        let body: { code?: unknown; state?: unknown };
        try { body = JSON.parse(await readBody(req, 1_500_000)); } catch (e) { if (e instanceof BadRequest) throw e; return send(res, 400, { error: "body must be JSON" }); }
        const kindId = typeof body?.code === "string" ? loginCodes.peek(body.code) : null;
        const k = kindId ? loginKind(kindId) : undefined;
        if (!k || typeof body.code !== "string") { codeByIp.fail(ip); return send(res, 403, { error: "that code is wrong or has expired: ask for a new one on the Sign-ins tab" }); }
        const file = authFiles[k.id];
        if (!file) return send(res, 409, { error: `${k.label} has no place to keep a sign-in: the server started without --auth` });
        try {
          const { state, kept, dropped } = sanitizeState(k, body.state);
          saveStorageState(file, state);
          loginCodes.burn(body.code);
          audit.record({ id: "code", label: "one-time code", ip }, "login.upload", { type: "login", id: k.id, label: k.label }, null, { cookies: kept, ignored: dropped, via: "one-time code" });
          // Check it now, but don't keep the command waiting on a slow sign-in page (a real Teams check took 19 s). Only a check of THIS
          // file may answer: the keeper's state before it is about the previous file (it said "expired" for a good sign-in, 2026-12-21).
          if (sched.list().some((j) => j.status === "running" || j.status === "stopping")) {
            return send(res, 200, { label: k.label, state: "saved", detail: "a capture is running; it will be checked after, see the Sign-ins tab" });
          }
          const done = await Promise.race([keepers[k.id].checkFresh("sent by minutes login").then(() => true),
            new Promise<false>((r) => setTimeout(() => r(false), o.uploadCheckWaitMs ?? 8_000).unref())]);
          if (!done) return send(res, 200, { label: k.label, state: "saved", detail: "still checking it, see the Sign-ins tab" });
          const s = keepers[k.id].get();
          return send(res, 200, { label: k.label, state: s.state, detail: s.detail });
        } catch (e) {
          if (e instanceof LoginFileError) return send(res, 400, { error: e.message });
          throw e;
        }
      }
      if (parts[0] === "mcp" && parts.length === 1) {
        // The MCP endpoint (mcp.ts): read-only public data, but only for a signed-in person's API token, so every call is counted against a
        // token (usage on the account page, revoke to cut off). No sessions and no cookies, so it is exempt from the same-origin rule.
        openCors(res);
        if (method !== "POST") return send(res, 405, { error: "POST JSON-RPC messages here (MCP, streamable HTTP)" }, { Allow: "POST, OPTIONS" });
        const wait = mcpByIp.blockedFor(ip);
        if (wait > 0) return send(res, 429, { error: "too many failed attempts; try again in a moment" }, { "Retry-After": String(Math.ceil(wait / 1000)) });
        const m = /^Bearer +(\S{1,200})$/i.exec(req.headers.authorization ?? "");
        const t = m ? tokens.authenticate(m[1]) : null;
        const u = t ? accounts.get(t.userId) : undefined;
        if (!t || !u || u.disabledAt || u.mustChangePassword) {
          mcpByIp.fail(ip);
          return send(res, 401, { error: req.headers.authorization ? "invalid, expired or revoked token" : "the MCP endpoint needs an API token: send Authorization: Bearer <token> (create one on your account page; see /api/docs#mcp)" },
            { "WWW-Authenticate": 'Bearer realm="minutes"' + (req.headers.authorization ? ', error="invalid_token"' : "") });
        }
        let mcpRoute = "/mcp";
        const sent = countBytes(res);
        res.on("close", () => {
          try { tokens.record({ tokenId: t.id, userId: u.id, route: mcpRoute, file: null, status: res.statusCode, bytes: sent(), ip }); }
          catch (e) { log.warn("recording MCP usage failed", e); }
        });
        const verdict = tokens.limiter(t, "/mcp");
        if (!verdict.allow) return send(res, 429, { error: "rate limit reached" }, { "Retry-After": String(Math.max(1, Math.ceil(verdict.retryAfterS))) });
        const perMinute = mcpByToken.blockedFor(t.id);
        if (perMinute > 0) return send(res, 429, { error: "too many requests; try again in a moment" }, { "Retry-After": String(Math.ceil(perMinute / 1000)) });
        mcpByToken.fail(t.id);
        if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return send(res, 415, { error: "send application/json" });
        let msg: unknown;
        try { msg = JSON.parse(await readBody(req)); } catch (e) {
          if (e instanceof BadRequest) throw e;
          return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
        }
        const site = publicSite();
        const backend: McpBackend = {
          tz: o.tz, now: () => Date.now(), meetings: () => site.entries.map((e) => e.p), url: (p) => (base() ? base() + p : p),
          meeting: (id) => {
            const e = site.find(id);
            if (!e) return undefined;
            const history = collapseDocFlaps(sync.changes({ meetingId: e.m.id, kinds: PUBLIC_KINDS, limit: 100 }).flatMap((c) => publicChange(c, e.m, e.p.source) ?? [])).sort((a, b) => b.at.localeCompare(a.at));
            return { p: e.p, history };
          },
          transcript: (id) => {
            const e = site.find(id);
            const f = e?.rec?.public ? e.rec.files.transcript : undefined;
            if (!e?.rec || !f) return null;
            try {
              const dir = path.join(o.out, e.rec.slug);
              const segs = fixSegments(editSegments(nameSegments((JSON.parse(readFileSync(path.join(dir, f), "utf8")).segments ?? []) as SearchSeg[], appliedNames(dir).names, readLines(dir)), readEdits(dir)), fixFor(e.rec.slug));
              return segs.filter((s) => typeof s.start === "number" && typeof s.text === "string" && s.text.trim())
                .map((s) => ({ start: s.start!, end: s.end ?? s.start!, speaker: s.label ?? "", text: s.text! }));
            } catch { return null; }
          },
          search: (q, f) => {
            syncSearch();
            const r = listedSearch(q, { source: f.municipality, body: f.body, from: f.from?.toISOString(), to: f.to?.toISOString(), limit: f.limit });
            return { total: r.total, hits: r.hits.flatMap((h) => {
              const e = site.byId.get(h.meetingId);
              return e ? [{ meetingId: e.p.id, t: Math.floor(h.start), speaker: h.speaker || null, text: h.parts.map((x) => x.text).join(""), title: e.p.title, municipality: e.p.source, start: e.p.start }] : [];
            }) };
          },
        };
        // Usage names what was asked: "/mcp tools/call find_meetings", "/mcp initialize".
        const one = (Array.isArray(msg) ? undefined : msg) as { method?: unknown; params?: { name?: unknown } } | undefined;
        if (one && typeof one.method === "string") mcpRoute = `/mcp ${one.method.slice(0, 40)}${one.method === "tools/call" && typeof one.params?.name === "string" ? " " + one.params.name.slice(0, 40) : ""}`;
        const out = mcpHandle(msg, backend);
        if (out === null) return void res.writeHead(202, { "Access-Control-Allow-Origin": "*" }).end();
        return send(res, 200, out);
      }
      if (rp[0] === "api" && rp[1] === "search" && rp.length === 2 && read) {
        // "What did council say about X": transcripts of the meetings the public can see (search.ts).
        if (!allow("watch")) return;
        openCors(res);
        const wait = searchesByIp.blockedFor(ip);
        if (wait > 0) return send(res, 429, { error: "too many searches; try again in a moment" }, { "Retry-After": String(Math.ceil(wait / 1000)) });
        searchesByIp.fail(ip);
        const sp = url.searchParams;
        const q = (sp.get("q") ?? "").slice(0, 200);
        const day = (s: string | null, plus = 0) => {
          const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
          return m ? zonedTime(o.tz, +m[1], +m[2], +m[3] + plus) : undefined;
        };
        const from = day(sp.get("from")), to = day(sp.get("to"), 1), body = sp.get("body")?.slice(0, 100).toLowerCase(), source = sp.get("source")?.slice(0, 100).toLowerCase();
        syncSearch();
        const site = publicSite();
        const r = listedSearch(q, { body, source, from: from?.toISOString(), to: to?.toISOString(), limit: int(sp.get("limit"), 20, 1, 50), offset: Math.max(Number.parseInt(sp.get("offset") ?? "", 10) || 0, 0) });
        return send(res, 200, { query: q, terms: r.terms, total: r.total, hits: r.hits.flatMap((h) => {
          const e = site.byId.get(h.meetingId);
          return e ? [{ meeting: { id: e.p.id, title: e.p.title, body: e.p.body, source: e.p.source, sourceColor: e.p.sourceColor, start: e.p.start }, t: Math.floor(h.start), speaker: h.speaker || null, parts: h.parts,
            url: `/m/${encodeURIComponent(e.p.id)}?t=${Math.floor(h.start)}` }] : [];
        }) });
      }
      if (rp[0] === "api" && rp[1] === "meetings" && rp.length === 4 && rp[3] === "speakers" && method === "POST") {
        // A reader suggests a name for a voice still called "Speaker N" (suggestions.ts). Admins decide; nothing shows until they accept.
        if (!allow("watch")) return;
        const body = await jsonBody();
        if (!body) return;
        if (typeof body.website === "string" && body.website) return send(res, 201, { ok: true });
        const wait = suggestByIp.blockedFor(ip);
        if (wait > 0) { res.setHeader("Retry-After", String(Math.ceil(wait / 1000))); return send(res, 429, { error: "that's a lot of suggestions: please try again in a while" }); }
        const e = publicSite().find(rp[2]);
        const file = e?.rec?.public ? e.rec.files.transcript : undefined;
        if (!e || !e.rec || !file) return send(res, 404, { error: "no such transcript" });
        const label = String(body.label ?? "");
        const segs = segmentsOf(e.rec.slug, file);
        if (!segs || !isUnnamedLabel(label) || !segs.some((x) => x.label === label)) return send(res, 400, { error: "that isn't a voice in this transcript" });
        if (appliedNames(path.join(o.out, e.rec.slug)).names[label]) return send(res, 409, { error: "this voice has a name now: reload the page" });
        try {
          const r = suggestions.create({ recSlug: e.rec.slug, meetingSlug: e.p.id, meetingTitle: e.p.title, label, name: body.name, note: body.note, userId: user?.id ?? null });
          suggestByIp.fail(ip);   // counted once it was a real suggestion: a typo in the form doesn't use up the hour
          return send(res, 201, { ok: true, duplicate: r.duplicate });
        } catch (err) { if (err instanceof SuggestionError) return send(res, err.status, { error: err.message }); throw err; }
      }
      if (rp[0] === "api" && rp[1] === "meetings" && rp.length === 4 && rp[3] === "flags" && method === "POST") {
        // A reader reports a transcript line (flags.ts). No account needed; limited per client address, and a hidden field only a bot fills.
        if (!allow("watch")) return;
        const body = await jsonBody();
        if (!body) return;
        if (typeof body.website === "string" && body.website) return send(res, 201, { ok: true });
        const wait = flagsByIp.blockedFor(ip);
        if (wait > 0) { res.setHeader("Retry-After", String(Math.ceil(wait / 1000))); return send(res, 429, { error: "that's a lot of reports: please try again in a while" }); }
        const e = publicSite().find(rp[2]);
        const file = e?.rec?.public ? e.rec.files.transcript : undefined;
        if (!e || !e.rec || !file) return send(res, 404, { error: "no such transcript" });
        const idx = Number(body.index), at = Number(body.start);
        const segs = segmentsOf(e.rec.slug, file);
        if (!segs || !Number.isInteger(idx) || !Number.isFinite(at)) return send(res, 400, { error: "that isn't a line of this transcript" });
        // The line is what the SERVER finds there, by its start time (the index is a hint: a transcript made again moves lines).
        const hit = (segs[idx] && Math.abs(segs[idx].start - at) < 0.5 ? idx : segs.findIndex((x) => Math.abs(x.start - at) < 0.5));
        if (hit < 0) return send(res, 409, { error: "this transcript has changed: reload the page and try again" });
        flagsByIp.fail(ip);
        const dir = path.join(o.out, e.rec.slug);
        const shown = fixSegments(editSegments(nameSegments([{ start: segs[hit].start, text: segs[hit].text, label: segs[hit].label }], appliedNames(dir).names, readLines(dir)), readEdits(dir)), fixFor(e.rec.slug))[0];
        try {
          const made = flags.create({ recSlug: e.rec.slug, meetingSlug: e.p.id, meetingTitle: e.p.title, index: hit, start: segs[hit].start, text: shown.text.trim(), speaker: shown.label || null,
            reason: body.reason, comment: body.comment, userId: user?.id ?? null });
          return send(res, 201, { ok: true, duplicate: made.duplicate });
        } catch (err) { if (err instanceof FlagError) return send(res, err.status, { error: err.message }); throw err; }
      }
      if (rp[0] === "api" && rp[1] === "meetings" && read && rp.length >= 2 && rp.length <= 4) {
        if (!allow("watch")) return;
        openCors(res);
        const site = publicSite();
        if (rp.length === 2) {
          const sp = url.searchParams;
          const day = (s: string | null, plus = 0) => {
            const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
            return m ? zonedTime(o.tz, +m[1], +m[2], +m[3] + plus) : undefined;
          };
            const all = site.entries.map((e) => e.p);
          const r = filterMeetings(all, {
            scope: sp.get("scope") === "past" ? "past" : "upcoming", body: sp.get("body")?.slice(0, 100) || undefined, source: sp.get("source")?.slice(0, 100) || undefined,
            from: day(sp.get("from")), to: day(sp.get("to"), 1), q: sp.get("q")?.slice(0, 100) || undefined,
            limit: int(sp.get("limit"), 50, 1, 200), offset: Math.max(Number.parseInt(sp.get("offset") ?? "", 10) || 0, 0),
          }, site.now);
          const bodies = [...new Set(all.map((p) => p.body).filter((b): b is string => !!b))].sort((a, b) => a.localeCompare(b));
          const sources = [...new Set(all.map((p) => p.source).filter((b): b is string => !!b))].sort((a, b) => a.localeCompare(b));
          const sourceColors: Record<string, string> = {};
          for (const p of all) if (p.source && p.sourceColor) sourceColors[p.source] = p.sourceColor;
          return send(res, 200, { ...r, bodies, sources, sourceColors });
        }
        const e = site.find(rp[2]);
        if (!e) return send(res, 404, { error: "no such meeting" });
        if (rp.length === 4) {
          if (rp[3] !== "status") return send(res, 404, { error: "not found" });
          // Small, polled while the page waits for something to finish.
          const t = e.rec?.transcript;
          return send(res, 200, { stage: e.p.stage, hasVideo: e.p.hasVideo, hasTranscript: e.p.hasTranscript, live: e.p.live,
            transcript: t ? { status: t.status, stage: t.stage, progress: t.progress } : null });
        }
        const live = e.jobs.find((j) => j.status === "running" || j.status === "stopping");
        // Newest first by when it happened: the recording's events are noticed a little after the fact, so insertion order is not time order.
        const history = collapseDocFlaps(sync.changes({ meetingId: e.m.id, kinds: PUBLIC_KINDS, limit: 100 })
          .flatMap((c) => publicChange(c, e.m, e.p.source) ?? [])).sort((a, b) => b.at.localeCompare(a.at));
        return send(res, 200, { ...e.p, recording: e.rec?.public ? toPublic(e.rec) : null, startedAt: live?.launchedAt ?? null, history });
      }
      if (rp[0] === "api" && rp[1] === "changes" && rp.length === 2 && read) {
        // What changed lately across the public meetings: announcements, moves, cancellations, new documents.
        if (!allow("watch")) return;
        openCors(res);
        const site = publicSite();
        const byId = new Map(site.entries.map((e) => [e.m.id, e.m]));
        const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit") ?? "", 10) || 30, 1), 100);
        const list = collapseDocFlaps(sync.changes({ kinds: NEWS_KINDS, limit: 1000 }).flatMap((c) => {
          const m = byId.get(c.meetingId);
          const pc = m && publicChange(c, m, sourceOf(m));
          // Meetings listed after the fact (history imports) aren't news.
          if (!pc || (pc.kind === "added" && Date.parse(pc.to ?? "") < Date.parse(pc.at))) return [];
          return [pc];
        }));
        // Newest first by when it happened (a transcription noticed late keeps its real time).
        list.sort((a, b) => b.at.localeCompare(a.at));
        return send(res, 200, list.slice(0, limit));
      }
      if (parts[0] === "m" && parts.length === 2 && read) {
        const e = publicSite().find(parts[1]);
        if (!e) return send(res, 404, "not found");
        // The shell is the same for every meeting; its title, description and
        // link-preview / permalink / oEmbed tags are filled in per meeting.
        const when = new Intl.DateTimeFormat("en-CA", { timeZone: o.tz, dateStyle: "long" }).format(new Date(e.m.start));
        const title = `${e.m.title} (${when})`, desc = `${e.m.title}, ${when}: video, transcript and documents.`;
        const b = base(), self = `${b}/m/${encodeURIComponent(e.m.slug)}`;
        const rec = e.rec?.public ? e.rec : undefined;
        const img = b && rec?.files.thumb ? `${b}/media/${encodeURIComponent(rec.slug)}/${encodeURIComponent(rec.files.thumb)}` : "";
        // Structured data (schema.org) so search engines can show the video or the event.
        const isoDur = (s: number) => `PT${s >= 3600 ? `${Math.floor(s / 3600)}H` : ""}${Math.floor((s % 3600) / 60)}M${s % 60}S`;
        const ld = !b ? null : e.p.embed && !(rec?.video && !rec.audioOnly)
          ? { "@context": "https://schema.org", "@type": "VideoObject", name: e.m.title, description: desc, uploadDate: e.m.start, inLanguage: "en",
              ...(rec?.duration ? { duration: isoDur(rec.duration) } : {}), embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(e.p.embed.id)}`,
              thumbnailUrl: `https://i.ytimg.com/vi/${encodeURIComponent(e.p.embed.id)}/hqdefault.jpg` }
          : e.p.hasVideo && rec?.video
          ? { "@context": "https://schema.org", "@type": "VideoObject", name: e.m.title, description: desc, uploadDate: e.m.start, inLanguage: "en",
              ...(rec.duration ? { duration: isoDur(rec.duration) } : {}), embedUrl: `${b}/embed/${encodeURIComponent(e.m.slug)}`,
              contentUrl: `${b}/media/${encodeURIComponent(rec.slug)}/${encodeURIComponent(rec.video)}`, ...(img ? { thumbnailUrl: img } : {}) }
          : { "@context": "https://schema.org", "@type": "Event", name: e.m.title, description: desc, startDate: e.m.start, ...(e.m.endEst ? { endDate: e.m.endEst } : {}),
              eventStatus: e.m.status === "cancelled" ? "https://schema.org/EventCancelled" : "https://schema.org/EventScheduled",
              eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode", location: { "@type": "VirtualLocation", url: self }, url: self };
        const head = [
          `<meta property="og:title" content="${esc(title)}">`, `<meta property="og:description" content="${esc(desc)}">`, `<meta property="og:type" content="video.other">`,
          ...(img ? [`<meta property="og:image" content="${esc(img)}">`, `<meta name="twitter:card" content="summary_large_image">`] : []),
          ...(b ? [`<link rel="canonical" href="${esc(self)}">`, `<meta property="og:url" content="${esc(self)}">`,
            `<link rel="alternate" type="application/json+oembed" href="${esc(`${b}/oembed?format=json&url=${encodeURIComponent(self)}`)}" title="${esc(title)}">`] : []),
          ...(ld ? [`<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`] : []),
        ].join("\n");
        const body = pages.meeting.body.replace("__TITLE__", () => esc(title)).replace("__DESC__", () => esc(desc)).replace("__HEAD__", () => head);
        return send(res, 200, body, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": pageCsp(body, "'none'", YOUTUBE_FRAME) });
      }
      if (parts[0] === "embed" && parts[1] === "upcoming" && parts.length === 2 && read) {
        // The next meetings as a list, for other sites' iframes (embedlist.ts); same framing rule as the video.
        res.removeHeader("X-Frame-Options");
        return send(res, 200, pages.embedlist.body, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": pageCsp(pages.embedlist.body, frameAncestors) });
      }
      if (parts[0] === "embed" && parts.length === 2 && read) {
        // The video on its own, for other sites' iframes (embed.ts). The one page that may be framed.
        const e = publicSite().find(parts[1]);
        if (!e) return send(res, 404, "not found");
        res.removeHeader("X-Frame-Options");
        const body = pages.embed.body.replace("__TITLE__", () => esc(e.m.title)).replace("__SLUG__", () => JSON.stringify(e.m.slug).replace(/</g, "\\u003c"));
        return send(res, 200, body, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": pageCsp(body, frameAncestors, YOUTUBE_FRAME) });
      }
      if (parts[0] === "oembed" && parts.length === 1 && read) {
        // oEmbed (JSON): paste a meeting's link into a site that supports it and get the player.
        const m = /^\/(?:m|embed)\/([^/]+)\/?$/.exec((() => { try { return new URL(url.searchParams.get("url") ?? "", "http://x").pathname; } catch { return ""; } })());
        let slug = "";
        try { slug = m ? decodeURIComponent(m[1]) : ""; } catch { /* bad escape */ }
        const e = slug ? publicSite().find(slug) : undefined;
        if (!e) return send(res, 404, { error: "no such meeting" });
        if ((url.searchParams.get("format") ?? "json") !== "json") return send(res, 501, { error: "only format=json" });
        const w = Math.min(Math.max(Number.parseInt(url.searchParams.get("maxwidth") ?? "", 10) || 640, 240), 1920);
        const h = Math.round(w * 9 / 16);
        const b = base();
        return send(res, 200, { version: "1.0", type: "video", provider_name: "minutes", provider_url: b, title: e.m.title, width: w, height: h,
          html: `<iframe src="${esc(`${b}/embed/${encodeURIComponent(e.m.slug)}`)}" width="${w}" height="${h}" frameborder="0" allow="fullscreen" allowfullscreen title="${esc(e.m.title)}"></iframe>` },
          { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
      }
      if (parts[0] === "api" && parts[1] === "status" && parts.length === 2 && read) {
        // For the deploy guard (scripts/deploy-guard.sh): is a capture
        // running, queued, or starting within ?within= minutes? Counts and
        // a start time only: no names, links or IDs.
        const within = Math.min(Math.max(Number(url.searchParams.get("within") ?? 45) || 0, 0), 1440) * 60_000;
        const now = Date.now();
        const jobs = sched.list();
        const running = jobs.filter((j) => j.status === "running" || j.status === "stopping" || j.status === "queued").length;
        const due = jobs.filter((j) => j.status === "scheduled" && Date.parse(j.start) - now < within).map((j) => j.start).sort();
        return send(res, 200, { busy: running > 0 || due.length > 0, running, nextStart: due[0] ?? null });
      }

      // --- alerts: saved searches that email their owner (alerts.ts) ---
      if (parts[0] === "api" && parts[1] === "account" && parts[2] === "alerts" && parts.length <= 4) {
        if (!allow("alerts.own")) return;
        if (!mailer) return send(res, 503, { error: "email isn't set up on this server, so alerts can't be sent" });
        if (parts.length === 3 && read) return send(res, 200, alerts.list(user!.id).map(publicAlert));
        if (parts.length === 3 && method === "POST") {
          const body = await jsonBody();
          if (!body) return;
          try {
            const a = alerts.create(user!.id, body);
            audit.record(actor, "alert.create", { type: "alert", id: a.id, label: a.query }, null, { query: a.query, body: a.body });
            return send(res, 201, publicAlert(a));
          } catch (e) {
            if (e instanceof AlertError) return send(res, e.status, { error: e.message });
            throw e;
          }
        }
        if (parts.length === 4 && method === "DELETE") {
          const a = alerts.get(parts[3]);
          if (!a || a.userId !== user!.id) return send(res, 404, { error: "no such alert" });
          alerts.delete(a.id);
          audit.record(actor, "alert.delete", { type: "alert", id: a.id, label: a.query }, { query: a.query }, null);
          return send(res, 200, { deleted: true });
        }
      }
      // The link in an alert email: a page that asks, and the token is the only credential (no sign-in).
      if (parts[0] === "api" && parts[1] === "alerts" && parts.length === 3) {
        if (parts[2] === "stop" && method === "POST") {
          const body = await jsonBody();
          if (!body) return;
          const a = typeof body.token === "string" ? alerts.byToken(body.token) : undefined;
          if (!a) return send(res, 404, { error: "that alert is already stopped, or the link isn't right" });
          alerts.delete(a.id);
          audit.record({ id: null, label: "email link", ip }, "alert.stop", { type: "alert", id: a.id, label: a.query }, { query: a.query }, null);
          return send(res, 200, { stopped: true, query: a.query });
        }
        if (read && parts[2] !== "stop") {
          const a = alerts.byToken(parts[2]);
          return a ? send(res, 200, { query: a.query, body: a.body }) : send(res, 404, { error: "no such alert" });
        }
      }
      if (read && parts[0] === "alerts" && parts.length === 3 && parts[2] === "stop") {
        const p = pages.stop;
        return send(res, 200, p.body, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": p.csp, "Referrer-Policy": "no-referrer" });
      }

      // --- API tokens and usage: the signed-in user's own (#16, #18) ---
      if (parts[0] === "api" && parts[1] === "account" && parts[2] === "tokens" && parts.length <= 4) {
        if (!allow("tokens.own")) return;
        if (parts.length === 3 && read) return send(res, 200, tokens.list(user!.id).map(publicToken));
        if (parts.length === 3 && method === "POST") {
          const body = await jsonBody();
          if (!body) return;
          try {
            const r = tokens.create(user!.id, body);
            audit.record(actor, "token.create", { type: "token", id: r.record.id, label: `${r.record.prefix} ${r.record.label}` }, null,
              { label: r.record.label, scopes: r.record.scopes, expiresAt: r.record.expiresAt });
            return send(res, 201, { token: r.token, record: publicToken(r.record) });   // the only time it's shown
          } catch (e) {
            if (e instanceof TokenError) return send(res, e.status, { error: e.message });
            throw e;
          }
        }
        if (parts.length === 4 && method === "DELETE") {
          const t = tokens.get(parts[3]);
          if (!t || t.userId !== user!.id) return send(res, 404, { error: "no such token" });
          tokens.revoke(t.id);
          audit.record(actor, "token.revoke", { type: "token", id: t.id, label: `${t.prefix} ${t.label}` }, { revoked: false }, { revoked: true });
          return send(res, 200, { revoked: true });
        }
      }
      if (parts[0] === "api" && parts[1] === "account" && parts[2] === "usage" && parts.length === 3 && read) {
        if (!allow("tokens.own")) return;
        return send(res, 200, tokens.usage({ userId: user!.id, days: Number(url.searchParams.get("days") ?? 30) || 30 }));
      }

      // --- accounts ---
      if (parts[0] === "api" && parts[1] === "me" && parts.length === 2 && read) {
        return send(res, 200, { user: user && meOf(user), setupNeeded: accounts.count("admin") === 0, signup: !!mailer });
      }
      if (parts[0] === "api" && parts[1] === "login" && parts.length === 2 && method === "POST") {
        const body = await jsonBody();
        if (!body) return;
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase().slice(0, 254) : "";
        const wait = Math.max(failsByIp.blockedFor(ip), failsByAccount.blockedFor(email));
        if (wait > 0) {
          return send(res, 429, { error: `too many failed sign-ins; try again in ${Math.ceil(wait / 60_000)} min` },
            { "Retry-After": String(Math.ceil(wait / 1000)) });
        }
        const u = await accounts.authenticate(email, typeof body.password === "string" ? body.password : "");
        if (!u) {
          failsByIp.fail(ip);
          if (email) failsByAccount.fail(email);
          log.warn(`failed sign-in from ${ip}`);
          return send(res, 401, { error: "wrong email or password" });
        }
        failsByAccount.reset(email);
        log.info(`${u.email} signed in from ${ip}`);
        return send(res, 200, { user: meOf(u) }, signIn(u));
      }
      if (parts[0] === "api" && parts[1] === "logout" && parts.length === 2 && method === "POST") {
        accounts.endSession(token);
        return send(res, 200, { user: null }, { "Set-Cookie": `${cookieName}=; ${cookieAttrs}; Max-Age=0` });
      }
      if (parts[0] === "api" && parts[1] === "account" && parts[2] === "password" && parts.length === 3 && method === "POST") {
        if (!user) return send(res, 401, { error: "sign in first" });
        const body = await jsonBody();
        if (!body) return;
        if (failsByAccount.blockedFor(user.email.toLowerCase()) > 0) return send(res, 429, { error: "too many failed attempts; try again later" });
        if (!(await accounts.authenticate(user.email, typeof body.current === "string" ? body.current : ""))) {
          failsByAccount.fail(user.email.toLowerCase());
          return send(res, 403, { error: "current password is wrong" });
        }
        if (body.password === body.current) return send(res, 400, { error: "choose a new password" });
        await accounts.setPassword(user.id, String(body.password ?? ""), { mustChange: false, keepSession: token });
        audit.record(actor, "account.password", { type: "user", id: user.id, label: user.email },
          { mustChangePassword: user.mustChangePassword }, { mustChangePassword: false, otherSessions: "signed out" });
        log.info(`${user.email} changed their password`);
        return send(res, 200, { user: meOf(accounts.get(user.id)!) });
      }

      // --- sign-up, verification, password reset (#32; need mail) ---
      const mailRoute = parts[0] === "api" && method === "POST" && (
        (parts[1] === "signup" && (parts.length === 2 || (parts.length === 3 && parts[2] === "verify"))) ||
        (parts[1] === "account" && parts[2] === "verify" && (parts.length === 3 || (parts.length === 4 && parts[3] === "resend"))) ||
        (parts[1] === "password" && parts.length === 3 && (parts[2] === "forgot" || parts[2] === "reset")));
      if (mailRoute && !mailer) return send(res, 404, { error: "email isn't set up on this server, so accounts are made by an admin" });
      if (mailRoute) {
        const body = await jsonBody();
        if (!body) return;
        const str = (k: string) => typeof body[k] === "string" ? (body[k] as string) : "";
        const codeWait = () => {
          const w = codeFailsByIp.blockedFor(ip);
          return w > 0 ? send(res, 429, { error: `too many wrong codes; try again in ${Math.ceil(w / 60_000)} min` }, { "Retry-After": String(Math.ceil(w / 1000)) }) : null;
        };
        const sendVerify = (u: User) => {
          const code = accounts.issueCode(u.id, "verify");
          return mail(u.email, "Your minutes code",
            `Enter this code to confirm your email for minutes${site ? " (" + site + ")" : ""}. It works for 24 hours.\n\n${code}\n\n` +
            "If you didn't sign up, ignore this message: the account is deleted unless it's confirmed within 7 days.",
            "signup code");
        };

        if (parts[1] === "signup" && parts.length === 2) {
          const w = signupsByIp.blockedFor(ip);
          if (w > 0) return send(res, 429, { error: `too many sign-ups from here; try again in ${Math.ceil(w / 60_000)} min` });
          signupsByIp.fail(ip);
          const email = checkEmail(str("email"));
          checkNewPassword(body.password);
          const done = () => send(res, 202, { ok: true, email });
          // A bot filled the field people never see: look the same, do nothing.
          if (str("website")) { log.warn(`sign-up honeypot from ${ip}`); return done(); }
          // Same answer whether or not the address has an account; the
          // owner of an existing one gets a note instead of a code.
          const existing = accounts.byEmail(email);
          if (existing) {
            if (!existing.disabledAt && mailsByAccount.blockedFor(existing.email.toLowerCase()) === 0) {
              mailsByAccount.fail(existing.email.toLowerCase());
              void mail(existing.email, "You already have a minutes account",
                "Someone (hopefully you) tried to sign up for minutes with this email, which already has an account. " +
                `Sign in${site ? " at " + site + "/login" : ""}; if you've forgotten the password, use "Forgot password?" there.\n\n` +
                "If it wasn't you, you can ignore this message: nothing changed.");
            }
            return done();
          }
          const u = await accounts.create({ email, name: str("name"), role: "user", password: str("password") });
          audit.record(actor, "user.signup", { type: "user", id: u.id, label: u.email }, null, { role: u.role, name: u.name });
          void sendVerify(u);
          return done();
        }
        if (parts[1] === "signup" && parts[2] === "verify") {
          if (codeWait()) return;
          const u = accounts.byEmail(str("email"));
          if (!u || u.disabledAt || u.emailVerifiedAt || !accounts.useCode(u.id, "verify", body.code)) {
            codeFailsByIp.fail(ip);
            return send(res, 400, { error: "that code is wrong or has expired" });
          }
          accounts.markVerified(u.id);
          audit.record({ ...actor, id: u.id, label: u.email }, "user.verify", { type: "user", id: u.id, label: u.email }, { verified: false }, { verified: true });
          const v = accounts.get(u.id)!;
          return send(res, 200, { user: meOf(v) }, signIn(v));
        }
        if (parts[1] === "account" && parts[2] === "verify") {
          if (!user) return send(res, 401, { error: "sign in first" });
          if (user.emailVerifiedAt) return send(res, 200, { user: meOf(user) });
          if (parts[3] === "resend") {
            const key = user.email.toLowerCase();
            const w = mailsByAccount.blockedFor(key);
            if (w > 0) return send(res, 429, { error: `a code was sent recently; try again in ${Math.ceil(w / 60_000)} min` });
            mailsByAccount.fail(key);
            void sendVerify(user);
            return send(res, 202, { ok: true });
          }
          if (codeWait()) return;
          if (!accounts.useCode(user.id, "verify", body.code)) {
            codeFailsByIp.fail(ip);
            return send(res, 400, { error: "that code is wrong or has expired" });
          }
          accounts.markVerified(user.id);
          audit.record(actor, "user.verify", { type: "user", id: user.id, label: user.email }, { verified: false }, { verified: true });
          return send(res, 200, { user: meOf(accounts.get(user.id)!) });
        }
        if (parts[1] === "password" && parts[2] === "forgot") {
          const email = checkEmail(str("email"));
          // Always the same answer; mail only goes to an account that exists.
          const w = mailsByIp.blockedFor(ip);
          if (w > 0) return send(res, 429, { error: `too many requests from here; try again in ${Math.ceil(w / 60_000)} min` });
          mailsByIp.fail(ip);
          const u = accounts.byEmail(email);
          if (u && !u.disabledAt && mailsByAccount.blockedFor(u.email.toLowerCase()) === 0) {
            mailsByAccount.fail(u.email.toLowerCase());
            const code = accounts.issueCode(u.id, "reset");
            void mail(u.email, "Your minutes password reset code",
              `Enter this code to choose a new password for minutes. It works for 15 minutes, once.\n\n${code}\n\n` +
              "If you didn't ask for this, ignore this message: your password hasn't changed.",
              "password reset");
          }
          return send(res, 202, { ok: true });
        }
        if (parts[1] === "password" && parts[2] === "reset") {
          if (codeWait()) return;
          const pw = checkNewPassword(body.password);
          const u = accounts.byEmail(str("email"));
          if (!u || u.disabledAt || !accounts.useCode(u.id, "reset", body.code)) {
            codeFailsByIp.fail(ip);
            return send(res, 400, { error: "that code is wrong or has expired" });
          }
          await accounts.setPassword(u.id, pw, { mustChange: false });
          accounts.markVerified(u.id);   // they read mail sent to that address
          failsByAccount.reset(u.email.toLowerCase());
          audit.record({ ...actor, id: u.id, label: u.email }, "account.reset", { type: "user", id: u.id, label: u.email },
            null, { password: "reset by emailed code", sessions: "signed out" });
          log.info(`${u.email} reset their password`);
          return send(res, 200, { ok: true });
        }
      }

      // --- admin ---
      if (parts[0] === "admin" && parts[1] === "media" && parts.length === 4) {
        if (!allow("admin.view")) return;
        // Everything the admin pages show, but never manifest.json: it holds the raw join link with its passcode (the JSON API strips that).
        return media(parts[2], parts[3], (_, f) => adminMediaOk(f));
      }
      if (parts[0] === "api" && parts[1] === "admin") {
        if (!allow(read ? "admin.view" : "admin.manage")) return;
        const [, , what, id, sub] = parts;
        if (what === "info" && parts.length === 3 && read) {
          return send(res, 200, { tz: o.tz, tzdata: process.versions.tz ?? null, leadMinutes: o.leadMs / 60_000, maxConcurrent: o.maxConcurrent });
        }
        if (what === "backlog" && parts.length === 3 && read) {
          // What is waiting for the GPU node: transcripts, and the smaller copies. Counts and the oldest, from the snapshot (no scan of its own).
          const rs = recordings().filter((r) => r.video && !r.active);
          const oldest = (l: { scheduledStart: string | null }[]) => l.map((r) => r.scheduledStart).filter((x): x is string => !!x).sort()[0] ?? null;
          const waiting = rs.filter((r) => !r.transcript && !r.files.transcript);
          const working = rs.filter((r) => r.transcript && r.transcript.status !== "done" && r.transcript.status !== "failed");
          const copies = rs.filter((r) => r.public && !r.audioOnly && !r.renditions.length);
          return send(res, 200, { transcripts: { waiting: waiting.length, working: working.length, failed: rs.filter((r) => r.transcript?.status === "failed").length, oldestWaiting: oldest(waiting) },
            copies: { waiting: copies.length, oldestWaiting: oldest(copies) } });
        }
        if (what === "recordings" && parts.length === 3 && read) {
          // ?limit=N (with ?offset=): the recordings that have something to play or are running, newest first, and the
          // total in X-Total-Count. Without it, everything on disk (the page used to take it all every few seconds).
          const lim = url.searchParams.get("limit");
          if (lim === null) return send(res, 200, recordings().map(recView));
          const real = recordings().filter((r) => r.video || r.active || r.parts.length);
          const off = Math.max(Number.parseInt(url.searchParams.get("offset") ?? "", 10) || 0, 0);
          return send(res, 200, real.slice(off, off + int(lim, 50, 1, 500)).map(recView), { "X-Total-Count": String(real.length) });
        }
        if (what === "recordings" && parts.length === 5 && sub === "retranscribe" && id && SLUG_RE.test(id) && method === "POST") {
          // Ask the transcriber to do this recording again (after it failed, or the models or vocabulary changed). It watches for
          // recordings with a video and no up-to-date status, so removing the status is the whole request; the old transcript files
          // stay in place, and are replaced one by one, atomically, as the new ones are written.
          const rec = listRecordings(o.out, sched, o.tz).find((r) => r.slug === id);   // fresh: this decides a write
          if (!rec?.video) return send(res, 404, { error: "that recording has no video to transcribe" });
          if (rec.audioGone) return send(res, 409, { error: "the sound of this YouTube meeting was deleted once its transcript was done (KEEP_AUDIO_DAYS), so there is nothing to transcribe again" });
          if (sched.isActive(id)) return send(res, 409, { error: "that recording is still being captured" });
          const st = rec.transcript?.status;
          if (st && st !== "done" && st !== "failed") return send(res, 409, { error: `the transcriber is already working on it (${st})` });
          if (!rec.transcript) return send(res, 409, { error: "it's already waiting for the transcriber" });
          const job = sched.jobBySlug(id);
          const meeting = job && sched.meetings.get(job.meetingRef);
          const hold = path.join(o.out, id, AUDIO_HOLD);
          writeFileSync(hold, new Date().toISOString() + "\n");
          try {
            // The agenda may have been updated since the first pass: take its names again before the transcriber starts.
            if (meeting?.agendaUrl) await prepareVocab({ dir: path.join(o.out, id), agendaUrl: meeting.agendaUrl }).catch(() => false);
            if (existsSync(path.join(o.out, id, AUDIO_DELETED))) {
              return send(res, 409, { error: "the sound of this YouTube meeting was deleted once its transcript was done (KEEP_AUDIO_DAYS), so there is nothing to transcribe again" });
            }
            // The pieces made while the meeting was live were transcribed with the vocabulary of that day and the transcriber's rules of that day:
            // reusing them would hand back the same words (Langford 2026-12-09: "Transcribe again" gave the same "Mayor Goodmanson." x4 at the same seconds).
            rmSync(path.join(o.out, id, ".live"), { recursive: true, force: true });
            rmSync(path.join(o.out, id, "transcript.status.json"), { force: true });
            audit.record(actor, "transcript.redo", { type: "recording", id, label: id }, { status: st }, { status: "requested" });
            return send(res, 200, { requested: true });
          } finally {
            rmSync(hold, { force: true });
          }
        }
        if (what === "recordings" && parts.length === 6 && parts[4] === "speakers" && parts[5] === "line" && method === "POST" && id && SLUG_RE.test(id)) {
          // The name of ONE line (lines.ts), on top of its voice's name; an empty name takes the line's own name away again.
          const body = await jsonBody();
          if (!body) return;
          const dir = path.join(o.out, id), tf = path.join(dir, `${id}.transcript.json`);
          if (!existsSync(tf)) return send(res, 404, { error: "that recording has no transcript" });
          let transcript: { segments?: { start?: number; end?: number; label?: string; zoom_speaker?: string }[] };
          try { transcript = JSON.parse(readFileSync(tf, "utf8")); } catch { return send(res, 409, { error: "the transcript can't be read right now; try again in a moment" }); }
          const at = Number(body.start);
          const seg = Number.isFinite(at) ? (transcript.segments ?? []).find((s) => typeof s.start === "number" && Math.abs(s.start - at) < 0.5) : undefined;
          if (!seg || typeof seg.start !== "number") return send(res, 409, { error: "this transcript has changed: reload the page and try again" });
          const was = String(seg.label || seg.zoom_speaker || "");
          const prev = lineNameFor(readLines(dir), seg.start, was) ?? null;
          if (body.name === "" || body.name === null) {
            clearLine(dir, seg.start);
            audit.record(actor, "speakers.line", { type: "recording", id, label: id }, { start: seg.start, name: prev }, { start: seg.start, name: null });
            syncSearch(true);
            return send(res, 200, { start: seg.start, name: null, training: prev ? trainLines(id, dir, transcript, [prev])[0] ?? null : null });
          }
          let name: string;
          try { name = cleanPersonName(body.name); } catch (e) { if (e instanceof NamesError) return send(res, 400, { error: e.message }); throw e; }
          setLine(dir, { start: seg.start, end: typeof seg.end === "number" ? seg.end : seg.start, was, name, by: actor.label, at: new Date().toISOString() });
          audit.record(actor, "speakers.line", { type: "recording", id, label: id }, { start: seg.start, name: prev }, { start: seg.start, name });
          syncSearch(true);
          const trained = trainLines(id, dir, transcript, prev && prev !== name ? [name, prev] : [name]);
          return send(res, 200, { start: seg.start, name, training: trained[0] ?? null });
        }
        if (what === "recordings" && parts.length === 6 && parts[4] === "lines" && (parts[5] === "speaker" || parts[5] === "text") && method === "POST" && id && SLUG_RE.test(id)) {
          // SEVERAL lines at once: one speaker name for all of them (lines.ts), or their words (edits.ts). The lines are found by start time in the
          // transcript on disk, like the single-line routes, so a transcript made again can't land a change on different words.
          const body = await jsonBody();
          if (!body) return;
          const dir = path.join(o.out, id), tf = path.join(dir, `${id}.transcript.json`);
          if (!existsSync(tf)) return send(res, 404, { error: "that recording has no transcript" });
          let transcript: { segments?: { start?: number; end?: number; text?: string; label?: string; zoom_speaker?: string }[] };
          try { transcript = JSON.parse(readFileSync(tf, "utf8")); } catch { return send(res, 409, { error: "the transcript can't be read right now; try again in a moment" }); }
          const asked = Array.isArray(body.starts) ? body.starts.map(Number) : [];
          if (!asked.length || asked.length > 1000 || asked.some((n) => !Number.isFinite(n))) return send(res, 400, { error: "select between 1 and 1000 lines" });
          const segsAll = transcript.segments ?? [], picked: typeof segsAll = [];
          for (const at of asked) {
            const seg = segsAll.find((s) => typeof s.start === "number" && Math.abs(s.start - at) < 0.5);
            if (!seg || typeof seg.start !== "number") return send(res, 409, { error: "this transcript has changed: reload the page and try again" });
            if (!picked.includes(seg)) picked.push(seg);
          }
          picked.sort((a, b) => (a.start as number) - (b.start as number));
          const at = new Date().toISOString();
          if (parts[5] === "speaker") {
            const clear = body.name === "" || body.name === null;
            let name = "";
            if (!clear) { try { name = cleanPersonName(body.name); } catch (e) { if (e instanceof NamesError) return send(res, 400, { error: e.message }); throw e; } }
            const own = readLines(dir);
            const was = (s: (typeof picked)[number]) => String(s.label || s.zoom_speaker || "");
            const before = [...new Set(picked.map((s) => lineNameFor(own, s.start, was(s))).filter((n): n is string => !!n))];
            setLinesMany(dir, clear ? [] : picked.map((s) => ({ start: s.start as number, end: typeof s.end === "number" ? s.end : (s.start as number), was: was(s), name, by: actor.label, at })),
              clear ? picked.map((s) => s.start as number) : []);
            audit.record(actor, "speakers.lines", { type: "recording", id, label: id }, { lines: picked.length, names: before.length ? before : null }, { lines: picked.length, name: clear ? null : name });
            syncSearch(true);
            const trained = trainLines(id, dir, transcript, [...new Set([...(clear ? [] : [name]), ...before])]);
            return send(res, 200, { count: picked.length, name: clear ? null : name, training: trained[0] ?? null });
          }
          const mode = body.mode;
          if (mode !== "one" && mode !== "each" && mode !== "restore") return send(res, 400, { error: "mode must be one, each or restore" });
          if (mode === "restore") {
            // Restoring the line that stands for several ("Replace with one line") also brings back the lines it covered: they are hidden, so can't be selected.
            const covered = readEdits(dir).filter((e) => !e.drop && typeof e.end === "number" && picked.some((s) => Math.abs((s.start as number) - e.start) < 0.01))
              .flatMap((e) => readEdits(dir).filter((x) => x.drop && x.start > e.start && x.start <= (e.end as number) + 0.01).map((x) => x.start));
            const n = clearEdits(dir, [...picked.map((s) => s.start as number), ...covered]);
            audit.record(actor, "transcript.edit", { type: "recording", id, label: id }, { lines: picked.length, edited: n }, { lines: picked.length, restored: true });
            syncSearch(true);
            return send(res, 200, { count: picked.length, restored: n });
          }
          let text: string;
          try { text = cleanText(body.text); } catch (e) { if (e instanceof EditError) return send(res, 400, { error: e.message }); throw e; }
          const stamp = { by: actor.label, at };
          const edits = mode === "each"
            ? picked.map((s) => ({ start: s.start as number, was: s.text ?? "", text, ...stamp }))
            : picked.map((s, k) => k === 0
              ? { start: s.start as number, was: s.text ?? "", text, end: Math.max(...picked.map((x) => (typeof x.end === "number" ? x.end : (x.start as number)))), ...stamp }
              : { start: s.start as number, was: s.text ?? "", text: "", drop: true, end: typeof s.end === "number" ? s.end : (s.start as number), ...stamp });
          addEdits(dir, edits);
          audit.record(actor, "transcript.edit", { type: "recording", id, label: id }, { lines: picked.length }, { lines: picked.length, mode, text });
          syncSearch(true);
          return send(res, 200, { count: picked.length, mode, dropped: mode === "one" ? picked.length - 1 : 0 });
        }
        if (what === "recordings" && parts.length === 6 && parts[4] === "speakers" && parts[5] === "auto" && method === "POST" && id && SLUG_RE.test(id)) {
          // Review the names found automatically (autoname.ts): confirm one (it becomes a typed name) or reject it (gone, and not offered again). `all` = every one.
          const body = await jsonBody();
          if (!body) return;
          const dir = path.join(o.out, id);
          if (body.action !== "confirm" && body.action !== "reject") return send(res, 400, { error: "action must be confirm or reject" });
          const labels = body.all === true ? Object.keys(readAuto(dir).names) : typeof body.label === "string" ? [body.label] : [];
          if (!labels.length) return send(res, body.all === true ? 200 : 400, body.all === true ? { count: 0 } : { error: "say which voice" });
          const done: Record<string, string> = {}, learned: Record<string, number> = {};
          let scope: string | null = null, transcript: unknown = null;
          if (body.action === "confirm") { scope = voiceScope(id, null); try { transcript = JSON.parse(readFileSync(path.join(dir, `${id}.transcript.json`), "utf8")); } catch { /* the name is still confirmed */ } }
          for (const label of labels) {
            const before = readNames(dir);
            const name = body.action === "confirm" ? confirmAuto(dir, label) : rejectAuto(dir, label);
            if (!name) { if (labels.length === 1) return send(res, 409, { error: "this voice has no automatic name now: reload the page" }); continue; }
            done[label] = name;
            if (body.action === "confirm") {
              writeNames(dir, { ...before, [label]: name });
              audit.record(actor, "speakers.update", { type: "recording", id, label: id }, before, { [label]: name, from: "an automatic match" });
              // A confirmed name is a checked example of this voice: its longest turns join the person's samples (like "Teach this voice").
              if (scope && transcript) {
                try {
                  const p = voices.list(scope).find((x) => x.name === name);   // never makes a person: the match was with one who exists
                  if (!p) throw new VoiceError("that person is no longer taught");
                  let added = 0;
                  for (const t of bestTurns(transcript, label, 3, readLines(dir))) { try { voices.addSample(p.id, id, t.start, t.end, actor.label); added++; } catch (e) { if (!(e instanceof VoiceError)) throw e; } }
                  if (added) { learned[label] = added; audit.record(actor, "voice.teach", { type: "voice", id: p.id, label: p.name }, null, { recording: id, label, added, scope, from: "a confirmed automatic name" }); }
                } catch (e) { log.warn(`couldn't learn ${name} from the confirmed voice ${label}`, e); }
              }
            } else audit.record(actor, "speakers.auto.reject", { type: "recording", id, label: id }, { [label]: name }, null);
          }
          syncSearch(true);
          return send(res, 200, { count: Object.keys(done).length, names: done, learned: Object.values(learned).reduce((a, b) => a + b, 0) });
        }
        if (what === "recordings" && parts.length === 6 && parts[4] === "speakers" && parts[5] === "teach-lines" && method === "POST" && id && SLUG_RE.test(id)) {
          // Learn a person from the lines an admin named one by one: their longest runs become samples (voices.ts lineTurns). Never from a voice's name.
          const body = await jsonBody();
          if (!body) return;
          const dir = path.join(o.out, id), tf = path.join(dir, `${id}.transcript.json`);
          if (!existsSync(tf)) return send(res, 404, { error: "that recording has no transcript" });
          if (body.scope !== undefined && !voiceScopes(id).all.includes(String(body.scope))) return send(res, 400, { error: "that isn't a municipality this recording can be taught under" });
          const scope = voiceScope(id, body.scope);
          if (!scope) return send(res, 409, { error: "can't tell which municipality this recording belongs to" });
          let transcript: unknown;
          try { transcript = JSON.parse(readFileSync(tf, "utf8")); } catch { return send(res, 409, { error: "the transcript can't be read right now; try again in a moment" }); }
          const named = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim() : "";
          const own = readLines(dir);
          if (!named || !own.some((l) => l.name === named)) return send(res, 400, { error: "no lines are named that on their own" });
          let only: Set<number> | undefined;
          if (body.starts !== undefined) {
            // The lines picked in the page: each must be named (one by one) as this person, and only they are used.
            const asked = Array.isArray(body.starts) ? body.starts.map(Number) : [];
            if (!asked.length || asked.length > 1000 || asked.some((n) => !Number.isFinite(n))) return send(res, 400, { error: "select between 1 and 1000 lines" });
            const segsAll = (transcript as { segments?: { start?: number; label?: string; zoom_speaker?: string }[] }).segments ?? [];
            only = new Set();
            for (const at of asked) {
              const seg = segsAll.find((x) => typeof x.start === "number" && Math.abs(x.start - at) < 0.5);
              if (!seg || typeof seg.start !== "number") return send(res, 409, { error: "this transcript has changed: reload the page and try again" });
              if (!own.some((l) => Math.abs(l.start - (seg.start as number)) < 0.01) || lineNameFor(own, seg.start, String(seg.label || seg.zoom_speaker || "")) !== named) return send(res, 400, { error: "every selected line must be named " + named + " on its own" });
              only.add(seg.start);
            }
          }
          const turns = lineTurns(transcript, own, named, 5, only);
          if (!turns.length) return send(res, 409, { error: only ? "the selected lines don't make a stretch of 3 seconds or more: select the lines next to them too" : "no run of corrected lines is 3 seconds or more: correct the lines next to it too, or use the time range" });
          try {
            const p = voices.person(scope, named);
            let added = 0;
            const skipped: string[] = [];
            for (const t of turns) { try { voices.addSample(p.id, id, t.start, t.end, actor.label); added++; } catch (e) { if (e instanceof VoiceError) skipped.push(e.message); else throw e; } }
            audit.record(actor, "voice.teach", { type: "voice", id: p.id, label: p.name }, null, { recording: id, lines: true, added, scope });
            return send(res, added ? 201 : 409, added ? { person: p.name, added, skipped } : { error: skipped[0] ?? "nothing to learn from" });
          } catch (e) { if (e instanceof VoiceError) return send(res, e.status, { error: e.message }); throw e; }
        }
        if (what === "recordings" && parts.length === 6 && parts[4] === "speakers" && parts[5] === "teach" && method === "POST" && id && SLUG_RE.test(id)) {
          // Learn a voice from this transcript: the voice's longest uninterrupted turns become samples for the named person.
          const body = await jsonBody();
          if (!body) return;
          const dir = path.join(o.out, id), tf = path.join(dir, `${id}.transcript.json`);
          if (!existsSync(tf)) return send(res, 404, { error: "that recording has no transcript" });
          if (body.scope !== undefined && !voiceScopes(id).all.includes(String(body.scope))) return send(res, 400, { error: "that isn't a municipality this recording can be taught under" });
          const scope = voiceScope(id, body.scope);
          if (!scope) return send(res, 409, { error: "can't tell which municipality this recording belongs to" });
          let transcript: unknown;
          try { transcript = JSON.parse(readFileSync(tf, "utf8")); } catch { return send(res, 409, { error: "the transcript can't be read right now; try again in a moment" }); }
          const label = String(body.label ?? "");
          if (!labelsOf(transcript).some((l) => l.label === label)) return send(res, 400, { error: "that isn't a speaker in this transcript" });
          const turns = bestTurns(transcript, label, 3, readLines(dir));
          if (!turns.length) return send(res, 409, { error: "no stretch of 6 seconds or more where only this voice speaks: use the time range instead" });
          try {
            const p = voices.person(scope, body.name);
            let added = 0;
            const skipped: string[] = [];
            for (const t of turns) { try { voices.addSample(p.id, id, t.start, t.end, actor.label); added++; } catch (e) { if (e instanceof VoiceError) skipped.push(e.message); else throw e; } }
            audit.record(actor, "voice.teach", { type: "voice", id: p.id, label: p.name }, null, { recording: id, label, added, scope });
            return send(res, added ? 201 : 409, added ? { person: p.name, added, skipped } : { error: skipped[0] ?? "nothing to learn from" });
          } catch (e) { if (e instanceof VoiceError) return send(res, e.status, { error: e.message }); throw e; }
        }
        if (what === "recordings" && parts.length === 5 && sub === "speakers" && id && SLUG_RE.test(id)) {
          // Who the transcriber's "Speaker N" labels are, added by hand (speakers.ts). Shown to everyone once saved.
          const dir = path.join(o.out, id), tf = path.join(dir, `${id}.transcript.json`);
          if (!existsSync(tf)) return send(res, 404, { error: "that recording has no transcript" });
          let transcript: unknown;
          try { transcript = JSON.parse(readFileSync(tf, "utf8")); } catch { return send(res, 409, { error: "the transcript can't be read right now; try again in a moment" }); }
          const labels = labelsOf(transcript), before = readNames(dir);
          if (read) {
            // Taught voices (voices.ts): the nearest roster names for each voice, as suggestions only. Never an embedding.
            const scope = voiceScope(id, url.searchParams.get("scope"));
            const sug = scope ? voices.suggest(scope, dir, id) : { available: false, reason: "no municipality for this recording", byLabel: {} as Record<string, never> };
            // ?lines=1: the transcriber's label of every segment, in order, so the page can rename a voice from any line (the served
            // transcript already has the names put in, so it can't tell a voice's own label).
            // Lines an admin dropped (edits.ts) are left out, as they are from the served transcript, so the page's rows and these line up.
            const own = readLines(dir), segsAll = shownSegments((transcript as { segments?: { start?: number; text?: string; label?: string; zoom_speaker?: string }[] }).segments ?? [], readEdits(dir));
            const lines = url.searchParams.get("lines") ? segsAll.map((s) => String(s.label || s.zoom_speaker || "")) : undefined;
            const lineNames = url.searchParams.get("lines") ? segsAll.map((s) => lineNameFor(own, s.start, String(s.label || s.zoom_speaker || "")) ?? null) : undefined;
            const overridden = (label: string) => own.filter((l) => l.was === label).length;
            return send(res, 200, { lines, lineNames, lineNamed: own.map((l) => ({ start: l.start, name: l.name })), auto: Object.fromEntries(Object.entries(readAuto(dir).names).filter(([l]) => !before[l]).map(([l, a]) => [l, { name: a.name, score: a.score }])), autoMin: AUTO_MIN,
              labels: labels.map((l) => ({ ...l, name: before[l.label] ?? null, overridden: overridden(l.label), voices: sug.byLabel[l.label] ?? null })), names: before,
              scope, scopes: voiceScopes(id).all, voices: { available: sug.available, reason: sug.reason ?? null }, people: scope ? voices.list(scope).map((p) => ({ name: p.name, ready: p.ready })) : [] });
          }
          if (method === "PUT") {
            const body = await jsonBody();
            if (!body) return;
            let names;
            try { names = cleanNames(body.names, new Set(labels.map((l) => l.label))); }
            catch (e) { if (e instanceof NamesError) return send(res, 400, { error: e.message }); throw e; }
            writeNames(dir, names);
            audit.record(actor, "speakers.update", { type: "recording", id, label: id }, before, names);
            syncSearch(true);
            return send(res, 200, { names });
          }
        }
        if (what === "documents" && parts.length === 4 && parts[3] === "run" && method === "POST") {
          audit.record(actor, "documents.run", { type: "documents", id: "all", label: "meeting documents" }, null, { trigger: "manual" });
          return send(res, 200, await docs.run());
        }
        if (what === "feeds") {
          if (parts.length === 3 && read) {
            return send(res, 200, {
              parsers: parsers().map((p) => ({ id: p.id, label: p.label, description: p.description, fields: p.fields })),
              feeds: feeds.list().map(adminFeed),
            });
          }
          if (parts.length === 3 && method === "POST") {
            const body = await jsonBody();
            if (!body) return;
            const f = feeds.create(body);
            audit.record(actor, "feed.create", { type: "feed", id: f.id, label: f.name }, null, feedSnap(f));
            return send(res, 201, adminFeed(f));
          }
          if (id === "preview" && parts.length === 4 && method === "POST") {
            const body = await jsonBody();
            if (!body) return;
            const parser = typeof body.parser === "string" ? parserById(body.parser) : undefined;
            if (!parser) return send(res, 400, { error: "unknown parser" });
            let config: Record<string, unknown>;
            try { config = parser.validate(body.config ?? {}); }
            catch (e) { return send(res, 400, { error: e instanceof ConfigError ? e.message : String(e) }); }
            const feed = typeof body.feedId === "string" ? feeds.get(body.feedId) ?? null : null;
            try {
              return send(res, 200, await poller.preview({ parser: parser.id, config }, feed));
            } catch (e) {
              if (e instanceof FeedError) throw e;
              return send(res, 502, { error: `fetching the feed failed: ${(e as Error).message}`.slice(0, 500) });
            }
          }
          const f = id ? feeds.get(id) : undefined;
          if (!f) return send(res, 404, { error: "no such feed" });
          if (parts.length === 4 && method === "PATCH") {
            const body = await jsonBody();
            if (!body) return;
            const g = feeds.update(f.id, body);
            audit.record(actor, "feed.update", { type: "feed", id: f.id, label: g.name }, feedSnap(f), feedSnap(g));
            return send(res, 200, adminFeed(g));
          }
          if (parts.length === 4 && method === "DELETE") {
            if (poller.isRunning(f.id)) return send(res, 409, { error: "a run is in progress; try again shortly" });
            feeds.delete(f.id);
            audit.record(actor, "feed.delete", { type: "feed", id: f.id, label: f.name }, feedSnap(f), null);
            return send(res, 200, { ok: true });
          }
          if (parts.length === 5 && sub === "run" && method === "POST") {
            audit.record(actor, "feed.run", { type: "feed", id: f.id, label: f.name }, null, { trigger: "manual" });
            const out = await poller.run(f.id, "manual");
            return send(res, 200, { outcome: out, feed: adminFeed(feeds.get(f.id)!) });
          }
          if (parts.length === 5 && sub === "runs" && read) return send(res, 200, feeds.runs(f.id, 50));
          if (parts.length === 5 && sub === "changes" && read) return send(res, 200, sync.changes({ feedId: f.id, limit: 200 }));
        }
        if (what === "meetings") {
          if (parts.length === 3 && read) {
            const view = url.searchParams.get("view") ?? "upcoming";
            const now = Date.now();
            // Each view is its own indexed query: the admin page never loads every meeting.
            // The review queue: waiting meetings still ahead of us, and finished videos (archives) that are only waiting to be imported.
            const list = view === "review" ? sched.meetings.pendingReview().filter((m) => m.status !== "cancelled" && (Date.parse(m.start) > now - 3_600_000 || isArchive(m.link)))
              : view === "recent" ? sched.meetings.recent(new Date(now).toISOString(), 50)
              : sched.meetings.from(new Date(now - 3_600_000).toISOString());
            return send(res, 200, list.map(adminMeeting));
          }
          // By id, or by the slug the public pages use (also a capture's folder name).
          const m = id ? sched.meetings.get(id) ?? sched.meetings.bySlug(id)
            ?? (() => { const j = sched.jobBySlug(id); return j ? sched.meetings.get(j.meetingRef) : undefined; })() : undefined;
          if (!m) return send(res, 404, { error: "no such meeting" });
          if (parts.length === 4 && read) return send(res, 200, { ...adminMeeting(m), edited: m.edited ?? [] });
          if (parts.length === 4 && method === "DELETE") {
            try { sched.deleteMeeting(m.id); } catch (e) { if (e instanceof BadRequest) return send(res, e.status, { error: e.message }); throw e; }
            audit.record(actor, "meeting.delete", { type: "meeting", id: m.id, label: m.slug }, { title: m.title, start: m.start }, null);
            return send(res, 200, { ok: true });
          }
          if (parts.length === 4 && method === "PATCH") {
            const body = await jsonBody();
            if (!body) return;
            const text = (k: string, max: number, required = false): string | null | undefined => {
              if (body[k] === undefined) return undefined;
              const v = typeof body[k] === "string" ? (body[k] as string).trim() : null;
              if (v === null || v.length > max) throw new BadRequest(`${k} must be text of at most ${max} characters`);
              if (!v && required) throw new BadRequest(`${k} can't be empty`);
              return v || null;
            };
            const url = (k: string): string | null | undefined => {
              const v = text(k, 1000);
              if (v && !/^https?:\/\/[^\s]+$/i.test(v)) throw new BadRequest(`${k} must be a web address (https://...)`);
              return v;
            };
            const next = { title: text("title", 200, true), body: text("body", 100), agendaUrl: url("agendaUrl"), pageUrl: url("pageUrl"), streamUrl: url("streamUrl") };
            let start: string | undefined;
            if (body.startLocal !== undefined) {
              if (m.feedId) throw new BadRequest("the start of a feed's meeting comes from the feed", 409);
              const t = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(body.startLocal));
              if (!t) throw new BadRequest("startLocal must look like 2026-11-24T16:30");
              const d = zonedTime(o.tz, +t[1], +t[2], +t[3], +t[4], +t[5]);
              if (Number.isNaN(d.getTime())) throw new BadRequest("startLocal isn't a date and time");
              if (d.toISOString() !== m.start) start = d.toISOString();
            }
            const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(next)) {
              if (v === undefined || (v ?? null) === ((m as unknown as Record<string, unknown>)[k] ?? null)) continue;
              before[k] = (m as unknown as Record<string, unknown>)[k] ?? null; after[k] = v;
            }
            if (start) { before.start = m.start; after.start = start; }
            if (!Object.keys(after).length) return send(res, 200, { ...adminMeeting(m), edited: m.edited ?? [] });
            if (start) sched.updateMeeting(m.id, { start });   // moves the captures that haven't launched
            const cur = sched.meetings.get(m.id)!;
            for (const [k, v] of Object.entries(next)) if (k in after) (cur as unknown as Record<string, unknown>)[k] = v ?? undefined;
            if (cur.feedId) cur.edited = [...new Set([...(cur.edited ?? []), ...Object.keys(after).filter((k) => k !== "start")])];
            sched.meetings.save(cur);
            audit.record(actor, "meeting.edit", { type: "meeting", id: m.id, label: m.slug }, before, after);
            return send(res, 200, { ...adminMeeting(cur), edited: cur.edited ?? [] });
          }
          if (parts.length === 5 && sub === "changes" && read) return send(res, 200, sync.changes({ meetingId: m.id }));
          if (parts.length === 5 && method === "POST" && ["approve", "reject", "unreject", "merge", "split", "hide", "show"].includes(sub)) {
            const body = await jsonBody();
            if (!body) return;
            let r: { meeting: Meeting; effect: string };
            try {
              if (sub === "hide" || sub === "show") {
                // The admin-only override: a hidden meeting's page, listing and files all 404.
                const was = m.visibility;
                m.visibility = sub === "hide" ? "hidden" : "public";
                sched.meetings.save(m);
                audit.record(actor, `meeting.${sub}`, { type: "meeting", id: m.id, label: m.slug }, { visibility: was }, { visibility: m.visibility });
                return send(res, 200, { meeting: adminMeeting(m), effect: sub === "hide" ? "hidden from the public site" : "shown on the public site" });
              }
              if (sub === "unreject" && m.review !== "rejected") return send(res, 409, { error: "this meeting wasn't rejected" });
              if (sub === "approve" || sub === "reject" || sub === "unreject") r = sync.review(m.id, sub === "approve" ? "approved" : sub === "reject" ? "rejected" : "pending");
              else if (sub === "merge") r = sync.merge(m.id, String(body.into ?? ""));
              else r = sync.split(m.id, m.feedId ? feeds.get(m.feedId) : undefined);
            } catch (e) {
              if (e instanceof BadRequest) throw e;
              return send(res, 409, { error: (e as Error).message });
            }
            audit.record(actor, `meeting.${sub}`, { type: "meeting", id: m.id, label: m.slug }, null, { effect: r.effect,
              ...(sub === "merge" ? { into: r.meeting.duplicateOf } : {}) });
            return send(res, 200, { meeting: adminMeeting(r.meeting), effect: r.effect });
          }
        }
        if (what === "tokens") {
          if (parts.length === 3 && read) {
            return send(res, 200, tokens.list().map((t) => ({ ...publicToken(t), userId: t.userId, userEmail: accounts.get(t.userId)?.email ?? "(deleted)" })));
          }
          if (parts.length === 4 && method === "PATCH") {
            // A per-token download speed cap (#36): {downloadBps: bytes/second, 0 = the default}.
            const t = id ? tokens.get(id) : undefined;
            if (!t) return send(res, 404, { error: "no such token" });
            const body = await jsonBody();
            if (!body) return;
            try {
              const bps = body.downloadBps === null ? 0 : Number(body.downloadBps);
              if (body.downloadBps === undefined || !Number.isFinite(bps)) return send(res, 400, { error: "send {downloadBps: bytes per second, or 0 for the default}" });
              tokens.setDownloadLimit(t.id, bps);
            } catch (e) {
              if (e instanceof TokenError) return send(res, e.status, { error: e.message });
              throw e;
            }
            const after = tokens.get(t.id)!;
            audit.record(actor, "token.limit", { type: "token", id: t.id, label: `${t.prefix} ${t.label}` }, { downloadBps: t.limits?.downloadBps ?? null }, { downloadBps: after.limits?.downloadBps ?? null });
            return send(res, 200, { ...publicToken(after), userId: after.userId });
          }
          if (parts.length === 4 && method === "DELETE") {
            const t = id ? tokens.get(id) : undefined;
            if (!t) return send(res, 404, { error: "no such token" });
            tokens.revoke(t.id);
            audit.record(actor, "token.revoke", { type: "token", id: t.id, label: `${t.prefix} ${t.label} (${accounts.get(t.userId)?.email ?? "?"})` }, { revoked: false }, { revoked: true });
            return send(res, 200, { revoked: true });
          }
        }
        if (what === "usage" && parts.length === 3 && read) {
          return send(res, 200, tokens.usage({ userId: url.searchParams.get("user") || undefined, days: Number(url.searchParams.get("days") ?? 30) || 30 }));
        }
        if (what === "users") {
          if (parts.length === 3 && read) return send(res, 200, accounts.list().map((u) => ({ ...adminUser(u), self: u.id === user!.id })));
          if (parts.length === 4 && method === "PATCH") {
            const u = id ? accounts.get(id) : undefined;
            if (!u) return send(res, 404, { error: "no such user" });
            const body = await jsonBody();
            if (!body) return;
            if (body.role !== undefined && typeof body.role !== "string") return send(res, 400, { error: "role must be a string" });
            if (body.disabled !== undefined && typeof body.disabled !== "boolean") return send(res, 400, { error: "disabled must be true or false" });
            if (u.id === user!.id && (body.disabled === true || (body.role !== undefined && body.role !== u.role))) {
              return send(res, 409, { error: "you can't disable or demote yourself here; use the CLI or another admin" });
            }
            const before = { role: u.role, disabled: !!u.disabledAt };
            if (typeof body.role === "string") accounts.setRole(u.email, body.role);
            if (typeof body.disabled === "boolean") accounts.setDisabled(u.email, body.disabled);
            const after = accounts.get(u.id)!;
            audit.record(actor, "user.update", { type: "user", id: u.id, label: u.email }, before, { role: after.role, disabled: !!after.disabledAt });
            return send(res, 200, adminUser(after));
          }
        }
        if (what === "audit" && parts.length === 3 && read) {
          const q = url.searchParams;
          const num = (k: string) => { const n = Number(q.get(k)); return Number.isInteger(n) && n > 0 ? n : undefined; };
          return send(res, 200, {
            entries: audit.list({ action: q.get("action") || undefined, actor: q.get("actor") || undefined,
              target: q.get("target") || undefined, beforeId: num("before"), limit: num("limit") }),
            actions: audit.actions(),
          });
        }
        if (what === "sessions") {
          // Saved sign-ins (Zoom, Teams): validity, a check now, replacing one with the file `minutes login` saved, removing one.
          // The files are live credentials: only counts and dates are ever returned, and the audit log holds counts, never content.
          const view = (k: (typeof LOGINS)[number]) => {
            const s = keepers[k.id].get(), file = authFiles[k.id];
            const flag = k.id === "zoom" ? "" : ` --platform ${k.id}`;
            return { id: k.id, label: k.label, optional: k.optional, ...s, file: describeState(file), canUpload: !!file,
              command: `minutes login${flag} --auth auth/${k.file}`,
              usedBy: sched.list().filter((j) => platformFor(j.link)?.loginId === k.id && (j.status === "scheduled" || j.status === "running")).length };
          };
          if (parts.length === 3 && read) return send(res, 200, LOGINS.map(view));
          const k = id ? loginKind(id) : undefined;
          if (!k) return send(res, 404, { error: "no such sign-in" });
          const file = authFiles[k.id];
          const busy = () => sched.list().some((j) => j.status === "running" || j.status === "stopping");
          if (sub === "check" && parts.length === 5 && method === "POST") {
            if (busy()) return send(res, 409, { error: "a capture is running; the sign-in is checked after it ends" });
            const s = await keepers[k.id].check("checked from the web page");
            audit.record(actor, "login.check", { type: "login", id: k.id, label: k.label }, null, { state: s.state, detail: s.detail });
            return send(res, 200, view(k));
          }
          if (sub === "code" && parts.length === 5 && method === "POST") {
            if (!file) return send(res, 409, { error: `${k.label} has no place to keep a sign-in: the server started without --auth` });
            const c = loginCodes.issue(k.id);
            audit.record(actor, "login.code", { type: "login", id: k.id, label: k.label }, null, { expiresAt: c.expiresAt });
            const flag = k.id === "zoom" ? "" : ` --platform ${k.id}`;
            return send(res, 200, { code: c.code, expiresAt: c.expiresAt, command: `minutes login${flag} --to ${base() || "https://<this site>"} --code ${c.code}` });
          }
          if (sub === "upload" && parts.length === 5 && method === "POST") {
            if (!file) return send(res, 409, { error: `${k.label} has no place to keep a sign-in: the server started without --auth` });
            if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return send(res, 415, "send JSON");
            let body: { state?: unknown };
            try { body = JSON.parse(await readBody(req, 1_500_000)); } catch (e) { if (e instanceof BadRequest) throw e; return send(res, 400, { error: "body must be JSON" }); }
            try {
              const { state, kept, dropped } = sanitizeState(k, typeof body?.state === "string" ? JSON.parse(body.state) : body?.state);
              saveStorageState(file, state);
              audit.record(actor, "login.upload", { type: "login", id: k.id, label: k.label }, null, { cookies: kept, ignored: dropped });
              // Check it straight away (not while a capture runs: it is checked after).
              if (!busy()) await keepers[k.id].check("uploaded from the web page");
              return send(res, 200, view(k));
            } catch (e) {
              if (e instanceof LoginFileError) return send(res, 400, { error: e.message });
              if (e instanceof SyntaxError) return send(res, 400, { error: "that file isn't JSON" });
              throw e;
            }
          }
          if (parts.length === 4 && method === "DELETE") {
            if (!file || !existsSync(file)) return send(res, 404, { error: "there is no saved sign-in to remove" });
            unlinkSync(file);
            audit.record(actor, "login.remove", { type: "login", id: k.id, label: k.label }, { saved: true }, { saved: false });
            if (!busy()) await keepers[k.id].check("removed from the web page");
            return send(res, 200, view(k));
          }
        }
        if (what === "session") {
          if (parts.length === 3 && read) return send(res, 200, keeper.get());
          if (id === "check" && parts.length === 4 && method === "POST") {
            if (sched.list().some((j) => j.status === "running" || j.status === "stopping")) {
              return send(res, 409, { error: "a capture is running; the login is checked after it ends" });
            }
            const s = await keeper.check("checked from the web page");
            audit.record(actor, "login.check", { type: "zoom-login" }, null, { state: s.state, detail: s.detail });
            return send(res, 200, s);
          }
        }
        if (what === "speaker-suggestions") {
          // Names readers suggested for voices nobody has named: accept one (it becomes the voice's name) or reject it.
          try {
            if (parts.length === 3 && read) {
              const byRec = new Map<string, ReturnType<typeof labelsOf>>();
              const ctx = (slug: string) => {
                if (!byRec.has(slug)) { try { byRec.set(slug, labelsOf(JSON.parse(readFileSync(path.join(o.out, slug, `${slug}.transcript.json`), "utf8")))); } catch { byRec.set(slug, []); } }
                return byRec.get(slug)!;
              };
              return send(res, 200, { voices: suggestions.openByVoice().map((v) => {
                const l = ctx(v.recSlug).find((x) => x.label === v.label);
                return { ...v, seconds: l?.seconds ?? 0, segments: l?.segments ?? 0, first: l?.first ?? null, named: appliedNames(path.join(o.out, v.recSlug)).names[v.label] ?? null };
              }) });
            }
            if (id && parts.length === 5 && sub === "accept" && method === "POST") {
              const body = await jsonBody();
              if (!body) return;
              const sg = suggestions.get(id);
              if (!sg) return send(res, 404, { error: "no such suggestion" });
              const name = cleanSuggestedName(body.name === undefined || body.name === "" ? sg.name : body.name);
              const dir = path.join(o.out, sg.recSlug), before = readNames(dir);
              if (before[sg.label]) return send(res, 409, { error: `${sg.label} is already named ${before[sg.label]}: rename it in the transcript instead` });
              const r = suggestions.accept(id, actor.label);
              writeNames(dir, { ...before, [sg.label]: name });
              audit.record(actor, "speakers.update", { type: "recording", id: sg.recSlug, label: sg.recSlug }, before, { [sg.label]: name, from: "a reader's suggestion" });
              syncSearch(true);
              return send(res, 200, { ok: true, name, accepted: r.accepted, rejected: r.rejected });
            }
            if (id && parts.length === 5 && sub === "reject" && method === "POST") {
              const sg = suggestions.get(id);
              const n = suggestions.reject(id, actor.label);
              audit.record(actor, "suggestion.reject", { type: "recording", id: sg?.recSlug ?? id, label: sg?.recSlug ?? id }, { name: sg?.name, voice: sg?.label }, null);
              return send(res, 200, { ok: true, count: n });
            }
          } catch (err) {
            if (err instanceof SuggestionError) return send(res, err.status, { error: err.message });
            throw err;
          }
        }
        if (what === "flags") {
          // Reports on transcript lines: review, correct, mark fixed or dismiss (flags.ts, edits.ts).
          try {
            if (parts.length === 3 && read) {
              const sp = url.searchParams, st = sp.get("status");
              return send(res, 200, { counts: { ...flags.counts(), suggestions: suggestions.countOpen() }, reasons: REASONS,
                flags: flags.list({ status: st === "open" || st === "resolved" || st === "dismissed" || st === "all" ? st : "open", reason: sp.get("reason") ?? undefined, limit: int(sp.get("limit"), 200, 1, 500), offset: Math.max(Number.parseInt(sp.get("offset") ?? "", 10) || 0, 0) }) });
            }
            if (id && parts.length === 5 && sub === "resolve" && method === "POST") {
              const body = await jsonBody();
              if (!body) return;
              const f = flags.get(id);
              if (!f) return send(res, 404, { error: "no such report" });
              const action = body.action;
              if (action !== "corrected" && action !== "fixed" && action !== "dismissed") return send(res, 400, { error: "action is corrected, fixed or dismissed" });
              if (action === "corrected") {
                // The corrected words go beside the transcript (edits.ts), against the words the transcriber wrote at that time.
                const file = `${f.recSlug}.transcript.json`, segs = segmentsOf(f.recSlug, file);
                const seg = segs?.find((x) => Math.abs(x.start - f.start) < 0.01);
                if (!seg) return send(res, 409, { error: "that line is no longer in the transcript: dismiss the report" });
                addEdit(path.join(o.out, f.recSlug), { start: seg.start, was: seg.text, text: cleanText(body.text), by: actor.label, at: new Date().toISOString() });
                syncSearch(true);
              }
              const r = flags.resolve(id, action as Action, body.note, actor.label);
              audit.record(actor, "flag.resolve", { type: "flag", id, label: f.meetingTitle }, { status: "open" }, { action, reports: r.count, recording: f.recSlug, at: f.start });
              return send(res, 200, { ok: true, count: r.count });
            }
            if (id && parts.length === 5 && sub === "reopen" && method === "POST") {
              const f = flags.get(id);
              const n = flags.reopen(id);
              audit.record(actor, "flag.reopen", { type: "flag", id, label: f?.meetingTitle ?? id }, null, { reports: n });
              return send(res, 200, { ok: true, count: n });
            }
          } catch (err) {
            if (err instanceof FlagError) return send(res, err.status, { error: err.message });
            if (err instanceof EditError) return send(res, 400, { error: err.message });
            throw err;
          }
        }
        if (what === "corrections") {
          // Word corrections per municipality (corrections.ts): GET ?scope= lists, POST {scope, from, to} adds, DELETE /:id removes. Applied when serving.
          try {
            if (parts.length === 3 && read) {
              const scopes = feeds.list().filter((f) => f.slugPrefix && /^[a-z0-9][a-z0-9-]{0,39}$/.test(f.slugPrefix)).map((f) => ({ scope: f.slugPrefix, name: f.name }));
              const sc = url.searchParams.get("scope");
              return send(res, 200, { scopes, rules: corrections.list(sc || undefined) });
            }
            if (parts.length === 3 && method === "POST") {
              const body = await jsonBody();
              if (!body) return;
              const rule = corrections.add(body.scope, body.from, body.to, actor.label);
              audit.record(actor, "corrections.add", { type: "corrections", id: rule.id, label: `${rule.from} -> ${rule.to}` }, null, { scope: rule.scope, from: rule.from, to: rule.to });
              syncSearch(true);   // what search holds follows the words
              return send(res, 201, { rule });
            }
            if (parts.length === 4 && method === "DELETE" && id) {
              const gone = corrections.remove(id);
              audit.record(actor, "corrections.remove", { type: "corrections", id: gone.id, label: `${gone.from} -> ${gone.to}` }, { scope: gone.scope, from: gone.from, to: gone.to }, null);
              syncSearch(true);
              return send(res, 200, { ok: true });
            }
          } catch (err) {
            if (err instanceof CorrectionError) return send(res, err.status, { error: err.message });
            throw err;
          }
        }
        if (what === "training" && parts.length === 3 && read) {
          // Every sample that trains a voice, with where it came from (meeting, date), what was said and where to hear it (the smallest copy of the
          // recording: its sound is played without the picture). Filters: meeting (title or folder), speaker (the person), from/to (the meeting's
          // day, YYYY-MM-DD), source (lines = made from lines named one by one, hand = taught). Never an embedding.
          const q = (k: string) => (url.searchParams.get(k) ?? "").trim().toLowerCase();
          const fMeeting = q("meeting"), fSpeaker = q("speaker"), fFrom = q("from"), fTo = q("to"), fSource = q("source");
          const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("sv-SE", { timeZone: o.tz }) : "";
          const recs = new Map(recordings().map((r) => [r.slug, r]));
          const people = voices.list();
          const all = people.flatMap((p) => p.samples.map((sm) => {
            const r = recs.get(sm.slug), date = day(r?.scheduledStart ?? null);
            return { sm, p, r, date, meeting: r?.title ?? sm.slug };
          })).filter((x) =>
            (!fMeeting || x.meeting.toLowerCase().includes(fMeeting) || x.sm.slug.toLowerCase().includes(fMeeting))
            && (!fSpeaker || x.p.name.toLowerCase().includes(fSpeaker))
            && (!fFrom || (x.date && x.date >= fFrom)) && (!fTo || (x.date && x.date <= fTo))
            && (!fSource || x.sm.source === fSource))
            .sort((a, b) => (b.date || "").localeCompare(a.date || "") || a.sm.slug.localeCompare(b.sm.slug) || a.sm.start - b.sm.start);
          const limit = int(url.searchParams.get("limit"), 30, 1, 100), offset = int(url.searchParams.get("offset"), 0, 0, 1_000_000);
          const seen = new Map<string, { start: number; end: number; text?: string }[]>();
          const wordsOf = (slug: string, start: number, end: number): string => {
            if (!seen.has(slug)) {
              try { seen.set(slug, ((JSON.parse(readFileSync(path.join(o.out, slug, `${slug}.transcript.json`), "utf8")) as { segments?: { start?: number; end?: number; text?: string }[] }).segments ?? [])
                .filter((g): g is { start: number; end: number; text?: string } => typeof g.start === "number" && typeof g.end === "number")); }
              catch { seen.set(slug, []); }
            }
            return (seen.get(slug) ?? []).filter((g) => Math.min(g.end, end) - Math.max(g.start, start) > 0.5 * (g.end - g.start)).map((g) => (g.text ?? "").trim()).filter(Boolean).join(" ");
          };
          const items = all.slice(offset, offset + limit).map(({ sm, p, r, date, meeting }) => {
            const file = r?.renditions.length ? r.renditions[r.renditions.length - 1].file : r?.video && !r.audioGone ? r.video : null;
            return { id: sm.id, personId: p.id, person: p.name, scope: p.scope, slug: sm.slug, meeting, date: date || null, start: sm.start, end: sm.end, status: sm.status, error: sm.error,
              source: sm.source, similarity: sm.similarity, addedAt: sm.addedAt, text: wordsOf(sm.slug, sm.start, sm.end), audio: file && /^[A-Za-z0-9._-]+$/.test(file) ? `/admin/media/${encodeURIComponent(sm.slug)}/${encodeURIComponent(file)}` : null };
          });
          return send(res, 200, { items, total: all.length, speakers: [...new Set(people.filter((p) => p.samples.length).map((p) => p.name))].sort(), limit, offset });
        }
        if (what === "voices") {
          // The roster of taught voices and their samples. Embeddings are never returned.
          try {
            if (parts.length === 3 && read) { const sc = url.searchParams.get("scope"); return send(res, 200, { people: voices.list(sc || undefined) }); }
            if (id === "people" && parts.length === 3 + 1 && method === "POST") {
              const body = await jsonBody();
              if (!body) return;
              const p = voices.person(body.scope, body.name);
              if (p.created) audit.record(actor, "voice.person.add", { type: "voice", id: p.id, label: p.name }, null, { scope: p.scope });
              return send(res, p.created ? 201 : 200, { person: p });
            }
            if (id === "people" && parts.length === 5 && method === "DELETE" && parts[4]) {
              const gone = voices.removePerson(parts[4]);
              audit.record(actor, "voice.person.remove", { type: "voice", id: gone.id, label: gone.name }, { scope: gone.scope, samples: gone.samples.length }, null);
              return send(res, 200, { ok: true });
            }
            if (id === "samples" && parts.length === 4 && method === "POST") {
              const body = await jsonBody();
              if (!body) return;
              const allowed = typeof body.slug === "string" ? voiceScopes(body.slug).all : [];
              if (typeof body.personId !== "string" && !allowed.includes(String(body.scope))) return send(res, 400, { error: "that isn't a municipality this recording can be taught under" });
              const person = typeof body.personId === "string" ? voices.get(body.personId) : voices.person(body.scope, body.name);
              if (!person) return send(res, 404, { error: "no such person" });
              if (!allowed.includes(person.scope)) return send(res, 400, { error: `${person.name} is taught for ${person.scope}, which isn't a municipality this recording can be taught under` });
              const made = voices.addSample(person.id, body.slug, body.start, body.end, actor.label);
              audit.record(actor, "voice.sample.add", { type: "voice", id: person.id, label: person.name }, null, { recording: body.slug, start: made.start, end: made.end });
              return send(res, 201, { sample: made, person: voices.get(person.id) });
            }
            if (id === "samples" && parts.length === 5 && method === "DELETE" && parts[4]) {
              const s = voices.excludeSample(parts[4]);
              audit.record(actor, "voice.sample.remove", { type: "voice", id: s.personId, label: s.slug }, null, null);
              return send(res, 200, { ok: true });
            }
          } catch (e) { if (e instanceof VoiceError) return send(res, e.status, { error: e.message }); throw e; }
        }
        if (what === "webhooks") {
          if (parts.length === 3 && read) return send(res, 200, { webhooks: webhooks.list() });
          if (parts.length === 3 && method === "POST") {
            const body = await jsonBody();
            if (!body) return;
            const made = await webhooks.create(body);
            audit.record(actor, "webhook.create", { type: "webhook", id: made.webhook.id, label: made.webhook.label }, null,
              { url: made.webhook.url, events: made.webhook.events, enabled: made.webhook.enabled });
            return send(res, 201, made);
          }
          if (!id) return send(res, 404, { error: "no such webhook" });
          if (parts.length === 4 && method === "PATCH") {
            const body = await jsonBody();
            if (!body) return;
            const before = webhooks.get(id);
            if (!before) return send(res, 404, { error: "no such webhook" });
            const updated = await webhooks.update(id, body);
            audit.record(actor, "webhook.update", { type: "webhook", id, label: updated.webhook.label },
              { label: before.label, url: before.url, events: before.events, enabled: before.enabled },
              { label: updated.webhook.label, url: updated.webhook.url, events: updated.webhook.events, enabled: updated.webhook.enabled });
            return send(res, 200, updated);
          }
          if (parts.length === 4 && method === "DELETE") {
            const gone = webhooks.remove(id);
            audit.record(actor, "webhook.delete", { type: "webhook", id, label: gone.label }, { url: gone.url, events: gone.events }, null);
            return send(res, 200, { ok: true });
          }
          if (parts.length === 5 && sub === "test" && method === "POST") {
            const w = webhooks.get(id);
            if (!w) return send(res, 404, { error: "no such webhook" });
            webhooks.test(id);
            audit.record(actor, "webhook.test", { type: "webhook", id, label: w.label }, null, { event: "webhook.test" });
            return send(res, 202, { ok: true });
          }
          if (parts.length === 5 && sub === "deliveries" && read) return send(res, 200, { deliveries: webhooks.deliveries(id) });
        }
        if (what === "jobs") {
          if (parts.length === 3 && read) {
            // ?limit=N: every capture that hasn't finished, and the latest N that have (the page shows ten).
            const all = sched.list(), lim = url.searchParams.get("limit");
            if (lim === null) return send(res, 200, all.map(jobView));
            const live = (j: Job) => ["scheduled", "queued", "running", "stopping"].includes(j.status);
            const keep = new Set(all.filter((j) => !live(j)).slice(-int(lim, 20, 1, 500)).map((j) => j.id));
            return send(res, 200, all.filter((j) => live(j) || keep.has(j.id)).map(jobView), { "X-Total-Count": String(all.length) });
          }
          if (parts.length === 3 && method === "POST") {
            const body = await jsonBody();
            if (!body) return;
            const j = sched.add(body);
            audit.record(actor, "job.create", { type: "job", id: j.id, label: j.slug }, null, jobSnap(j));
            return send(res, 201, jobView(j));
          }
          const job = id ? sched.get(id) : undefined;
          if (!job) return send(res, 404, { error: "no such job" });
          if (parts.length === 4 && method === "PATCH") {
            const body = await jsonBody();
            if (!body) return;
            const before = jobSnap(job);
            const j = sched.update(job.id, body);
            audit.record(actor, "job.update", { type: "job", id: j.id, label: j.slug }, before, jobSnap(j));
            return send(res, 200, jobView(j));
          }
          if (parts.length === 4 && method === "DELETE") {
            const before = jobSnap(job);
            const j = sched.cancel(job.id);
            audit.record(actor, before.status === "running" ? "job.stop" : "job.cancel", { type: "job", id: j.id, label: j.slug }, before, jobSnap(j));
            return send(res, 200, jobView(j));
          }
          if (parts.length === 5 && sub === "retry" && method === "POST") {
            const j = sched.retry(job.id);
            audit.record(actor, "job.retry", { type: "job", id: j.id, label: j.slug }, null, { ...jobSnap(j), previousAttempt: job.slug });
            return send(res, 201, jobView(j));
          }
          if (parts.length === 5 && sub === "log" && read) return send(res, 200, tail(path.join(o.out, job.slug, "capture.log")));
          if (parts.length === 5 && sub === "screen" && read) {
            if (job.status !== "running" && job.status !== "stopping") return send(res, 409, "not running");
            const d = sched.displayOf(job.id);
            if (d) return send(res, 200, await screenshot(d, o.width, o.height), { "Content-Type": "image/png" });
            // No screen (a stream or an archive import): the newest frame of the recording itself.
            let part: string | undefined;
            try { part = (JSON.parse(readFileSync(path.join(o.out, job.slug, "manifest.json"), "utf8")).parts as { file: string }[]).at(-1)?.file; } catch { /* no manifest yet */ }
            const png = part && FILE_RE.test(part) ? await latestFrame(path.join(o.out, job.slug, part)) : null;
            return png ? send(res, 200, png, { "Content-Type": "image/png" }) : send(res, 409, "no picture yet");
          }
        }
      }
      return send(res, 404, parts[0] === "api" ? { error: "not found" } : "not found");
    } catch (e) {
      if (e instanceof BadRequest || e instanceof AccountError || e instanceof FeedError || e instanceof WebhookError) return send(res, e.status, { error: e.message });
      log.error("request failed", e);
      if (!res.headersSent) send(res, 500, { error: "internal error" });
      else res.destroy();
    }
  });

  return {
    server, metrics: reg, metricsServer, accounts, sched, audit, tokens, search, docs, syncSearch, syncThumbs, autoNames, alerts, processAlerts, checkTranscripts: opsTranscripts, webhooks, voices, flags, suggestions,
    async close() {
      server.close();
      server.closeAllConnections();
      clearInterval(pruneTimer);
      loop.disable();
      bg.stop();
      closed = true;
      if (emailOperator) setOperatorSink(null);
      keeper.stop(); teamsKeeper.stop();
      backups?.stop();
      poller.stop();
      docs.stop();
      await sched.shutdown();
      db.close();
    },
  };
}

export async function serve(o: ServeOpts, entry: string): Promise<number> {
  const app = createApp(o, entry);
  await new Promise<void>((resolve) => app.server.listen(o.port, o.host, resolve));
  const ctl = o.ctlSocket ? await listenCtl(o.ctlSocket, ctlHandler(app.sched, app.audit)).catch((e) => { log.warn(`control socket ${o.ctlSocket}: ${(e as Error).message}`); return null; }) : null;
  if (ctl) log.info(`control socket ${o.ctlSocket} (\`minutes ctl list|start|stop|restart\`)`);
  log.info(`web interface on http://${o.host}:${o.port}/ (admin at /admin; \`minutes user add --admin\` makes an account)`);
  if (o.metricsPort) {
    const ms = app.metricsServer();
    await new Promise<void>((resolve) => ms.listen(o.metricsPort, o.host, resolve));
    log.info(`Prometheus metrics on port ${o.metricsPort} (/metrics, its own listener, not behind the ingress)`);
  }

  return new Promise<number>((resolve) => {
    let stopping = false;
    for (const sig of ["SIGINT", "SIGTERM"] as const) {
      process.on(sig, async () => {
        if (stopping) process.exit(130);
        stopping = true;
        log.info("shutting down; stopping running captures so they stitch");
        await app.close();
        resolve(0);
      });
    }
  });
}
