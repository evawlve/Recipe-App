/**
 * IHOP (US), items and their default COMPONENTS: the Nutritionix public file that IHOP's own nutrition calculator
 * renders (https://cm.ihop.com/en/nutrition/calculator embeds it; www.ihop.com/en/nutrition answers 403 to a script),
 * one gzipped JSON, https://nix-vue-inm.s3.amazonaws.com/restaurant/ihop/data/menu-latest.json.gz. The Taco John's
 * adapter's rules, unchanged except R3's Family Feasts (mobile repo s481 seat-chains, 2026-12-05).
 *
 * Rules this adapter applies:
 *  R1 Provenance: the file is the one IHOP's own calculator renders (D1 names IHOP among the Nutritionix chains).
 *  R2 One source, no sourceDate; generatedAt is the file's own `generatedAt`, date part (else throw).
 *  R3 Keep `isActive === 1 && defaultModifiers.length > 0 && !isPreview` (no category is previewOnly 1 today; a value
 *     other than 0 or 1 throws). The category "Family Feasts" is left out (3 platters that serve a family; one carries a
 *     default of quantity 4, which defaultParts() refuses), as Applebee's catering is; not exactly one category of that
 *     name throws, so a rename fails loudly.
 *  R4 The panel is in the `calculated*` fields ONLY (every base field is 0), each through `fdaRound`. addedSugarG and
 *     servingG are null on every row.
 *  R5 A "less than" band rounds to null (lib/fda-round.ts).
 *  R6 Key "ihop-" + slugify(cleanName); variant null; aliases empty; NO identical-panel collapse; a duplicate key
 *     throws. No atwaterExempt and no SOURCE_ERRORS (0 Atwater failures on this file).
 *  R7 Spot checks, FULL label, typed by hand from the prep seat's reading of the file (a parse check).
 *  R8 Each kept item's `defaultModifiers` become its parts and each modifier used as a default becomes ONE component,
 *     key "ihop-" + slugify(cleanName) (its own namespace: 42 share a slug with an item), through lib/nutritionix.ts
 *     `defaultParts()`, unchanged.
 *  R9 A plate printed WITHOUT the guest's pick is left out (s481 IHOP-PICK-PLATES): its template carries a group the
 *     guest picks from (user-changeable, displayName "Egg Choice", "Meat Choice..." or "Pancake Choice...") and no
 *     default of the item fills it, the file's empty placeholder (a modifier marked `zeroNutrition: 1`, "*Egg Choice",
 *     "*Pancake Choice") not counting. Such a panel bills the plate minus its eggs, meat or pancakes ("Quick 2-Egg
 *     Breakfast" 220 kcal is the hash browns; "World Famous Pancake Flight" 0), so a line naming one falls through to
 *     the normal lookup, as the Family Feasts do. Kept when its own description says the pick is an add-on ("has the
 *     option of adding": Avocado Toast). An item naming a template the file lacks throws. "Chicken Choice" is a pick
 *     the same way (s481 IHOP-CHICKEN-PICK): Classic Chicken Sandwich and Chopped Chicken Salad are printed without
 *     their chicken.
 * R10 A rename fails loudly (s481 IHOP-PICK-GUARD): in a file with templates, a PICK_WORDS word that names no
 *     user-changeable group throws, naming the missing group, and so does a file with no placeholder (no modifier
 *     marked `zeroNutrition: 1`). Without it, renaming "Chicken Choice" alone re-admits its plates with no error.
 *     Two structural checks catch ONE group renamed among several of a kind (s481 IHOP-PICK-GUARD-2): a group that
 *     holds a placeholder must be a user-changeable pick group, and a modifier named "*<word> Choice" must keep
 *     `zeroNutrition: 1`; each throws naming the group or the modifier. On the 2026-12-05 file a single rename they
 *     do not catch (a group with no placeholder) re-admits at most 1 plate. A plate KEPT although one of its defaults
 *     is a placeholder throws too, naming the plate, the placeholder and the group of its template holding it, or none
 *     (s481 IHOP-PICK-GUARD-3): an egg or pancake group deleted, or dropped from a plate's template, re-admitted up to
 *     10 plates on that file. R9's add-on plates are exempt: the file marks an add-on only in its description (Avocado
 *     Toast's group, template and defaults are shaped like a plate's).
 * Nothing imports the menu file.
 */
import type { ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { fdaRound } from '../lib/fda-round';
import { NIX_FIELDS, defaultParts } from '../lib/nutritionix';
import type { NixLink, NixModifier } from '../lib/nutritionix';
import { decodeEntities, panelOf, slugify } from '../lib/text';

const SOURCE = 'menu';
/** Platters that serve a family (one carries a default of quantity 4, which defaultParts() refuses): left out, as Applebee's catering is. */
const FAMILY_CATEGORY = 'Family Feasts';
const WHERE = 'https://cm.ihop.com/en/nutrition/calculator';
/** R9: the groups a guest picks the plate's eggs, meat, pancakes or chicken from (by the file's displayName). */
const PICK_WORDS = ['Egg', 'Meat', 'Pancake', 'Chicken'] as const;
const PICK_GROUP = new RegExp(`^(${PICK_WORDS.join('|')}) Choice\\b`);
/** R10: the file's empty placeholder for a pick ("*Egg Choice", "*Pancake Choice"), by its modifier name. */
const PLACEHOLDER_NAME = new RegExp(`^\\*(${PICK_WORDS.join('|')}) Choice\\b`);
/** R9: the plate's own description says the pick is an add-on, so the plate is whole without it. */
const PICK_IS_ADD_ON = /\bhas the option of adding\b/i;

type NixItem = {
  id: number | string;
  name: string;
  isActive: number;
  categoryId: number | string;
  templateId?: number | string | null;
  description?: string | null;
  defaultModifiers?: NixLink[];
  nutrition?: Record<string, number | null>;
};
type NixCategory = { id: number | string; name: string; previewOnly?: unknown };
type NixRef = { id: number | string };
type NixGroup = { id: number | string; displayName?: string; disallowUserChange?: unknown; modifiers?: NixRef[] };
type NixTemplate = { id: number | string; groups?: NixRef[] };
type NixFile = {
  generatedAt?: string;
  categories?: NixCategory[];
  items?: NixItem[];
  modifiers?: Array<NixModifier & { zeroNutrition?: unknown }>;
  groups?: NixGroup[];
  templates?: NixTemplate[];
};

function cleanName(raw: string): string {
  return decodeEntities(raw).replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
}

function readFile(body: string): NixFile {
  let data: NixFile;
  try {
    data = JSON.parse(body) as NixFile;
  } catch (e) {
    throw new Error(`ihop-us: body is not JSON (${(e as Error).message})`);
  }
  if (!data || !Array.isArray(data.items)) throw new Error('ihop-us: no items array');
  if (!Array.isArray(data.categories)) throw new Error('ihop-us: no categories array');
  return data;
}

/** R9: true when the item is printed without the guest's egg, meat or pancake pick. */
function pickLeftEmpty(data: NixFile): (i: NixItem) => boolean {
  const placeholder = new Set((data.modifiers ?? []).filter((m) => m.zeroNutrition === 1).map((m) => String(m.id)));
  const picks = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const g of data.groups ?? []) {
    const word = PICK_GROUP.exec(g.displayName ?? '')?.[1];
    if (g.disallowUserChange === 0 && word !== undefined) {
      picks.set(String(g.id), (g.modifiers ?? []).map((m) => String(m.id)));
      seen.add(word);
    }
  }
  const templates = new Map((data.templates ?? []).map((t) => [String(t.id), t]));
  if (templates.size > 0) {
    const missing = PICK_WORDS.filter((w) => !seen.has(w)).map((w) => `${w} Choice`);
    if (missing.length > 0) throw new Error(`ihop-us: no user-changeable ${missing.join(', ')} group (R10: renamed or gone)`);
    if (placeholder.size === 0) throw new Error('ihop-us: no placeholder modifier (zeroNutrition 1) in the file (R10)');
    for (const m of data.modifiers ?? []) {
      if (PLACEHOLDER_NAME.test(m.name ?? '') && m.zeroNutrition !== 1) throw new Error(`ihop-us: placeholder "${m.name}" lost zeroNutrition 1 (R10)`);
    }
    for (const g of data.groups ?? []) {
      if (picks.has(String(g.id)) || !(g.modifiers ?? []).some((m) => placeholder.has(String(m.id)))) continue;
      throw new Error(`ihop-us: group ${g.id} "${g.displayName ?? ''}" holds a placeholder but is no pick group (R10)`);
    }
  }
  const names = new Map((data.modifiers ?? []).map((m) => [String(m.id), m.name ?? '']));
  const members = new Map((data.groups ?? []).map((g) => [String(g.id), (g.modifiers ?? []).map((m) => String(m.id))]));
  return (i) => {
    const t = i.templateId === undefined || i.templateId === null ? undefined : templates.get(String(i.templateId));
    if (i.templateId !== undefined && i.templateId !== null && !t) throw new Error(`ihop-us: ${i.name} names template ${i.templateId}, not in templates`);
    if (PICK_IS_ADD_ON.test(i.description ?? '')) return false;
    const defaults = (i.defaultModifiers ?? []).map((l) => String(l.id));
    const filled = new Set(defaults.filter((id) => !placeholder.has(id)));
    const left = (t?.groups ?? []).some((g) => {
      const pick = picks.get(String(g.id));
      return pick !== undefined && !pick.some((id) => filled.has(id));
    });
    const blank = defaults.find((id) => placeholder.has(id));
    if (!left && blank !== undefined) {
      const holders = (t?.groups ?? []).map((g) => String(g.id)).filter((id) => (members.get(id) ?? []).includes(blank));
      const held = holders.length > 0 ? `group ${holders.join(', ')}` : 'no group';
      throw new Error(`ihop-us: kept plate "${i.name}" defaults to the placeholder "${names.get(blank) ?? blank}" and its template ${i.templateId ?? 'none'} has ${held} holding it (R10)`);
    }
    return left;
  };
}

const adapter: ChainAdapter = {
  chain: 'ihop-us',
  chainName: "IHOP",
  country: 'US',
  route: 'nutritionix',
  sources: [{ id: SOURCE, kind: 'nutritionix', url: 'https://nix-vue-inm.s3.amazonaws.com/restaurant/ihop/data/menu-latest.json.gz', landingUrl: 'https://cm.ihop.com/en/nutrition/calculator', file: 'menu-latest.json' }],
  generatedAt(_id, body) {
    const g = readFile(body).generatedAt;
    if (typeof g !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(g)) throw new Error(`ihop-us: generatedAt "${g}" is not a date`);
    return g.slice(0, 10);
  },
  parse(bodies) {
    const data = readFile(bodies[SOURCE]);
    const preview = new Map<string, boolean>();
    for (const c of data.categories ?? []) {
      if (c.previewOnly !== 0 && c.previewOnly !== 1) throw new Error(`ihop-us: category "${c.name}" has previewOnly ${String(c.previewOnly)}`);
      preview.set(String(c.id), c.previewOnly === 1);
    }
    const family = (data.categories ?? []).filter((c) => c.name === FAMILY_CATEGORY).map((c) => String(c.id));
    if (family.length !== 1) throw new Error(`ihop-us: ${family.length} categories named "${FAMILY_CATEGORY}", expected 1`);
    const book = defaultParts('ihop-us', 'ihop-', data.modifiers, cleanName);
    const withoutPick = pickLeftEmpty(data);
    const items = new Map<string, ChainItem>();
    for (const i of data.items ?? []) {
      const isPreview = preview.get(String(i.categoryId)) === true;
      if (!(i.isActive === 1 && (i.defaultModifiers ?? []).length > 0 && !isPreview)) continue;
      if (String(i.categoryId) === family[0]) continue;
      if (withoutPick(i)) continue;
      const name = cleanName(i.name);
      const values: Partial<Panel> = { addedSugarG: null };
      for (const [f, , field, rule] of NIX_FIELDS) {
        const v = i.nutrition?.[f];
        values[field] = typeof v === 'number' ? fdaRound(rule, v) : null;
      }
      const key = `ihop-${slugify(name)}`;
      if (items.has(key)) throw new Error(`ihop-us: item ${key} appears twice`);
      const parts = book.parts(name, i.defaultModifiers ?? []);
      items.set(key, { key, name, aliases: [], variant: null, servingG: null, panel: panelOf(values), sourceId: SOURCE, parts });
    }
    return { items: [...items.values()], components: book.components() };
  },
  // Full label, typed by hand from the prep seat's reading of the file's calculated* fields through the FDA rounding
  // bands (s481 seat-chains, 2026-12-05): a PARSE check, not a second source (the calculator page renders this file).
  spotChecks: ([
    ['5-original-buttermilk-pancakes', { kcal: 720, proteinG: 21, carbsG: 102, fatG: 25, satFatG: 9, transFatG: 0, cholesterolMg: 115, sodiumMg: 2460, fiberG: 5, sugarG: 20 }],
    ['big-steak-omelette', { kcal: 1010, proteinG: 64, carbsG: 37, fatG: 68, satFatG: 24, transFatG: 1, cholesterolMg: 885, sodiumMg: 1750, fiberG: 5, sugarG: 6 }],
    ['chicken-and-waffles', { kcal: 1010, proteinG: 43, carbsG: 97, fatG: 50, satFatG: 22, transFatG: 1, cholesterolMg: 210, sodiumMg: 1950, fiberG: 5, sugarG: 16 }],
    ['hash-browns', { kcal: 220, proteinG: 2, carbsG: 20, fatG: 14, satFatG: 3, transFatG: 0, cholesterolMg: 0, sodiumMg: 240, fiberG: 2, sugarG: 0 }],
    ['avocado-toast', { kcal: 580, proteinG: 10, carbsG: 48, fatG: 42, satFatG: 7, transFatG: 0, cholesterolMg: 0, sodiumMg: 970, fiberG: 17, sugarG: 6 }],
    ['iced-latte-regular', { kcal: 110, proteinG: 8, carbsG: 13, fatG: 2.5, satFatG: 1.5, transFatG: 0, cholesterolMg: 10, sodiumMg: 115, fiberG: 0, sugarG: 12 }],
  ] as Array<[string, Partial<Panel>]>).map(([k, values]) => ({
    id: `${k}-menu`, itemKey: `ihop-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-05', where: WHERE,
  })),
};

export default adapter;
