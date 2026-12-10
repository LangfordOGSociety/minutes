/**
 * Automatic speaker names: a voice still called "Speaker N" whose sound matches a taught person (voices.ts) closely and clearly ahead of
 * everyone else is named for them, in `speaker-auto.json` (speakers.ts), apart from the names an admin typed. They are applied when
 * serving like any name, but the page marks them (a star after the name) so an admin can review: CONFIRM copies the name into
 * speaker-names.json, REJECT removes it and remembers that this name was refused for this voice (so it isn't offered again).
 *
 * The bar is higher than a suggestion's (VOICE_MATCH_MIN, 0.6): AUTO_MIN 0.8. Measured on one real meeting (voices.ts): the same person
 * scored 0.93-0.96 and different people 0.47 or less, so 0.8 sits well inside the gap. A typed name always wins, a voice that already
 * has a name from the transcriber (a Zoom participant's) is never touched, and a match that goes away (the person's samples changed)
 * takes its automatic name with it unless an admin confirmed it.
 */
import type { Matched } from "./voices.js";
import { readAuto, readNames, writeAuto } from "./speakers.js";
import { isUnnamedLabel } from "./suggestions.js";

export const AUTO_MIN = Number(process.env.VOICE_AUTO_MIN) || 0.8;

export interface AutoResult { added: string[]; changed: string[]; removed: string[] }

/** Decide the automatic names of one recording from each voice's matches, and write the file when something changed. */
export function autoName(dir: string, byLabel: Record<string, Matched>, now = new Date(), min = AUTO_MIN): AutoResult {
  const typed = readNames(dir), auto = readAuto(dir), out: AutoResult = { added: [], changed: [], removed: [] };
  for (const [label, m] of Object.entries(byLabel)) {
    if (!isUnnamedLabel(label) || typed[label]) continue;
    const best = m.suggested;
    const ok = !!best && best.score >= min && !(auto.rejected[label] ?? []).includes(best.name);
    const have = auto.names[label];
    if (ok && best) {
      if (!have) { auto.names[label] = { name: best.name, score: best.score, at: now.toISOString() }; out.added.push(label); }
      else if (have.name !== best.name || Math.abs(have.score - best.score) > 0.001) {
        auto.names[label] = { name: best.name, score: best.score, at: have.name === best.name ? have.at : now.toISOString() };
        if (have.name !== best.name) out.changed.push(label);
      }
    } else if (have) { delete auto.names[label]; out.removed.push(label); }
  }
  if (out.added.length || out.changed.length || out.removed.length) writeAuto(dir, auto);
  return out;
}

/** An admin confirms an automatic name: it becomes a typed one. Returns the name, or null when there was none. */
export function confirmAuto(dir: string, label: string): string | null {
  const auto = readAuto(dir), a = auto.names[label];
  if (!a) return null;
  delete auto.names[label];
  writeAuto(dir, auto);
  return a.name;
}

/** An admin refuses an automatic name: gone, and not offered again for this voice. Returns the name, or null when there was none. */
export function rejectAuto(dir: string, label: string): string | null {
  const auto = readAuto(dir), a = auto.names[label];
  if (!a) return null;
  delete auto.names[label];
  auto.rejected[label] = [...new Set([...(auto.rejected[label] ?? []), a.name])];
  writeAuto(dir, auto);
  return a.name;
}

