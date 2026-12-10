// Set the timezone before any Date is created so "2026-11-16T19:00" means
// 7pm local, not 7pm wherever the container thinks it is.
process.env.TZ ??= "America/Vancouver";

import { parseRate } from "./throttle.js";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { login } from "./login.js";
import { serve } from "./serve.js";
import { Capture, type Config } from "./runner.js";
import type { Encoder } from "./recorder.js";
import { SLUG_RE, defaultSlug } from "./util.js";
import { platformFor } from "./platforms/registry.js";
import type { CaptureMethod } from "./platforms/types.js";

const USAGE = `usage: minutes --link <zoom link or id> --start <ISO datetime> [options]
       minutes login [--platform zoom|teams] [--auth <file>] [--to <site> --code <code>]   sign in once in a browser window, save the session
                                          (--to sends it to the server with a one-time code from its Sign-ins tab)
                                          (Teams is optional: without it the recorder joins as a guest)
       minutes check-login [--platform zoom|teams] [--auth <file>]   is the saved session still signed in? (refreshes it)
       minutes serve [--port 8080] [--auth <file>] [--max-jobs 2]
                                          web interface: schedule meetings, replay recordings
                                          (sign in with an account, see "user"; BACKUP_DIR
                                          turns on nightly backups, see README)
       minutes user add [--admin] [--name <name>] <email>   prints a one-time password
       minutes user passwd <email>                          new one-time password, signs out
       minutes user role <email> admin|user
       minutes user disable|enable <email>                  disable also signs out
       minutes user list
       minutes mail-test <to>                               send a test email (SMTP_URL, MAIL_FROM)
       minutes feed parsers                                 the built-in feed parsers and their config
       minutes feed test <parser> --config <json|@file> [--fixture <file>] [--route <part>=<file>]...
                                                            run a parser and print what it detects (offline with fixtures)
       minutes backup [--out <dir>] [--auth <file>] [--dir <backups>]   back up now
       minutes backup --list | --verify <backup folder>
       minutes restore <backup folder> [--out <dir>] [--auth <file>]   server must be stopped

  --auth <file>            Zoom session from "login" (env CAPTURE_AUTH). Needed
                           when Zoom blocks anonymous web-client joins.
  --slug <name>            output folder/file name (default meeting-YYYYMMDD-HHMM)
  --name <display name>    name shown in Zoom (default "Recorder")
                           (env CAPTURE_EMAIL: typed only if the host
                           requires an email to join; the host sees it)
  --out <dir>              default /recordings
  --method <screen|stream> how to capture, default: the platform's first
  --lead-min <n>           join this early, default 15
  --no-show-min <n>        give up if not started by start+n, default 120
  --rejoin-wait-min <n>    after a drop, waiting room (or lobby) this long = ended, default 30
  --reconnect-grace-s <n>  ride out Zoom's own reconnect, default 45
  --max-hours <n>          hard cap, default 6
  --archive                the link is a finished video to import (Granicus clip): no start to wait for
  --fps <n>                default 30 (env CAPTURE_FPS)
  --quality <n>            CRF/QP/CQ, default 23 (env CAPTURE_QUALITY)
  --encoder <x264|vaapi|nvenc>  default x264 (env CAPTURE_ENCODER)`;

function fail(msg: string): never {
  console.error(`${msg}\n\n${USAGE}`);
  process.exit(2);
}

function parse(): Config {
  const env = process.env;
  const { values: v } = parseArgs({
    options: {
      link: { type: "string" },
      start: { type: "string" },
      slug: { type: "string" },
      name: { type: "string", default: env.CAPTURE_NAME ?? "Recorder" },
      out: { type: "string", default: env.CAPTURE_OUT ?? "/recordings" },
      method: { type: "string" },
      "lead-min": { type: "string", default: "15" },
      "no-show-min": { type: "string", default: "120" },
      "rejoin-wait-min": { type: "string", default: "30" },
      "reconnect-grace-s": { type: "string", default: "45" },
      "max-hours": { type: "string", default: "6" },
      archive: { type: "boolean", default: false },
      "poll-s": { type: "string", default: "3" },
      "retry-base-s": { type: "string", default: "5" },
      "retry-max-s": { type: "string", default: "60" },
      fps: { type: "string", default: env.CAPTURE_FPS ?? "30" },
      quality: { type: "string", default: env.CAPTURE_QUALITY ?? "23" },
      encoder: { type: "string", default: env.CAPTURE_ENCODER ?? "x264" },
      auth: { type: "string", default: env.CAPTURE_AUTH },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
  });
  if (v.help) { console.log(USAGE); process.exit(0); }
  // The scheduler passes the link in the environment so it is not on the command line.
  const link = v.link || env.CAPTURE_LINK;
  if (!link) fail("--link is required");
  v.link = link;
  if (!v.start) fail("--start is required");

  const start = new Date(v.start);
  if (Number.isNaN(start.getTime())) fail(`can't parse --start ${v.start}`);

  if (v.auth && !existsSync(v.auth)) fail(`--auth file not found: ${v.auth}`);

  const encoder = v.encoder as Encoder;
  if (!["x264", "vaapi", "nvenc"].includes(encoder)) fail(`unknown encoder ${encoder}`);

  const num = (k: string, x: string | undefined) => {
    const n = Number(x);
    if (!Number.isFinite(n) || n < 0) fail(`--${k} must be a number`);
    return n;
  };
  const slug = v.slug ?? defaultSlug(start);
  if (!SLUG_RE.test(slug)) fail(`--slug must be letters, digits, '.', '_' or '-': ${slug}`);

  const platform = platformFor(v.link);
  if (!platform) fail(`no platform handles that link: ${v.link.replace(/([?&]pwd=)[^&]+/, "$1<hidden>")}`);
  const method = (v.method ?? platform.methods[0]) as CaptureMethod;
  if (!platform.methods.includes(method)) fail(`--method must be one of ${platform.methods.join(", ")} for ${platform.label}`);

  return {
    link: v.link,
    method,
    start,
    slug,
    tz: env.TZ!,
    out: v.out!,
    displayName: v.name!,
    auth: v.auth ?? null,
    email: env.CAPTURE_EMAIL?.trim() || null,
    debug: /^(1|true|yes)$/i.test(env.CAPTURE_DEBUG ?? ""),
    display: env.DISPLAY ?? ":99",
    sink: env.CAPTURE_SINK ?? "zoom",
    width: num("width", env.CAPTURE_WIDTH ?? "1920"),
    height: num("height", env.CAPTURE_HEIGHT ?? "1080"),
    fps: num("fps", v.fps),
    quality: num("quality", v.quality),
    encoder,
    vaapiDevice: env.CAPTURE_VAAPI_DEVICE ?? "/dev/dri/renderD128",
    leadMs: num("lead-min", v["lead-min"]) * 60_000,
    noShowMs: num("no-show-min", v["no-show-min"]) * 60_000, archive: v.archive,
    rejoinWaitMs: num("rejoin-wait-min", v["rejoin-wait-min"]) * 60_000,
    reconnectGraceMs: num("reconnect-grace-s", v["reconnect-grace-s"]) * 1_000,
    maxDurationMs: num("max-hours", v["max-hours"]) * 3_600_000,
    pollMs: num("poll-s", v["poll-s"]) * 1_000,
    retryBaseMs: num("retry-base-s", v["retry-base-s"]) * 1_000,
    retryMaxMs: num("retry-max-s", v["retry-max-s"]) * 1_000,
  };
}

if (process.argv[2] === "login" || process.argv[2] === "check-login") {
  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: { auth: { type: "string" }, platform: { type: "string", default: "zoom" }, to: { type: "string" }, code: { type: "string" } },
    strict: true,
  });
  const { loginKind } = await import("./logins.js");
  const kind = loginKind(values.platform!);
  if (!kind) fail(`--platform must be zoom or teams`);
  // Zoom's file is CAPTURE_AUTH (as ever); Teams' is TEAMS_AUTH, next to it by default.
  const file = values.auth ?? (kind!.id === "teams" ? process.env.TEAMS_AUTH ?? "auth/teams-auth.json" : process.env.CAPTURE_AUTH ?? "auth/zoom-auth.json");
  if (process.argv[2] === "login" && values.to) {
    // Sign in, then send the session to the server with its one-time code (made on the Sign-ins tab); no file is left behind.
    if (!values.code) fail("--to needs --code (get one on the site's Sign-ins tab)");
    const { sendSignIn, uploadBase } = await import("./loginupload.js");
    try { uploadBase(values.to); } catch (e) { fail((e as Error).message); }
    const { tmpdir } = await import("node:os");
    const tmp = values.auth ?? path.join(tmpdir(), `minutes-login-${process.pid}-${Date.now()}.json`);
    const rc = await login(tmp, kind);
    if (rc !== 0 || !existsSync(tmp)) process.exit(rc || 1);
    const r = await sendSignIn(values.to, values.code, tmp).catch((e) => ({ ok: false, message: String(e) }));
    console.log(r.ok ? r.message : `not sent: ${r.message}. The session is saved in ${tmp}: upload it on the Sign-ins tab instead.`);
    if (r.ok && !values.auth) { try { (await import("node:fs")).unlinkSync(tmp); } catch { /* already gone */ } }
    process.exit(r.ok ? 0 : 1);
  }
  if (process.argv[2] === "login") process.exit(await login(file, kind));
  const { checkLogin } = await import("./session.js");
  const r = await checkLogin(file, kind);
  console.log(`${r.state}: ${r.detail}`);
  process.exit(r.state === "ok" ? 0 : 1);
}

/** Where the server's control socket is (`minutes ctl`): CAPTURE_CTL, "off" to disable. */
function ctlSocketPath(env: NodeJS.ProcessEnv): string | undefined {
  if (env.CAPTURE_CTL === "off") return undefined;
  return env.CAPTURE_CTL || path.join(os.tmpdir(), "minutes-ctl.sock");
}

if (process.argv[2] === "ctl") {
  const [, , , cmd, ref] = process.argv;
  const { ctlRequest } = await import("./ctl.js");
  const sock = ctlSocketPath(process.env) ?? "";
  const usage = "usage: minutes ctl list | start <meeting> | stop <capture> | restart <capture>\n  <capture> is a folder name or id (`list` shows them); <meeting> is a meeting's page name (/m/<name>)";
  if (!cmd || (cmd !== "list" && !ref)) { console.error(usage); process.exit(2); }
  if (!["list", "start", "stop", "restart"].includes(cmd)) { console.error(usage); process.exit(2); }
  try {
    const r = cmd === "list" ? await ctlRequest(sock, "GET", "/jobs") : await ctlRequest(sock, "POST", "/" + cmd, { ref });
    if (r.status !== 200) { console.error(`${r.status}: ${r.body.error}`); process.exit(1); }
    for (const j of r.body.jobs ?? [r.body.job]) console.log(`${j.status.padEnd(10)} ${j.slug}  start ${j.start}${j.outcome ? "  " + j.outcome : ""}  name "${j.name}"  ${j.id}`);
  } catch (e) {
    console.error(`can't reach the server's control socket ${sock}: ${(e as Error).message}\n(run this inside the server's container)`);
    process.exit(1);
  }
  process.exit(0);
}

if (process.argv[2] === "backup" || process.argv[2] === "restore") {
  const env = process.env;
  const { values: v, positionals } = parseArgs({
    args: process.argv.slice(3),
    options: {
      out: { type: "string", default: env.CAPTURE_OUT ?? "/recordings" },
      auth: { type: "string", default: env.CAPTURE_AUTH },
      dir: { type: "string", default: env.BACKUP_DIR },
      list: { type: "boolean", default: false },
      verify: { type: "string" },
    },
    allowPositionals: process.argv[2] === "restore",
    strict: true,
  });
  const b = await import("./backup.js");
  const path = (await import("node:path")).default;
  try {
    if (process.argv[2] === "restore") {
      if (positionals.length !== 1) fail("restore takes one backup folder");
      for (const f of b.restoreBackup(path.resolve(positionals[0]), v.out!, v.auth ?? null)) console.log(`restored ${f}`);
      console.log("previous files kept as *.before-restore-<time>; start the server now");
    } else if (v.verify) {
      const m = b.verifyBackup(path.resolve(v.verify));
      console.log(`ok: ${m.createdAt}, schema ${m.schema}, ${Object.entries(m.counts).map(([t, n]) => `${t} ${n}`).join(", ")}`);
    } else {
      if (!v.dir) fail("--dir (or BACKUP_DIR) is required");
      if (v.list) {
        for (const n of b.listBackups(v.dir)) console.log(path.join(v.dir, n));
      } else {
        const { openDb } = await import("./db.js");
        const db = openDb(path.join(v.out!, "minutes.db"));
        try { console.log(b.backupNow(db, v.dir, v.auth ?? null).path); } finally { db.close(); }
      }
    }
    process.exit(0);
  } catch (e) {
    console.error(`${process.argv[2]} failed: ${(e as Error).message}`);
    process.exit(1);
  }
}

if (process.argv[2] === "user") {
  const { values: v, positionals } = parseArgs({
    args: process.argv.slice(3),
    options: {
      out: { type: "string", default: process.env.CAPTURE_OUT ?? "/recordings" },
      admin: { type: "boolean", default: false },
      name: { type: "string" },
    },
    allowPositionals: true,
    strict: true,
  });
  const { Accounts, generatePassword } = await import("./accounts.js");
  const { Audit, CLI } = await import("./audit.js");
  const { openDb } = await import("./db.js");
  const path = (await import("node:path")).default;
  const [cmd, email, arg] = positionals;
  const db = openDb(path.join(v.out!, "minutes.db"));
  const accounts = new Accounts(db);
  const audit = new Audit(db);
  const target = (u: { id: string; email: string }) => ({ type: "user", id: u.id, label: u.email });
  const say = (u: { email: string; role: string; disabledAt: string | null }) =>
    console.log(`${u.email} (${u.role}${u.disabledAt ? ", disabled" : ""})`);
  try {
    if (cmd === "list" && !email) {
      for (const u of accounts.list()) {
        console.log([u.email, u.role, u.name, u.disabledAt ? "disabled" : "", u.mustChangePassword ? "one-time password" : "",
          u.lastLoginAt ? `last sign-in ${u.lastLoginAt}` : "never signed in"].filter(Boolean).join("  "));
      }
    } else if (cmd === "add" && email && !arg) {
      const pw = generatePassword();
      const u = await accounts.create({ email, name: v.name, role: v.admin ? "admin" : "user", password: pw, mustChange: true, verified: true });
      audit.record(CLI, "user.create", target(u), null, { role: u.role, name: u.name, credentials: "one-time password" });
      say(u);
      console.log(`one-time password: ${pw}\n(they choose their own at first sign-in)`);
    } else if (cmd === "passwd" && email && !arg) {
      const u = accounts.byEmail(email);
      if (!u) throw new Error(`no account for ${email}`);
      const pw = generatePassword();
      await accounts.setPassword(u.id, pw, { mustChange: true });
      audit.record(CLI, "user.passwd", target(u), null, { credentials: "one-time password", sessions: "signed out" });
      console.log(`one-time password for ${u.email}: ${pw}\n(signed out everywhere; they choose their own at next sign-in)`);
    } else if (cmd === "role" && email && arg) {
      const before = accounts.byEmail(email);
      const u = accounts.setRole(email, arg);
      audit.record(CLI, "user.role", target(u), { role: before?.role }, { role: u.role });
      say(u);
    } else if ((cmd === "disable" || cmd === "enable") && email && !arg) {
      const before = accounts.byEmail(email);
      const u = accounts.setDisabled(email, cmd === "disable");
      audit.record(CLI, `user.${cmd}`, target(u), { disabled: !!before?.disabledAt }, { disabled: !!u.disabledAt });
      say(u);
    } else {
      fail("usage: minutes user add|passwd|role|disable|enable|list ...");
    }
    db.close();
    process.exit(0);
  } catch (e) {
    db.close();
    console.error(`user ${cmd} failed: ${(e as Error).message}`);
    process.exit(1);
  }
}

if (process.argv[2] === "feed") {
  const { feedCommand } = await import("./feeds/cli.js");
  process.exit(await feedCommand(process.argv.slice(3)));
}

if (process.argv[2] === "mail-test") {
  const { mailerFromEnv } = await import("./mail.js");
  const to = process.argv[3];
  if (!to || process.argv[4]) fail("usage: minutes mail-test <to>");
  try {
    const m = mailerFromEnv(process.env);
    if (!m) throw new Error("SMTP_URL isn't set");
    await m.send({ to, subject: "minutes test message", text: `This is a test from minutes (${process.env.PUBLIC_URL ?? "no PUBLIC_URL"}), sent ${new Date().toISOString()}.` });
    console.log(`sent to ${to} from ${m.from}`);
    process.exit(0);
  } catch (e) {
    console.error(`mail-test failed: ${(e as Error).message}`);
    process.exit(1);
  }
}

if (process.argv[2] === "serve") {
  const env = process.env;
  const { values: v } = parseArgs({
    args: process.argv.slice(3),
    options: {
      port: { type: "string", default: env.CAPTURE_PORT ?? "8080" },
      host: { type: "string", default: env.CAPTURE_HOST ?? "0.0.0.0" },
      out: { type: "string", default: env.CAPTURE_OUT ?? "/recordings" },
      auth: { type: "string", default: env.CAPTURE_AUTH },
      name: { type: "string", default: env.CAPTURE_NAME ?? "Recorder" },
      "lead-min": { type: "string", default: "15" },
      "no-show-min": { type: "string", default: "120" },
      "max-jobs": { type: "string", default: env.CAPTURE_MAX_JOBS ?? "2" },
    },
    strict: true,
  });
  const n = (k: string, x: string | undefined, min = 0) => {
    const r = Number(x);
    if (!Number.isFinite(r) || r < min) fail(`--${k} must be a number >= ${min}`);
    return r;
  };
  // RENDITIONS: heights of the smaller copies made for slow connections ("720,480,360" by default; "off" = none).
  const renditionsEnv = (v: string | undefined): number[] | false | undefined => {
    if (!v?.trim()) return undefined;
    if (/^(off|none|0|false)$/i.test(v.trim())) return false;
    const hs = v.split(",").map((x) => Number.parseInt(x, 10));
    if (hs.some((h) => !(h >= 144 && h <= 2160))) return fail("RENDITIONS: heights like 720,480,360, or off");
    return [...new Set(hs)].sort((a, b) => b - a);
  };
  // KEEP_PARTS_DAYS: delete a recording's raw capture parts this many days after its MP4 was made and verified (unset = keep).
  const keepPartsEnv = (v: string | undefined): number | undefined => {
    if (!v?.trim()) return undefined;
    const d = Number.parseInt(v, 10);
    return d >= 1 && d <= 3650 ? d : fail("KEEP_PARTS_DAYS: a number of days, 1 or more");
  };
  // KEEP_AUDIO_DAYS: how long the sound of a YouTube meeting stays after its transcript is done (default 0: deleted at once).
  const keepAudioEnv = (v: string | undefined): number | undefined => {
    if (!v?.trim()) return undefined;
    const d = Number.parseInt(v, 10);
    return d >= 0 && d <= 3650 ? d : fail("KEEP_AUDIO_DAYS: a number of days (0 = delete at once)");
  };
  // CONTACT_URL: where to report a mistake (shown in every page's footer): a mailto: or https:// address.
  const contactEnv = (v: string | undefined): string | undefined => {
    const s = v?.trim();
    if (!s) return undefined;
    return /^(mailto:[^\s<>"]+|https:\/\/[^\s<>"]+)$/i.test(s) ? s : fail("CONTACT_URL: a mailto: or https:// address");
  };
  const rate = (name: string) => { try { return parseRate(env[name]); } catch (e) { return fail(`${name}: ${(e as Error).message}`); } };
  if (v.auth && !existsSync(v.auth)) fail(`--auth file not found: ${v.auth}`);
  if (!v.auth) console.error("warning: no --auth session; Zoom blocks anonymous web-client joins (see `minutes login`)");
  let mailer: import("./mail.js").Mailer | null = null;
  try { mailer = (await import("./mail.js")).mailerFromEnv(env); } catch (e) { fail(`mail: ${(e as Error).message}`); }
  if (env.CAPTURE_WEB_TOKEN) console.error("warning: CAPTURE_WEB_TOKEN is no longer used; sign in with an account (`minutes user add`)");
  const entry = fileURLToPath(new URL("./index.js", import.meta.url));
  process.exit(await serve({
    host: v.host!, port: n("port", v.port, 1), tz: env.TZ!, secureCookie: env.COOKIE_SECURE !== "0",
    trustedProxies: env.TRUSTED_PROXIES,
    mailer, publicUrl: env.PUBLIC_URL, embedOrigins: env.EMBED_ORIGINS, operatorEmail: env.OPERATOR_EMAIL || undefined,
    downloadBps: rate("DOWNLOAD_MAX_BPS"), tokenDownloadBps: rate("DOWNLOAD_TOKEN_BPS"),
    renditions: renditionsEnv(env.RENDITIONS),
    contactUrl: contactEnv(env.CONTACT_URL),
    keepPartsDays: keepPartsEnv(env.KEEP_PARTS_DAYS),
    keepFailedDays: keepPartsEnv(env.KEEP_FAILED_DAYS),
    logUserAgent: env.LOG_USER_AGENT === "1",
    metricsPort: env.METRICS_PORT ? n("METRICS_PORT", env.METRICS_PORT, 1) : undefined,
    keepAudioDays: keepAudioEnv(env.KEEP_AUDIO_DAYS),
    ctlSocket: ctlSocketPath(env), out: v.out!, auth: v.auth ?? null, teamsAuth: env.TEAMS_AUTH || undefined, defaultName: v.name!,
    leadMs: n("lead-min", v["lead-min"]) * 60_000, noShowMs: n("no-show-min", v["no-show-min"]) * 60_000,
    maxConcurrent: n("max-jobs", v["max-jobs"], 1),
    width: n("width", env.CAPTURE_WIDTH ?? "1920", 1), height: n("height", env.CAPTURE_HEIGHT ?? "1080", 1),
    session: {
      refreshMs: n("CAPTURE_LOGIN_REFRESH_H", env.CAPTURE_LOGIN_REFRESH_H ?? "24", 1) * 3_600_000,
      preflightMs: n("CAPTURE_LOGIN_PREFLIGHT_H", env.CAPTURE_LOGIN_PREFLIGHT_H ?? "2", 0) * 3_600_000,
      notifyUrl: env.CAPTURE_NOTIFY_URL || null,
    },
    backup: env.BACKUP_DIR ? {
      dir: env.BACKUP_DIR,
      keepDays: n("BACKUP_KEEP_DAYS", env.BACKUP_KEEP_DAYS ?? "14", 1),
      atHour: Math.min(n("BACKUP_HOUR", env.BACKUP_HOUR ?? "3", 0), 23),
    } : null,
  }, entry));
}

const capture = new Capture(parse());
let signals = 0;
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    if (++signals > 1) process.exit(130); // second Ctrl-C: bail without stitching
    capture.requestStop();
  });
}
capture.run().then(
  (code) => process.exit(code),
  (e) => { console.error(e); process.exit(1); },
);
