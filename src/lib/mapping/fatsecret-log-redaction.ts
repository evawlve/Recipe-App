/**
 * FatSecret is IDS ONLY in our telemetry (s481 B1 LOG-IDS).
 *
 * Diego's ruling, 2026-12-03: whatever FatSecret answers about the 24-hour storage term,
 * we keep FatSecret foods as ids only and look them up by id when shown. The telemetry
 * sinks were the first place that ruling applies, because they write on every parse:
 * `MappingEventLog` rows (the parse route) and the `logs/mapping-analysis-*.json` +
 * `logs/mapping-summary-*.txt` corpora (`logMappingAnalysis()` in mapping-logger.ts).
 *
 * What stays: the id (`fs_<food_id>`), the source, the line the user typed, our own
 * scores, confidences, tiers and funnel classes. What goes, for an `fs_` record only:
 * its name, its brand, its serving texts, its grams and its calories and macros.
 * A name is looked up by id when a person reads a report; nothing here stores it.
 *
 * NEW WRITES ONLY. Rows and files written before this change are untouched: stripping
 * or deleting stored content waits for FatSecret's answer and the day-total question
 * (s480 plan, Stage 4), each by Diego's word.
 *
 * Open Food Facts (`off_`), USDA (`fdc_`), our own estimates and chain rows are stored
 * whole, as before.
 */

/**
 * What a stored free-text field says instead of its text when the text is about an
 * `fs_` record (s481 B1a-VERDICTS): the model's verdict reason, an estimate's notes.
 * Text that judges or describes a FatSecret food quotes its name and numbers, so it is
 * replaced whole, never edited piecewise. The scripts' outputs use the same words.
 */
export const FS_IDS_ONLY_TEXT = '(fs_ ids only)';

/** True for a FatSecret record id (`fs_<food_id>`), the only prefix this module redacts. */
export function isFatSecretId(id: unknown): id is string {
    return typeof id === 'string' && id.startsWith('fs_');
}

/** The `MappingEventLog` columns that carry a record's content. */
export interface EventRowContent {
    foodId: string | null;
    foodName: string | null;
    brandName: string | null;
    grams: number | null;
    totalKcal: number | null;
}

/**
 * One telemetry row, with a FatSecret record's content removed. Any other row is
 * returned as the same object. `grams` goes too: on most FatSecret rows it is the
 * amount times FatSecret's own serving weight, and `rawLine` is kept beside it, so
 * that weight could be divided back out (s480 plan section C3: a serving's weight is
 * not kept). A weight the user typed goes as well: one rule for every `fs_` row.
 */
export function redactFatSecretEventRow<T extends EventRowContent>(row: T): T {
    if (!isFatSecretId(row.foodId)) return row;
    return { ...row, foodName: null, brandName: null, grams: null, totalKcal: null };
}
