/**
 * fatsecret-ids-only.ts — how a telemetry READER recognises a FatSecret row that
 * was stored as an id only, and the one sentence it prints about such rows.
 *
 * Diego, 2026-12-03: FatSecret data is stored as IDS ONLY (mobile
 * sync-docs/reports/2026-12-03_s480-fatsecret-as-ids-only-plan-and-rulings.md, row B1).
 * Once the writers follow it, a new MappingEventLog row for an `fs_` winner keeps
 * its `foodId` but carries no foodName, brandName, grams or totalKcal. A reader that
 * judges a row by its name or its bill would then go QUIET on that row: no rule can
 * fire, so the row reads as clean. This module lets each reader say so instead —
 * it counts those rows and prints the id where it would print a name.
 *
 * A reader NEVER looks the name or the panel up from FatSecret to fill the gap
 * (that would be new FatSecret calls and new stored content). The id is the label.
 *
 * Lives in src/lib/ops (not src/lib/mapping): it is read by scripts and the nightly
 * sweep only, never by the request path.
 */

/** The part of a MappingEventLog-shaped row this module reads. */
export interface IdsOnlyProbe {
    foodId?: string | null;
    foodName?: string | null;
    totalKcal?: number | null;
}

/**
 * True when the row resolved to a FatSecret record and stores neither its name nor
 * its calories. grams is NOT part of the test: a reader that needs a bill needs the
 * calories, and keeping our own gram estimate later must not make a row read as whole.
 * A row from before the ids-only writers (name and calories stored) reads false.
 */
export function isFatSecretIdsOnlyRow(row: IdsOnlyProbe): boolean {
    return typeof row.foodId === 'string'
        && row.foodId.startsWith('fs_')
        && (row.foodName == null || row.foodName === '')
        && row.totalKcal == null;
}

/** The one sentence every reader prints: `N fs_ rows not judged: no name/bill stored (FatSecret ids only)`. */
export function fsIdsOnlyNotice(n: number, what = 'rows not judged'): string {
    return `${n} fs_ ${what}: no name/bill stored (FatSecret ids only)`;
}

/** The label a reader prints for a food: its name, else its id, else the reader's own placeholder. */
export function foodLabel(foodName: string | null | undefined, foodId: string | null | undefined, placeholder = '?'): string {
    if (foodName != null && foodName !== '') return foodName;
    if (typeof foodId === 'string' && foodId.startsWith('fs_')) return foodId;
    return placeholder;
}
