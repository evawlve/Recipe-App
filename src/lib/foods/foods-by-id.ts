/**
 * Foods by id: the work behind GET /api/foods/by-id (s480 FOODS-BY-ID).
 *
 * Answers "what is this food today?" for up to 20 ids at once. Saved picks are its first caller.
 * FatSecret content is to be stored as ids only (Diego, 2026-12-03), so the diary, History and
 * saved meals will read through here too: people wait on it, and one screen asks several times.
 *
 * WHY NOT GET /api/foods/[id]: it reads only AiGeneratedFood and the legacy seeded Food table, so
 * every `off_` / `fs_` / `fdc_` id the app holds is a 404 there.
 *
 * FATSECRET IS ALWAYS ASKED LIVE, and nothing here reads or writes FatSecretFood. Their terms let
 * us keep only ids beyond 24 hours, and the stored row has no refresh of its own (the TODO in
 * build-fatsecret-result.ts). The answer goes to the caller and is not kept. When
 * FatSecret cannot answer, the id reads `unavailable` and the caller keeps its own copy: an old
 * row of ours would be no fresher than that copy. The other providers are read from our tables by
 * resolveFoodDetails(), which only reads. So this module has NO write site, and `nosave=1` has
 * nothing to suppress.
 */
import { logger } from '../logger';
import { FATSECRET_ENABLED } from '../mapping/config';
import {
  FatSecretAuthError,
  FatSecretClient,
  FatSecretError,
  FatSecretRateLimitError,
  type FatSecretFoodDetails,
  type FatSecretServing,
} from '../mapping/client';
import { toUnifiedCandidate } from '../mapping/fatsecret-lane';
import { recoverMacroOnlyServing } from '../mapping/fs-serving-macros';
import { isSyntheticGramsTier, portionProvenanceForTier, type PortionProvenance } from '../mapping/serving-ai-tiers';
import { resolveFoodDetails } from '../nlp/resolve-payload';
import { displayFdcName } from '../search/display-fdc-name';
import { displayServingLabel } from '../units/serving-display-label';

export const MAX_FOOD_IDS = 20;
/** The longest id in use is an AiGeneratedFood cuid (25); `off_` plus an 18-digit barcode is 22. */
export const MAX_FOOD_ID_CHARS = 64;

/**
 * What the caller should do with its own copy:
 *  - `ok`           replace it with `food`.
 *  - `not_found`    the id is one of ours and the food is gone. Keep the copy and say so.
 *  - `unavailable`  no answer we can stand behind today. Keep the copy, ask again another day.
 *  - `unsupported`  not an id this server can look up. Keep the copy; asking again does not help.
 */
export type FoodByIdStatus = 'ok' | 'not_found' | 'unavailable' | 'unsupported';

/** A /api/foods/search corpus row minus `confidence`, which grades a match to a query. */
export interface FoodByIdRow {
  id: string;
  name: string;
  brand: string | null;
  /** Raw provider string. The ROUTE passes it through toClientSource(); never ship it as is. */
  source: string;
  verification: 'verified' | 'unverified';
  kcal100: number;
  protein100: number;
  carbs100: number;
  fat100: number;
  /** Grams per 100 g, sodium included. null = the record does not declare it, never 0. */
  fiber100: number | null;
  sugar100: number | null;
  sodium100: number | null;
  /**
   * The record's own lead serving is first, as on the search wire. `servingId` is FatSecret's
   * serving_id, which may be kept for good where a label and a weight may not; search does not send
   * it. Unique within its food only, so a stored amount is (food id, servingId, quantity). Absent
   * on the other providers and on a serving FatSecret gave no id.
   */
  servingOptions: Array<{ label: string; grams: number; servingId?: string }>;
  portionEstimated?: true;
  portionProvenance?: PortionProvenance;
}

/**
 * `fetchedAt` is on FatSecret foods only: the server's UTC time, taken just before FatSecret was
 * asked, so it is never younger than the content. Whoever keeps the content counts its 24 hours
 * from here, never from when they got it from us: server memory, phone and diary row each adding
 * their own day would be three days. On the wire from the start, so that a short memory in front
 * of getFood() can be added without a wire change (it must then keep its record's own time).
 */
export type FoodByIdResult =
  | { id: string; status: 'ok'; food: FoodByIdRow; fetchedAt?: string }
  | { id: string; status: Exclude<FoodByIdStatus, 'ok'> };

type FoodIdKind = 'fdc' | 'off' | 'fs' | 'ai';

/**
 * null = not an id this can look up: `water_default` (the mapper's zero-calorie answer, no record
 * behind it), a legacy `seed_*`, a bare number, an unknown prefix. The default arm of
 * resolveFoodDetails() would look any of those up as an AI estimate. Chain-published menus have no
 * id on any wire yet; the lane that gives them one adds its kind here (no source mark: decision D3).
 */
export function foodIdKind(id: string): FoodIdKind | null {
  if (id.length > MAX_FOOD_ID_CHARS) return null;
  if (/^fdc_\d{1,9}$/.test(id)) return 'fdc';
  if (/^off_[A-Za-z0-9-]+$/.test(id)) return 'off';
  if (/^fs_\d{1,20}$/.test(id)) return 'fs';
  if (/^c[a-z0-9]{24}$/.test(id)) return 'ai'; // AiGeneratedFood.id, a Prisma cuid
  return null;
}

/**
 * The `ids` parameter: comma separated, blanks dropped, repeats answered once, first-seen order
 * kept. A bad id is NOT refused here, it is answered `unsupported` in its own slot.
 */
export function parseFoodIds(raw: string | null): { ids: string[] } | { error: string } {
  const value = raw ?? '';
  if (value.length > MAX_FOOD_IDS * (MAX_FOOD_ID_CHARS + 1)) return { error: 'ids is too long' };
  const ids = [...new Set(value.split(',').map(id => id.trim()).filter(Boolean))];
  if (ids.length === 0) return { error: 'ids query parameter is required' };
  if (ids.length > MAX_FOOD_IDS) return { error: `ids takes at most ${MAX_FOOD_IDS} foods at a time` };
  return { ids };
}

/** Open Food Facts, USDA and AI estimates: our own tables, through the resolver the barcode route uses. */
async function resolveStored(id: string, kind: FoodIdKind): Promise<FoodByIdResult> {
  const d = await resolveFoodDetails(id);
  // Resolved-ness is judged on the NAME, never on the numbers: water really is 0 / 0 / 0 / 0.
  if (!d.name) return { id, status: 'not_found' };
  const label = kind === 'off' ? displayServingLabel : (s: string) => s;
  return {
    id,
    status: 'ok',
    food: {
      id,
      name: kind === 'fdc' ? displayFdcName(d.name) : d.name,
      brand: d.brandName,
      source: d.source,
      verification: kind === 'fdc' ? 'verified' : 'unverified',
      ...d.nutritionPer100g,
      servingOptions: [...d.servingOptions]
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault)) // stable: only the default moves
        .map(o => ({ label: label(o.label), grams: o.grams })),
    },
  };
}

/** The search route's own reading of a FatSecret candidate; route.search-parity.test.ts holds the two together. */
function fatSecretRow(id: string, food: FatSecretFoodDetails): FoodByIdRow | null {
  const c = toUnifiedCandidate(food, 0, food.name);
  const idOf = (s?: FatSecretServing) => (s?.id ? { servingId: s.id } : {});
  // One serving at a time through the lane's own label and weight rule, so each row keeps its id.
  const own = food.servings.flatMap(s => {
    const [row] = toUnifiedCandidate({ ...food, servings: [s] }, 0, food.name).servings ?? [];
    return row?.grams == null ? [] : [{ label: row.description, grams: row.grams, ...idOf(s) }];
  });
  // A chain's "1 serving" record: macros, no weight. The figures and the flag ship as a pair.
  const recovered = !c.nutrition && own.length === 0 ? recoverMacroOnlyServing(food.servings) : null;
  const macros = c.nutrition ?? recovered?.per100;
  if (!macros) return null; // no calories anywhere on the record: never manufacture a zero
  const micros = recovered?.per100 ?? c.rawData.nutrientsPer100g ?? {};
  const provenance = recovered ? portionProvenanceForTier(recovered.tier) : undefined;
  return {
    id,
    name: c.name,
    brand: c.brandName ?? null,
    source: 'fatsecret',
    verification: 'unverified',
    kcal100: macros.kcal,
    protein100: macros.protein,
    carbs100: macros.carbs,
    fat100: macros.fat,
    fiber100: micros.fiber ?? null,
    sugar100: micros.sugars ?? null,
    sodium100: micros.sodium ?? null,
    servingOptions: recovered
      ? [{ label: recovered.label, grams: recovered.grams ?? 100, ...idOf(food.servings.find(s => recoverMacroOnlyServing([s]))) }]
      : own.length > 0 ? own : [{ label: '100 g', grams: 100 }],
    ...(recovered && isSyntheticGramsTier(recovered.tier) ? { portionEstimated: true as const } : {}),
    ...(provenance ? { portionProvenance: provenance } : {}),
  };
}

// One client for the process: the OAuth token is cached per instance (see barcode.ts).
let client: Pick<FatSecretClient, 'getFood'> | undefined;

/** Test seam: inject a client, or pass undefined to reset the singleton. */
export function __setFoodsByIdClientForTests(c: Pick<FatSecretClient, 'getFood'> | undefined): void {
  client = c;
}

const FATSECRET_CONCURRENCY = 5;
/** Failures of the SERVICE in one request before the rest of its ids stop asking. */
const FATSECRET_MAX_FAILURES = 3;
/**
 * The longest a request waits for FatSecret; what has not answered by then is `unavailable`. The
 * client's own 2.5 s covers one call up to its headers, so four slow rounds, a token round trip or
 * a stalled body would otherwise hold a screen, and one of the user's slots, for far longer.
 */
export const FATSECRET_DEADLINE_MS = 4000;

/** FatSecret answers an application error as HTTP 200 with `{ error: { code, message } }`. 106 = invalid ID. */
function fatSecretErrorCode(err: unknown): number | null {
  const code = err instanceof FatSecretError ? Number(err.responseBody?.error?.code) : NaN;
  return Number.isFinite(code) ? code : null;
}

async function resolveFatSecret(ids: string[]): Promise<FoodByIdResult[]> {
  const results: FoodByIdResult[] = ids.map(id => ({ id, status: 'unavailable' }));
  if (!FATSECRET_ENABLED || ids.length === 0) return results;
  const api = (client ??= new FatSecretClient());
  let failures = 0;
  let next = 0;

  const worker = async () => {
    while (next < ids.length && failures < FATSECRET_MAX_FAILURES) {
      const i = next++;
      const id = ids[i];
      const fetchedAt = new Date().toISOString();
      try {
        const food = await api.getFood(id.slice('fs_'.length));
        // No food in a 200, or a record with no calories: stays `unavailable`. "Gone" is said only
        // on FatSecret's own word for it, below.
        const row = food && fatSecretRow(id, food);
        if (row) results[i] = { id, status: 'ok', food: row, fetchedAt };
      } catch (err) {
        const code = fatSecretErrorCode(err);
        // Never on a bare HTTP 404: that is about the endpoint, and would call every food gone.
        if (code === 106) {
          results[i] = { id, status: 'not_found' };
          continue;
        }
        // 1xx = something about THIS id. HTTP 429 or a refused token = every id, so stop now.
        // Anything else (timeout, network, 4xx, 5xx, FatSecret's own codes below 100) may be
        // either: a few of them stop the request.
        if (err instanceof FatSecretRateLimitError || err instanceof FatSecretAuthError) failures = FATSECRET_MAX_FAILURES;
        else if (code == null || code < 100 || code > 199) failures += 1;
        logger.warn('foods_by_id.fatsecret_failed', { id, name: (err as Error).name, message: (err as Error).message });
      }
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>(resolve => {
    timer = setTimeout(() => {
      failures = FATSECRET_MAX_FAILURES; // no worker starts another id
      logger.warn('foods_by_id.fatsecret_deadline', { asked: ids.length });
      resolve();
    }, FATSECRET_DEADLINE_MS);
  });
  await Promise.race([Promise.all(Array.from({ length: FATSECRET_CONCURRENCY }, worker)), deadline]);
  clearTimeout(timer);
  return results;
}

/** One result per id, in the order asked. Never throws: a failure belongs to its own id. */
export async function resolveFoodsById(ids: string[]): Promise<FoodByIdResult[]> {
  const fsIds = ids.filter(id => foodIdKind(id) === 'fs');
  const fromFatSecret = resolveFatSecret(fsIds);
  return Promise.all(
    ids.map(async (id): Promise<FoodByIdResult> => {
      const kind = foodIdKind(id);
      if (kind === null) return { id, status: 'unsupported' };
      if (kind === 'fs') return (await fromFatSecret)[fsIds.indexOf(id)];
      try {
        return await resolveStored(id, kind);
      } catch (err) {
        logger.warn('foods_by_id.lookup_failed', { id, message: (err as Error).message });
        return { id, status: 'unavailable' };
      }
    }),
  );
}

// ============================================================
// Rate limit, per signed-in user, on this route's OWN counter. Sized for READING, not for Magic
// Log's paid work (10 a minute, 100 a day):
//  - a minute: stepping through past days at one every 2 s is 30 days; a day of 21 to 40 foods is
//    two requests -> 60.
//  - a day: a year of the diary (365 days x 2 = 730) + 1,000 History rows (50) + 50 saved meals
//    (50) + refreshes after a day away (100) = 930, twice over for a second phone -> 2,000.
//  - at once: the day on screen, the one fetched ahead and one the user has already flicked past
//    (a phone that stops listening does not stop the request) -> 3.
// The daily number is generous on purpose: a refusal is a diary without numbers until tomorrow.
// The most one user can cost: 60 x 20 = 1,200 FatSecret calls a minute, 40,000 a day, 3 x 5 = 15
// at the same moment. 2,000 timestamps are about 16 KB a user, dropped a day after the last one.
//
// In memory on purpose. NlpRequestLog counts by user with no route column, so a row per read would
// spend the user's Magic Log allowance; parse's in-flight map is shared with Magic Log the same
// way. Exact on the box (one process); a restart forgets the day.
// ============================================================

export const FOODS_BY_ID_PER_MINUTE = 60;
export const FOODS_BY_ID_PER_DAY = 2000;
export const FOODS_BY_ID_RUNNING = 3;

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const takenAt = new Map<string, number[]>();
const running = new Map<string, number>();

/** null = go ahead, and call releaseFoodsById() when done. A refused request is not counted. */
export function takeFoodsById(userId: string, now: number = Date.now()): 'busy' | 'minute' | 'day' | null {
  const held = running.get(userId) ?? 0;
  if (held >= FOODS_BY_ID_RUNNING) return 'busy';
  for (const [user, times] of takenAt) {
    if (times[times.length - 1] <= now - DAY_MS) takenAt.delete(user);
  }
  const day = (takenAt.get(userId) ?? []).filter(t => t > now - DAY_MS);
  if (day.filter(t => t > now - MINUTE_MS).length >= FOODS_BY_ID_PER_MINUTE) return 'minute';
  if (day.length >= FOODS_BY_ID_PER_DAY) return 'day';
  takenAt.set(userId, [...day, now]);
  running.set(userId, held + 1);
  return null;
}

export function releaseFoodsById(userId: string): void {
  const held = running.get(userId) ?? 0;
  if (held <= 1) running.delete(userId);
  else running.set(userId, held - 1);
}

/** Tests only. */
export function _resetFoodsByIdLimitForTests(): void {
  takenAt.clear();
  running.clear();
}
