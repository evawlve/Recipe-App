/**
 * Solo-path component subtraction (s447a, R2 class C).
 *
 * After the mapper bills the HEAD of `<dish> without|minus <component>`, subtract ONE
 * fixed portion of the component from the billed panel, but only when the dish is a
 * known carrier of it (see component-table.ts). Pure: no I/O, no logger. Every micro
 * arithmetic lives here, not in the route (sodium is GRAMS everywhere; NULL STAYS NULL).
 *
 * Skip reasons, one per cause: `unmapped`, `not_in_table`, `no_carrier`,
 * `too_large_kcal`, `too_large_grams`, `qty_out_of_range`, `already_removed`
 * (s458 RM-a: the winner's own name already lacks the part), `not_in_panel` (s459 MF-a: the part's
 * carbs, fat or protein exceed the billed panel's, so the record cannot contain it). A multi-part clause may
 * partially subtract: success when >= 1 part subtracted, `partSkips` names the rest;
 * `{ skipped }` only when every part skips (the first part's reason).
 *
 * s458 RM-b: a CHAIN TOPPING (CHAIN_TOPPINGS) also passes the carrier test when the
 * WINNER's `brandName` passes `isRestaurantChain()`: a menu-item name (`McChicken`,
 * `Jumbo Jack`) does not list its toppings, and the user typing `no mayo` is the
 * evidence. Never cheese, bacon or egg (a Whopper has no cheese): those still
 * need the record's name or a carrier (the bun: s459 MF-a below). `already_removed` runs first, unchanged.
 *
 * s459 MF-a: `bun` passes the carrier test on a chain winner too, except a chain BREAD_FORM (biscuit, McMuffin, croissant),
 * and never on a winner whose name is a BUNLESS_FORM (a wrap, salad, bowl, nuggets, pocket, pizza ..., chain or not): the
 * user typing a bun removal (`no bun`, `bunless`, `lettuce wrap`, `protein style`) is the evidence that a Whopper or a
 * McDouble had one. `already_removed` also reads a bun-replacing BUILD in the winner's name (`Protein Style`,
 * `Lettuce Wrap`, `Unwich`, `Bun replaced`), so a published variant is never subtracted twice.
 */

import { words } from './trailing-quantity-fold';
import { per100gFromBilledMacros } from './resolve-payload';
import { ALIASES, COMPONENT_TABLE, resolveComponentKey } from './component-table';
import { isRestaurantChain } from './restaurant-brand-fill';

export type SkipReason =
  | 'unmapped'
  | 'not_in_table'
  | 'no_carrier'
  | 'too_large_kcal'
  | 'too_large_grams'
  | 'qty_out_of_range'
  | 'already_removed'
  | 'not_in_panel';

export type BilledNutrition = {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number | null;
  sugar: number | null;
  sodium: number | null;
};

export type Per100g = {
  kcal100: number;
  protein100: number;
  carbs100: number;
  fat100: number;
  fiber100: number | null;
  sugar100: number | null;
  sodium100: number | null;
};

export type Adjustment = {
  kind: 'removed';
  component: string;
  clause: string;
  /** whose panel was removed: always a USDA record (`fdc_<id>`), never the billed food */
  foodId: string;
  grams: number;
  nutrition: {
    calories: number; protein: number; carbs: number; fat: number;
    fiber: number; sugar: number; sodium: number;
  };
};

export type SubtractionInput = {
  nutrition: BilledNutrition;
  grams: number;
  foodName: string;
  /** The WINNER's brand (s458 RM-b); absent or null = no chain-topping carrier. */
  brandName?: string | null;
  standardSource: string;
  head: string;
  clause: string;
  parsed?: { qty?: number | null; multiplier?: number | null; unit?: string | null } | null;
};

export type SubtractionResult =
  | {
      nutrition: BilledNutrition;
      nutritionPer100g: Per100g;
      adjustments: Adjustment[];
      partSkips?: { component: string; reason: SkipReason }[];
    }
  | { skipped: SkipReason };

const COUNT_LIKE_UNITS = new Set([
  'piece', 'pieces', 'each', 'ea', 'item', 'items', 'serving', 'servings', 'whole',
]);
const LEADING_DETERMINERS = new Set(['the', 'any', 'my', 'a', 'an']);
const MAX_HEAD_QTY = 10;
const MAX_KCAL_SHARE = 0.6;
const MAX_GRAMS_SHARE = 0.6;
/** s459 MF-a: grams of rounding slack per macro before a part "does not fit" the billed panel. */
const PANEL_SLACK_G = 0.5;
/** s458 RM-b: the toppings a restaurant-chain winner carries without naming them. */
const CHAIN_TOPPINGS = new Set(['mayo', 'sour cream', 'spread', 'lettuce', 'tomato', 'onion', 'pickle']);
/** s459 MF-a: a winner of one of these forms (chain or not) has no hamburger bun to remove. */
const BUNLESS_FORM = /\b(?:wraps?|salads?|bowls?|nuggets?|tenders?|strips?|fries|fry|tacos?|burritos?|quesadillas?|wings?|bites|popcorn|soups?|shakes?|platters?|plates?|sides?|pretzels?|hash browns?|pancakes?|waffles?|pizzas?|pockets?|casseroles?|nachos|crunchwraps?|chalupas?|gorditas?|corn dogs?)\b/;
/** s459 MF-a: a chain winner on another bread carries no hamburger BUN (a non-chain carrier name, `sausage`, still does). */
const BREAD_FORM = /\b(?:bagels?|biscuits?|muffins?|mcmuffins?|mcgriddles?|croissants?|croissan'?wich(?:es)?|toast)\b/;
/** s459 MF-a: a winner whose name says the bun was replaced already lacks it. */
const BUN_BUILT_OUT = /\b(?:protein style|lettuce wrap(?:s|ped)?|lettuce wrapped|unwich|bun replaced|lettuce buns?|wrapped in lettuce)\b/;

const r1 = (x: number) => Number(x.toFixed(1));

function padded(s: string): string {
  return ` ${words(s).join(' ')} `;
}

/** Word-bounded containment of `term` (or its plural `+s`) in `text`. */
function names(text: string, term: string): boolean {
  const hay = padded(text);
  return hay.includes(` ${term} `) || hay.includes(` ${term}s `);
}

const NAME_NEG = [' no ', ' without ', ' minus ', ' w o ', ' hold the ', ' sans '];
function namesNegated(foodName: string, key: string): boolean {
  const hay = padded(foodName);
  if (key === 'bun' && BUN_BUILT_OUT.test(hay)) return true;
  const forms = [key, ...Object.keys(ALIASES).filter(a => ALIASES[a] === key)];
  return forms.some(f => NAME_NEG.some(n => hay.includes(`${n}${f} `) || hay.includes(`${n}${f}s `))
    || hay.includes(` ${f} free `) || hay.includes(` ${f}less `));
}

/** Split a removal clause into its part strings (negator and leading determiner dropped). */
function clauseParts(clause: string): string[] {
  let w = words(clause).slice(1);
  if (w.length > 0 && LEADING_DETERMINERS.has(w[0])) w = w.slice(1);
  return w.join(' ').split(/ or | nor /).map(s => s.trim()).filter(Boolean);
}

function headQtyOf(parsed: SubtractionInput['parsed']): number {
  const unit = (parsed?.unit ?? '').toLowerCase();
  if (unit !== '' && !COUNT_LIKE_UNITS.has(unit)) return 1;
  return (parsed?.qty ?? 1) * (parsed?.multiplier ?? 1);
}

export function applyComponentSubtraction(input: SubtractionInput): SubtractionResult {
  const { grams, foodName, standardSource, clause } = input;
  const chainWinner = isRestaurantChain(input.brandName ?? '');
  if (standardSource === 'ai_estimated' || !(input.nutrition.calories > 0) || !(grams > 0)) {
    return { skipped: 'unmapped' };
  }
  const headQty = headQtyOf(input.parsed);
  if (!(headQty > 0) || headQty > MAX_HEAD_QTY) return { skipped: 'qty_out_of_range' };

  const bill: BilledNutrition = { ...input.nutrition };
  const adjustments: Adjustment[] = [];
  const partSkips: { component: string; reason: SkipReason }[] = [];
  let firstSkip: SkipReason | null = null;
  const skip = (component: string, reason: SkipReason) => {
    if (firstSkip === null) firstSkip = reason;
    partSkips.push({ component, reason });
  };

  for (const part of clauseParts(clause)) {
    const key = resolveComponentKey(part);
    if (!key) { skip(part, 'not_in_table'); continue; }
    const row = COMPONENT_TABLE[key];

    const namesComponent =
      names(foodName, key) || Object.keys(ALIASES).some(a => ALIASES[a] === key && names(foodName, a));
    if (namesNegated(foodName, key)) { skip(key, 'already_removed'); continue; }
    // s459 MF-a: a bunless form (`Cheeseburger Protein Pockets`, `Pan Pizza`, a wrap) never loses a bun, chain or not.
    if (key === 'bun' && BUNLESS_FORM.test(padded(foodName))) { skip(key, 'no_carrier'); continue; }
    const namesCarrier = row.carriers.some(c => names(foodName, c))
      || (chainWinner && (CHAIN_TOPPINGS.has(key) || (key === 'bun' && !BREAD_FORM.test(padded(foodName)))));
    if (!namesComponent && !namesCarrier) { skip(key, 'no_carrier'); continue; }

    const compGrams = row.grams * headQty;
    if (compGrams > MAX_GRAMS_SHARE * grams) { skip(key, 'too_large_grams'); continue; }
    const f = compGrams / 100;
    const d = row.per100g;
    if (d.calories * f > MAX_KCAL_SHARE * bill.calories) { skip(key, 'too_large_kcal'); continue; }
    // s459 MF-a: the billed panel must be able to hold the part (a 0 g-carb `Turkey Burger` patty record has no bun to remove).
    if (d.carbs * f > bill.carbs + PANEL_SLACK_G || d.fat * f > bill.fat + PANEL_SLACK_G || d.protein * f > bill.protein + PANEL_SLACK_G) {
      skip(key, 'not_in_panel'); continue;
    }

    const sub = (billed: number, delta: number) => Math.max(0, r1(billed - delta));
    bill.calories = sub(bill.calories, d.calories * f);
    bill.protein = sub(bill.protein, d.protein * f);
    bill.carbs = sub(bill.carbs, d.carbs * f);
    bill.fat = sub(bill.fat, d.fat * f);
    if (bill.fiber != null) bill.fiber = sub(bill.fiber, d.fiber * f);
    if (bill.sugar != null) bill.sugar = sub(bill.sugar, d.sugar * f);
    if (bill.sodium != null) bill.sodium = sub(bill.sodium, d.sodium * f);

    adjustments.push({
      kind: 'removed',
      component: key,
      clause,
      foodId: `fdc_${row.fdcId}`,
      grams: compGrams,
      nutrition: {
        calories: r1(d.calories * f), protein: r1(d.protein * f), carbs: r1(d.carbs * f),
        fat: r1(d.fat * f), fiber: r1(d.fiber * f), sugar: r1(d.sugar * f), sodium: r1(d.sodium * f),
      },
    });
  }

  if (adjustments.length === 0) return { skipped: firstSkip ?? 'not_in_table' };

  const macros = per100gFromBilledMacros({
    grams, kcal: bill.calories, protein: bill.protein, carbs: bill.carbs, fat: bill.fat,
  });
  if (!macros) return { skipped: 'unmapped' };
  const micro = (v: number | null) => (v == null ? null : Math.round(((v * 100) / grams) * 100) / 100);
  return {
    nutrition: bill,
    nutritionPer100g: {
      ...macros,
      fiber100: micro(bill.fiber),
      sugar100: micro(bill.sugar),
      sodium100: micro(bill.sodium),
    },
    adjustments,
    ...(partSkips.length ? { partSkips } : {}),
  };
}
