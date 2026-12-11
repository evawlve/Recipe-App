/**
 * counted-toast-escape.ts — a COUNTED `pan tostado` line neither reads nor writes the
 * cache row it shares with the bare line (s490 TOAST-KEY).
 *
 * THE DEFECT. The cache key carries no count, so `un pan tostado` and bare `pan tostado`
 * share the key `pan tostado` (and `dos panes tostados` shares `pane tostado` with bare
 * `panes tostados`). The two lines want different answers: the counted line bills a piece
 * of the packaged crisp toast on the OFF record the Spanish name wins (floor_spoon_seed,
 * 9 g a piece, s490 SNACK-FLOOR-2 in floor-spoon-seed.ts), the bare line a FatSecret
 * record's own default serving. So the first SAVING send of either line decided both:
 * live on deploy 89 (2026-12-11), the nightly sweep saved the bare line's FatSecret record
 * under `pan tostado` at 04:34 PST, and `un pan tostado` then read that row at its
 * default serving, 18 g (MappingEventLog `normalized` cache hit), where the cold pipeline
 * bills the OFF record at 9 g. The other order would move the bare line onto the OFF
 * record at the floor's 9 g.
 *
 * THE FIX, the scoop-liquid-escape.ts shape: a counted toast line escapes any cached row
 * at BOTH cache layers (it is decided cold, as it is today when the key is empty) and is
 * never written back (`save_rejected:counted_toast`), whatever row the key holds, so the
 * key only ever holds what a bare line saved. The bare line is untouched.
 * COST: the counted line is re-resolved on every send. Its Spanish normalize already runs
 * on every send (no AiNormalizeCache row for `un pan tostado`, read-only SQL 2026-12-11),
 * so the escape adds the retrieval only. Population: 29 MappingEventLog events ever, all
 * dev probes (read-only SQL 2026-12-11).
 * NOT a key fork: a count in the key forks every food and blinds the instruments that read
 * `normalizedForm` (the s459 argument, scoop-liquid-escape.ts). This forks nothing.
 * SCOPE, deliberately narrow: the whole line is one count word or digit 1-4 and the toast
 * name, the counted half of TOAST_LINE in spanish-staple-names.ts (s490 TOAST-EN). Bare
 * `pan tostado`, `una tostada`, `pan tostado con mantequilla`, `2 rebanadas de pan
 * tostado` and every English line stay out. Not trust-skippable: a human row is identity,
 * and this line is not deciding identity from the row's name.
 */

/** Telemetry class for the escape and for the suppressed save. */
export const COUNTED_TOAST_ESCAPE = 'counted_toast';

const COUNTED_TOAST_LINE = /^\s*(?:un|uno|1)\s+pan\s+tostado\s*$|^\s*(?:unos|dos|tres|cuatro|[2-4])\s+panes\s+tostados\s*$/;

const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** True when the user's whole line is a counted `pan tostado` (one count word, 1 to 4). */
export function isCountedToastLine(line: string | null | undefined): boolean {
    return typeof line === 'string' && COUNTED_TOAST_LINE.test(fold(line));
}
