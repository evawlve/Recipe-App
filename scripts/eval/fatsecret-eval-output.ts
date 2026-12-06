/**
 * fatsecret-eval-output.ts — what the golden eval WRITES about a FatSecret record.
 *
 * Diego, 2026-12-03: FatSecret data is stored as IDS ONLY (mobile
 * sync-docs/reports/2026-12-03_s480-fatsecret-as-ids-only-plan-and-rulings.md, row B1).
 * run-eval.ts writes every response it scores to disk — the results file under
 * scripts/eval/results/, its console (which the nightly sweep appends to
 * logs/flywheel-sweep.log and copies into the published flywheel report), and the
 * knownIssue baselines. For an `fs_` record those outputs keep the id and NOT its
 * name, brand, grams or calories.
 *
 * Only what is written changes. Scoring and the drift check read the live response
 * in memory, so a case passes or fails exactly as before. grams counts as FatSecret
 * content here for the same reason as in the event log (B1a, mobile s481 report):
 * on most `fs_` lines the billed weight is FatSecret's serving weight times the amount.
 *
 * Dependency-free on purpose, like run-eval.ts: no src/ import.
 */

export function isFatSecretId(id: unknown): id is string {
    return typeof id === 'string' && id.startsWith('fs_');
}

/** One label to hide and the id that replaces it. */
export type FatSecretLabel = readonly [text: string, id: string];

/**
 * The name and brand of every `fs_` record in a response list, longest first.
 * Parse items carry foodId / foodName / brandName; search hits carry id / name / brand.
 */
export function fatSecretLabels(records: unknown): FatSecretLabel[] {
    const out = new Map<string, string>();
    for (const r of Array.isArray(records) ? records : []) {
        if (r == null || typeof r !== 'object') continue;
        const rec = r as Record<string, unknown>;
        const id = rec.foodId ?? rec.id;
        if (!isFatSecretId(id)) continue;
        for (const s of [rec.foodName, rec.name, rec.brandName, rec.brand]) {
            if (typeof s === 'string' && s.trim() !== '' && !out.has(s)) out.set(s, id);
        }
    }
    return [...out].sort((a, b) => b[0].length - a[0].length);
}

/** Number readouts our own code produces, never a FatSecret value. */
const OUR_NUMBERS = new Set(['conf', 'confidence']);
const NUMBER_READOUT = /\b([A-Za-z][\w.]*)=(-?\d+(?:\.\d+)?(?:e[-+]?\d+)?|null|undefined|NaN)/g;

/** The text that replaces a FatSecret number in a written line. */
export const IDS_ONLY_VALUE = '(fs_ ids only)';

/**
 * A detail line as it may be written. Every quoted FatSecret name or bracketed brand
 * becomes its id; when the response held any `fs_` record, every `key=<number>`
 * readout except our own confidence becomes `key=(fs_ ids only)`. A line about a
 * response with no `fs_` record is returned unchanged.
 */
export function redactFatSecretDetail(detail: string, labels: readonly FatSecretLabel[]): string {
    if (labels.length === 0) return detail;
    let t = detail;
    for (const [text, id] of labels) {
        t = t.split(`"${text}"`).join(`"${id}"`).split(`[${text}]`).join(`[${id}]`);
    }
    return t.replace(NUMBER_READOUT, (whole, key: string) =>
        OUR_NUMBERS.has(key) ? whole : `${key}=${IDS_ONLY_VALUE}`);
}

/** The fields of a recorded observation this module rewrites. */
export interface ObservedLike {
    foodId?: string | null;
    foodName?: string | null;
    grams?: number | null;
    kcal?: number | null;
    kcal100?: number | null;
}

/** An observation as it may be written: an `fs_` record keeps its id, never its name, grams or calories. */
export function redactFatSecretObserved<T extends ObservedLike>(o: T): T;
export function redactFatSecretObserved<T extends ObservedLike>(o: T | undefined): T | undefined;
export function redactFatSecretObserved<T extends ObservedLike>(o: T | undefined): T | undefined {
    if (!o || !isFatSecretId(o.foodId)) return o;
    const out = { ...o, foodName: null };
    if ('grams' in o) out.grams = null;
    if ('kcal' in o) out.kcal = null;
    if ('kcal100' in o) out.kcal100 = null;
    return out;
}

/** The one sentence a reader prints about `fs_` values it cannot compare. */
export function fsNotComparedNotice(n: number, fields: string): string {
    return `${n} fs_ case(s): ${fields} not compared: FatSecret ids only (no name, grams or calories written)`;
}

/**
 * Whether a numeric field of two written observations can be compared. False when
 * either side is an `fs_` record with the value absent: the value was not written,
 * so "null -> 120" is not a move.
 */
export function fsValueComparable(
    a: ObservedLike | undefined, b: ObservedLike | undefined, f: 'grams' | 'kcal' | 'kcal100',
): boolean {
    const absent = (o: ObservedLike | undefined) => !!o && isFatSecretId(o.foodId) && o[f] == null;
    return !absent(a) && !absent(b);
}
