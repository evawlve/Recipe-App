/**
 * Suggest's own allowance per account. It must never spend the person's food-log allowance, so it does not touch
 * `NlpRequestLog` (that table IS the parse route's count) or anything else in the database.
 *
 * From the parse route's limiter (`parse-rate-limit.ts`) it reuses the in-flight slots, under its own key, so two open
 * suggestions cannot block a food log either. The minute and day windows are the same rule, RESERVE before the paid work,
 * kept in memory: exact on the box, which runs one process; a restart forgets them, and a second instance would double
 * them. That is the price of "no table" for a button that costs about a hundredth of a cent. There is no refund: a tap
 * that found no provider still counts, so "Try again" cannot hammer one that is down.
 *
 * Constants, not env: a new literal env read needs `.env.example`, and nobody has asked to tune these.
 */
import { acquireInflight, releaseInflight } from './parse-rate-limit';

export const SUGGEST_PER_MINUTE = 6;
export const SUGGEST_PER_DAY = 40;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Past this many accounts the idle ones are swept, so the map cannot grow without end. */
const SWEEP_AT_USERS = 1_000;

const takenBy = new Map<string, number[]>();
const slotKey = (userId: string): string => `suggest:${userId}`;

export type SuggestSlot = { ok: true; release: () => void } | { ok: false; over: 'inflight' | 'minute' | 'day' };

/** Synchronous from the first read to the write, so parallel requests cannot all read the same count. */
export function takeSuggestSlot(userId: string, now: number = Date.now()): SuggestSlot {
  const taken = (takenBy.get(userId) ?? []).filter((at) => now - at < DAY_MS);
  if (taken.length >= SUGGEST_PER_DAY) return { ok: false, over: 'day' };
  if (taken.filter((at) => now - at < MINUTE_MS).length >= SUGGEST_PER_MINUTE) return { ok: false, over: 'minute' };
  if (!acquireInflight(slotKey(userId))) return { ok: false, over: 'inflight' };
  if (takenBy.size >= SWEEP_AT_USERS) {
    for (const [id, times] of takenBy) if (now - times[times.length - 1] >= DAY_MS) takenBy.delete(id);
  }
  takenBy.set(userId, [...taken, now]);
  let held = true;
  return { ok: true, release: () => { if (held) { held = false; releaseInflight(slotKey(userId)); } } };
}

/** Tests only. */
export function _resetSuggestLimitForTests(): void {
  takenBy.clear();
}
