/** `minutes login --to <site> --code <code>`: send the session saved by a sign-in to the server (see logincodes.ts). */
import { readFileSync } from "node:fs";

/** The site's address, as one we will send a session to: https, or plain http only for this computer. */
export function uploadBase(to: string): string {
  let u: URL;
  try { u = new URL(to); } catch { throw new Error(`--to must be the site's address, like https://minutes.example.org`); }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("--to must be an https:// address (http only for localhost)");
  if (u.username || u.password) throw new Error("--to must not contain a user name or password");
  return u.origin;
}

export async function sendSignIn(to: string, code: string, file: string, fetcher: typeof fetch = fetch): Promise<{ ok: boolean; message: string }> {
  const base = uploadBase(to);
  const state = JSON.parse(readFileSync(file, "utf8"));
  const r = await fetcher(`${base}/api/sessions/upload`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, state }) });
  let body: { error?: string; label?: string; state?: string; detail?: string } = {};
  try { body = await r.json() as typeof body; } catch { /* not JSON */ }
  if (!r.ok) return { ok: false, message: body.error ?? `the server answered ${r.status}` };
  return { ok: true, message: `${body.label ?? "Sign-in"} sent: ${body.state ?? "saved"}${body.detail ? ` (${body.detail})` : ""}` };
}
