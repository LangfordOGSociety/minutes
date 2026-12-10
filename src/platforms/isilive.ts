/**
 * eScribe's recorded video (stream method): the stand-alone player page a
 * city's eScribe portal links for a finished meeting
 * (`https://pub-<city>.escribemeetings.com/Players/ISIStandAlonePlayer.aspx?Id=<meeting guid>`,
 * Langford's "Video" document). The page names the ISI Live client and the
 * recording's file (`data-client_id`, `data-file_name`); ISI's VOD service plays
 * it as HLS at `https://sp2hls.isilive.ca/hls/file/<client>/<file>/index.m3u8`
 * (isi_player.js `buildVodUrl`), which ffmpeg copies into MKV parts like any
 * stream, so stitching, the transcriber and the public page are unchanged.
 *
 * It is an ARCHIVE (Platform.isArchive): the meeting is over and its video is
 * published, so the capture is an import that starts at once, reads the
 * whole video and ends at its end (RecorderInput.once). Verified 2026-12-04
 * on Langford's 2 Nov 2026 inaugural meeting (1 h 3 min, h264 720p + aac) from the cluster.
 * The live stream (VideoStream.aspx) is not handled here.
 *
 * Only the playlist URL's host is trusted: https on sp2hls.isilive.ca, built
 * from a client and file name that pass a strict check, never a URL read from the page.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { RecorderInput } from "../recorder.js";
import { logger } from "../util.js";
import { State, type CaptureSession, type Platform, type SessionOpts } from "./types.js";

const log = logger("isilive");

const UA = "Mozilla/5.0 (compatible; minutes/0.2; +https://github.com/LangfordOGSociety/minutes)";
const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.escribemeetings\.com$/i;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VOD_BASE = "https://sp2hls.isilive.ca";

export interface Ref { host: string; id: string }

/** The portal and meeting id of an eScribe stand-alone player link, or null. Strict: https, no credentials or port. */
export function refOf(link: string): Ref | null {
  let u: URL;
  try { u = new URL(link.trim().replace(/^\/\//, "https://")); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.username || u.password || u.port || !HOST_RE.test(host)) return null;
  if (!/^\/Players\/ISIStandAlonePlayer\.aspx$/i.test(u.pathname)) return null;
  const id = u.searchParams.get("Id") ?? u.searchParams.get("id") ?? "";
  return GUID.test(id) ? { host, id: id.toLowerCase() } : null;
}

const canonical = (r: Ref) => `https://${r.host}/Players/ISIStandAlonePlayer.aspx?Id=${r.id}`;

/** The ISI client and file the player page plays, if it names them safely. */
export function recordingOf(html: string): { client: string; file: string } | null {
  const attr = (n: string) => new RegExp(`\\bdata-${n}\\s*=\\s*"([^"]*)"`, "i").exec(html)?.[1];
  const client = attr("client_id"), file = attr("file_name");
  if (!client || !file || !/^[a-z0-9_-]{1,40}$/i.test(client)) return null;
  if (file.length > 200 || /[\u0000-\u001f\\]|(^|\/)\.\.?(\/|$)|^\//.test(file) || !/\.(mp4|m4v|mov)$/i.test(file)) return null;
  return { client, file };
}

/** ISI's HLS resolver URL for a recording (buildVodUrl in isi_player.js). */
export function playlistUrl(rec: { client: string; file: string }): string {
  return `${VOD_BASE}/hls/file/${encodeURIComponent(rec.client)}/${rec.file.split("/").map(encodeURIComponent).join("/")}/index.m3u8`;
}

export type Fetched = { status: number; url: string; body: string };
export type FetchPage = (url: string) => Promise<Fetched>;

const fetchPage: FetchPage = async (url) => {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,*/*" }, redirect: "follow", signal: AbortSignal.timeout(25_000) });
  return { status: r.status, url: r.url || url, body: (await r.text()).slice(0, 2_000_000) };
};

export class IsiLiveSession implements CaptureSession {
  needsEmail = false;
  onChange: (state: string) => void = () => {};
  onSpeaker: (name: string) => void = () => {};
  onCaption: (text: string) => void = () => {};

  private st: State = State.LOADING;
  private playlist: string | null = null;
  private lastAt = -Infinity;
  private closed = false;

  constructor(private ref: Ref, private o: { fetchPage?: FetchPage; now?: () => number } = {}) {}

  async open(): Promise<void> { await this.refresh(true); }
  async close(): Promise<void> { this.closed = true; }
  async state(): Promise<State> { await this.refresh(false); return this.st; }
  async advance(): Promise<void> { /* nothing to click */ }

  private async refresh(force: boolean): Promise<void> {
    if (this.closed) return;
    if (!force && (this.st === State.IN_MEETING || (this.o.now?.() ?? Date.now()) - this.lastAt < 10_000)) return;   // a finished file: its address doesn't change
    this.lastAt = this.o.now?.() ?? Date.now();
    const before = this.st;
    try {
      const page = await (this.o.fetchPage ?? fetchPage)(canonical(this.ref));
      let host = ""; try { host = new URL(page.url).hostname.toLowerCase(); } catch { /* keep "" */ }
      if (page.status === 404 || page.status === 410 || !HOST_RE.test(host)) this.st = State.INVALID;
      else if (page.status >= 400) { if (this.st !== State.IN_MEETING) this.st = State.LOADING; }
      else {
        const rec = recordingOf(page.body);
        if (rec) { this.playlist = playlistUrl(rec); this.st = State.IN_MEETING; }
        else this.st = State.INVALID;                       // no recording named: not an archive we can read
      }
    } catch (e) {
      log.warn(`${this.ref.host} ${this.ref.id}: ${(e as Error).message}`);
      if (this.st !== State.IN_MEETING) this.st = State.LOADING;
    }
    if (this.st !== before) this.onChange(this.st);
  }

  input(): RecorderInput {
    if (!this.playlist) throw new Error("no video to record yet");
    return {
      kind: "stream", copy: true, once: true,
      args: ["-user_agent", UA, "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "10", "-i", this.playlist],
    };
  }

  async dump(dir: string, label: string): Promise<void> {
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `${label}.isilive.json`), JSON.stringify({ state: this.st, ref: this.ref, hasPlaylist: !!this.playlist }, null, 2));
    } catch { /* a debug aid */ }
  }
}

export const isilive: Platform = {
  id: "isilive",
  label: "eScribe video",
  methods: ["stream"],
  savedLogin: false,
  match: (link) => refOf(link) !== null,
  normalize(link) {
    const r = refOf(link);
    if (!r) throw new Error("not an eScribe video link (https://pub-<city>.escribemeetings.com/Players/ISIStandAlonePlayer.aspx?Id=<meeting id>)");
    return canonical(r);
  },
  publicId: (link) => { const r = refOf(link); return r ? `${r.host.split(".")[0]} video ${r.id.slice(0, 8)}` : "?"; },
  publicUrl: (link) => { const r = refOf(link); return r ? canonical(r) : undefined; },
  isArchive: (link) => refOf(link) !== null,
  extractLink(text) {
    for (const m of text.matchAll(/https:\/\/[a-z0-9.-]+\.escribemeetings\.com\/Players\/ISIStandAlonePlayer\.aspx\?[^\s"'<>]*/gi)) {
      const r = refOf(m[0].replace(/&amp;/g, "&"));
      if (r) return canonical(r);
    }
    return undefined;
  },
  create(link: string, _o: SessionOpts): CaptureSession {
    const r = refOf(link);
    if (!r) throw new Error("not an eScribe video link");
    return new IsiLiveSession(r);
  },
};
