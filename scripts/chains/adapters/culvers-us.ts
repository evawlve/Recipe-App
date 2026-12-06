/**
 * Culver's (US), items and their default COMPONENTS: the Nutritionix public file that Culver's own "Nutrition &
 * Allergen Guide" renders (https://www.culvers.com/nutrition-and-allergen-guide embeds the iframe
 * https://r.nutritionix.com/culvers/landing, which loads this file), one gzipped JSON,
 * https://nix-vue-inm.s3.amazonaws.com/restaurant/culvers/data/menu-latest.json.gz. The IHOP / Taco John's adapter's
 * rules, with R3b and R3c added (mobile repo s481 seat-chains8, 2026-12-05).
 *
 * Rules this adapter applies:
 *  R1 Provenance: the file is the one Culver's own guide page renders (D1 names Culver's among the Nutritionix chains;
 *     culvers.com publishes no other current table: its nutrition PDF is a 2015 brochure).
 *  R2 One source, no sourceDate; generatedAt is the file's own `generatedAt`, date part (else throw).
 *  R3 Keep `isActive === 1 && defaultModifiers.length > 0 && !isPreview`. The category "Test and LTOs (Preview Only)"
 *     (`previewOnly: 1`) is left out; a category whose `previewOnly` is not 0 or 1 throws. Fountain drinks and iced
 *     tea have no default modifiers and are left out by this rule (their panel depends on the drink picked).
 *  R3b An item the file flags `zeroNutrition: 1` publishes no panel and is left out (Coffee, Decaf Coffee, Bottled
 *     Water and the three "Flavor of the Day" scoops, whose one default is "*Choose Your Flavor"); a `zeroNutrition`
 *     other than 0 or 1 throws.
 *  R3c An item with a default of quantity other than 1 (the shrimp and cod dinners, Onion Rings Large / Family,
 *     Pretzel Bites Large / Family, the pot roast's two gravies) KEEPS its published panel and gets NO parts:
 *     lib/nutritionix.ts `defaultParts()` models one of each default and refuses any other quantity, unchanged here.
 *  R3d SOURCE_ERRORS (an item whose published panel contradicts its own default parts, the CHAINS-3..CHAINS-6 rule)
 *     are left out, never fixed, before their parts are read (so no component is left without an item): the three
 *     Frozen Cocoa Concrete Mixers, whose defaults sum to 745.4 / 933.9 / 1059.7 kcal against items of 690 / 880 /
 *     1000 (beyond the closure gate's 5%). An entry that is not a kept item in the file throws.
 *  R4 The panel is in the `calculated*` fields ONLY, each through `fdaRound`. addedSugarG and servingG are null on
 *     every row.
 *  R5 A "less than" band rounds to null (lib/fda-round.ts).
 *  R6 Key "culvers-" + slugify(cleanName); variant null; aliases empty; NO identical-panel collapse; a duplicate key
 *     throws. No atwaterExempt.
 *  R7 Spot checks, FULL label, typed by hand from the prep seat's reading of the file (a parse check).
 *  R8 Each other kept item's `defaultModifiers` become its parts and each modifier used as a default becomes ONE
 *     component, key "culvers-" + slugify(cleanName), through lib/nutritionix.ts `defaultParts()`, unchanged.
 * Nothing imports the menu file.
 */
import type { ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { fdaRound } from '../lib/fda-round';
import { NIX_FIELDS, defaultParts } from '../lib/nutritionix';
import type { NixLink, NixModifier } from '../lib/nutritionix';
import { decodeEntities, panelOf, slugify } from '../lib/text';

const SOURCE = 'menu';
const WHERE = 'https://www.culvers.com/nutrition-and-allergen-guide';
/** R3d: kept items whose published panel contradicts their own default parts; left out, never fixed. */
export const SOURCE_ERRORS = [
  'culvers-frozen-cocoa-concrete-mixer-small',
  'culvers-frozen-cocoa-concrete-mixer-medium',
  'culvers-frozen-cocoa-concrete-mixer-large',
];

type NixItem = {
  id: number | string;
  name: string;
  isActive: number;
  categoryId: number | string;
  zeroNutrition?: unknown;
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
    throw new Error(`culvers-us: body is not JSON (${(e as Error).message})`);
  }
  if (!data || !Array.isArray(data.items)) throw new Error('culvers-us: no items array');
  if (!Array.isArray(data.categories)) throw new Error('culvers-us: no categories array');
  return data;
}

const adapter: ChainAdapter = {
  chain: 'culvers-us',
  chainName: "Culver's",
  country: 'US',
  route: 'nutritionix',
  sources: [{ id: SOURCE, kind: 'nutritionix', url: 'https://nix-vue-inm.s3.amazonaws.com/restaurant/culvers/data/menu-latest.json.gz', landingUrl: WHERE, file: 'menu-latest.json' }],
  generatedAt(_id, body) {
    const g = readFile(body).generatedAt;
    if (typeof g !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(g)) throw new Error(`culvers-us: generatedAt "${g}" is not a date`);
    return g.slice(0, 10);
  },
  parse(bodies) {
    const data = readFile(bodies[SOURCE]);
    const preview = new Map<string, boolean>();
    for (const c of data.categories ?? []) {
      if (c.previewOnly !== 0 && c.previewOnly !== 1) throw new Error(`culvers-us: category "${c.name}" has previewOnly ${String(c.previewOnly)}`);
      preview.set(String(c.id), c.previewOnly === 1);
    }
    const book = defaultParts('culvers-us', 'culvers-', data.modifiers, cleanName);
    const items = new Map<string, ChainItem>();
    const errors = new Set<string>();
    for (const i of data.items ?? []) {
      const isPreview = preview.get(String(i.categoryId)) === true;
      if (!(i.isActive === 1 && (i.defaultModifiers ?? []).length > 0 && !isPreview)) continue;
      const name = cleanName(i.name);
      if (i.zeroNutrition !== 0 && i.zeroNutrition !== 1) throw new Error(`culvers-us: ${name} has zeroNutrition ${String(i.zeroNutrition)}`);
      if (i.zeroNutrition === 1) continue;
      const values: Partial<Panel> = { addedSugarG: null };
      for (const [f, , field, rule] of NIX_FIELDS) {
        const v = i.nutrition?.[f];
        values[field] = typeof v === 'number' ? fdaRound(rule, v) : null;
      }
      const key = `culvers-${slugify(name)}`;
      if (items.has(key) || errors.has(key)) throw new Error(`culvers-us: item ${key} appears twice`);
      if (SOURCE_ERRORS.includes(key)) {
        errors.add(key);
        continue;
      }
      const links = i.defaultModifiers ?? [];
      const parts = links.every((l) => l.quantity === 1) ? book.parts(name, links) : [];
      items.set(key, { key, name, aliases: [], variant: null, servingG: null, panel: panelOf(values), sourceId: SOURCE, parts });
    }
    for (const k of SOURCE_ERRORS) if (!errors.has(k)) throw new Error(`culvers-us: SOURCE_ERRORS key ${k} is not a kept item in the file`);
    return { items: [...items.values()], components: book.components() };
  },
  // Full label, typed by hand from the prep seat's reading of the file's calculated* fields through the FDA rounding
  // bands (s481 seat-chains8, 2026-12-05): a PARSE check, not a second source (the guide page renders this file).
  spotChecks: ([
    ['butterburger-cheese-double', { kcal: 700, proteinG: 41, carbsG: 40, fatG: 42, satFatG: 19, transFatG: 1.5, cholesterolMg: 145, sodiumMg: 1020, fiberG: 1, sugarG: 8 }],
    ['original-chicken-tenders-2-piece', { kcal: 260, proteinG: 19, carbsG: 21, fatG: 11, satFatG: 1, transFatG: 0, cholesterolMg: 45, sodiumMg: 780, fiberG: 1, sugarG: 0 }],
    ['crinkle-cut-fries-medium', { kcal: 350, proteinG: 4, carbsG: 50, fatG: 14, satFatG: 1.5, transFatG: 0, cholesterolMg: 0, sodiumMg: 650, fiberG: 4, sugarG: 0 }],
    ['wisconsin-cheese-curds-medium', { kcal: 490, proteinG: 17, carbsG: 46, fatG: 27, satFatG: 12, transFatG: 0.5, cholesterolMg: 35, sodiumMg: 1520, fiberG: 3, sugarG: 4 }],
    // A no-parts item (R3c); its cholesterol is the "less than 5 mg" band, so it is not checked.
    ['onion-rings-large', { kcal: 840, proteinG: 10, carbsG: 98, fatG: 46, satFatG: 3.5, transFatG: 0, sodiumMg: 1870, fiberG: 8, sugarG: 9 }],
    ['concrete-mixer-small', { kcal: 630, proteinG: 11, carbsG: 63, fatG: 37, satFatG: 23, transFatG: 1.5, cholesterolMg: 230, sodiumMg: 170, fiberG: 4, sugarG: 54 }],
  ] as Array<[string, Partial<Panel>]>).map(([k, values]) => ({
    id: `${k}-menu`, itemKey: `culvers-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-05', where: WHERE,
  })),
};

export default adapter;
