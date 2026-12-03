/**
 * One-time codes for handing a saved sign-in to the server without moving a file by hand: an admin asks for a code on the Sign-ins tab and
 * runs `minutes login --platform teams --to <site> --code XXXX-XXXX` on a computer with a screen; after signing in there, the command posts
 * the saved session straight to the server. A code is for one sign-in, lasts ten minutes and works once; only its hash is kept, in memory
 * (a restart cancels them). The code is the only credential of that request, so it is long enough to resist guessing and the route limits
 * wrong guesses per client address.
 */
import { createHash, randomInt } from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no 0/O or 1/I
const TTL_MS = 10 * 60_000;
const MAX_OUTSTANDING = 20;

const norm = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
const hash = (code: string) => createHash("sha256").update(norm(code)).digest("hex");

export class LoginCodes {
  private codes = new Map<string, { kind: string; expires: number }>();

  /** A new code for one sign-in ("zoom", "teams"), as XXXX-XXXX-XXXX (about 60 bits). */
  issue(kind: string, now = Date.now()): { code: string; expiresAt: string } {
    this.sweep(now);
    while (this.codes.size >= MAX_OUTSTANDING) this.codes.delete(this.codes.keys().next().value!);
    const raw = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    this.codes.set(hash(raw), { kind, expires: now + TTL_MS });
    return { code: `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`, expiresAt: new Date(now + TTL_MS).toISOString() };
  }

  /** Which sign-in a code is for, without using it up; null if it is wrong or has expired. */
  peek(code: string, now = Date.now()): string | null {
    const c = this.codes.get(hash(code));
    if (!c) return null;
    if (c.expires <= now) { this.codes.delete(hash(code)); return null; }
    return c.kind;
  }

  /** Use it up (after what it was for succeeded). */
  burn(code: string): void { this.codes.delete(hash(code)); }

  private sweep(now: number): void { for (const [k, c] of this.codes) if (c.expires <= now) this.codes.delete(k); }
}
