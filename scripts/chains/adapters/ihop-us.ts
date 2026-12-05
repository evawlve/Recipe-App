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

type NixItem = {
  id: number | string;
  name: string;
  isActive: number;
  categoryId: number | string;
  defaultModifiers?: NixLink[];
  nutrition?: Record<string, number | null>;
};
type NixCategory = { id: number | string; name: string; previewOnly?: unknown };
type NixFile = { generatedAt?: string; categories?: NixCategory[]; items?: NixItem[]; modifiers?: NixModifier[] };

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
    const items = new Map<string, ChainItem>();
    for (const i of data.items ?? []) {
      const isPreview = preview.get(String(i.categoryId)) === true;
      if (!(i.isActive === 1 && (i.defaultModifiers ?? []).length > 0 && !isPreview)) continue;
      if (String(i.categoryId) === family[0]) continue;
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
    ['split-decision-breakfast', { kcal: 1160, proteinG: 33, carbsG: 96, fatG: 72, satFatG: 29, transFatG: 1, cholesterolMg: 280, sodiumMg: 2290, fiberG: 5, sugarG: 22 }],
    ['iced-latte-regular', { kcal: 110, proteinG: 8, carbsG: 13, fatG: 2.5, satFatG: 1.5, transFatG: 0, cholesterolMg: 10, sodiumMg: 115, fiberG: 0, sugarG: 12 }],
  ] as Array<[string, Partial<Panel>]>).map(([k, values]) => ({
    id: `${k}-menu`, itemKey: `ihop-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-05', where: WHERE,
  })),
};

export default adapter;
