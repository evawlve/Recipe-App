/**
 * KFC (US), items and their default COMPONENTS: the Nutritionix KFC nutrition calculator
 * (https://www.nutritionix.com/kfc/nutrition-calculator), whose page loads ONE gzipped JSON calculator file. A NEW source
 * kind (mobile repo s481 CHAINS-6): the calculator file, not the INM `menu-latest.json` the other Nutritionix adapters read.
 *
 * Rules this adapter applies (s481 seat-chains6, 2026-12-05):
 *  K1 Provenance: D1 (mobile memory chain-menu-nutrition-program, Diego 2026-11-16) names KFC among the chains whose only
 *     script-reachable source is Nutritionix's public per-restaurant file; kfc.com answers Akamai 403 (survey 2026-11-15).
 *     The INM file for KFC (nix-vue-inm .../kfc/data/menu-latest.json.gz) carries generatedAt 2025-07-15: stale, never a
 *     source here (it is the SECOND, older source of the spot checks, K9).
 *  K2 Two sources. `calculator` is the file (served gzip, Content-Encoding gzip, so the polite fetch saves its JSON).
 *     `page` is the calculator page: parse() throws unless the page names the calculator file's own path (the link
 *     proof), and its sourceDate is the page's "Last Updated: MM/DD/YYYY" (else throw). The calculator source has no
 *     date of its own (sourceDate and generatedAt null). The page carries a per-request share hash, so its sha256
 *     differs on every fetch; the calculator file's does not.
 *  K3 Categories: every `mainDropdown` entry's preview_only is 0 or 1 (else throw) and every item's category is in it
 *     (else throw). The preview_only categories (Regional Menu Items, INM Only, Test) are left out.
 *  K4 An item WITH default ingredients is its default build. Each default becomes a part and each ingredient used as a
 *     default ONE component (key "kfc-" + slugify(clean name), removalKeys [lowercase name], portions []) through
 *     lib/nutritionix.ts `defaultParts()`, unchanged: the calculator's ingredient fields are renamed onto the INM names
 *     (CALC_FIELDS) and the defaults are taken in ascending ingredient id. The item panel is, per field, the UNROUNDED sum
 *     of ingredient value x f (f = serving_weight_grams / serving_weight, else serving_size: defaultParts()'s factor),
 *     through `fdaRound`. MEASURED: equal, all 10 fields, to the 2025 INM file's `calculated*` panel on all 32 builds both
 *     files hold. servingG null, aliases [], addedSugarG null (as Taco John's).
 *  K5 A build with a default of quantity other than 1 is a bundle and is left out (BUNDLES; the IHOP Family Feasts rule):
 *     its serving_weight_grams already counts the quantity (3 tenders = 153 g = 3 x 51 g) and defaultParts() refuses it.
 *     A quantity-other-than-1 build not in BUNDLES throws, and so does a BUNDLES name the file no longer holds.
 *  K6 An item WITHOUT defaults is a picker (the bucket's pieces, sauces, fountain drinks by size, cakes, teas): each
 *     ingredient in its `itemIngredients` list becomes an item with the ingredient's own panel through `fdaRound`, parts
 *     []. servingG = serving_weight when the serving unit is grams, else null. An ingredient served as exactly
 *     "100 grams" is a per-100 g recipe row, not a portion: left out (PER_100G); a new one throws.
 *  K7 Names: entities decoded (one left undecoded throws), the marks dropped, spaces collapsed, a leading "NEW! " dropped. A trailing "(N fl oz)"
 *     leaves the name and becomes the variant "size=Noz" (the reader's ounce form). Key "kfc-" + slugify(the whole clean
 *     name, size included). Two rows with one key throw.
 *  K8 SOURCE_ERRORS (a build whose panel contradicts itself, the CHAINS-3 / CHAINS-4 / CHAINS-5 rule) are left out, never
 *     fixed, before their parts are read (so no component is left without an item): Sweet Kernel Corn (Family), 280 kcal
 *     against 4P+4C+9F 330.5. An entry that is not a build in the file throws.
 *  K9 Six full-label spot checks against the 2025 INM file: its calculated* item panel (builds) or its modifier panel
 *     (pieces), each through `fdaRound`, typed below; a "less than 1 g" there is null (not compared). The 2025 file names
 *     item 175198 "Chicken Littles", the build the calculator now calls KFC Snacker.
 *  K10 PIECES (s481 PIECES): a build whose ONLY default is one ingredient at quantity 1 that the file names as one piece
 *     ("Kentucky Fried Nuggets (1)", "Original Recipe Tender (each)") is ONE piece, so a plural name becomes singular
 *     ("Kentucky Fried Nuggets" -> "Kentucky Fried Nugget"): the chain lane's reader never bills one nugget for a plural
 *     line. The key stays the printed name's. The file's nugget and tender orders are BUNDLES (K5); no count is invented.
 * Nothing imports the menu file.
 */
import type { ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { fdaRound } from '../lib/fda-round';
import type { FdaRule } from '../lib/fda-round';
import { defaultParts } from '../lib/nutritionix';
import type { NixLink, NixModifier } from '../lib/nutritionix';
import { decodeEntities, panelOf, slugify } from '../lib/text';

const CALC = 'calculator';
const PAGE = 'page';
const PAGE_URL = 'https://www.nutritionix.com/kfc/nutrition-calculator';
const CALC_PATH = 'calculator/6826-0-1796049662.json.gz';
const INM = 'https://nix-vue-inm.s3.amazonaws.com/restaurant/kfc/data/menu-latest.json.gz (generatedAt 2025-07-15): a SECOND, older source';

// [calculator ingredient field, INM modifier field, panel field, rounding rule]
export const CALC_FIELDS: Array<[string, string, keyof Panel, FdaRule]> = [
  ['calories', 'calories', 'kcal', 'kcal'],
  ['total_fat', 'totalFat', 'fatG', 'fat'],
  ['saturated_fat', 'saturatedFat', 'satFatG', 'fat'],
  ['trans_fat', 'transFat', 'transFatG', 'fat'],
  ['cholesterol', 'cholesterol', 'cholesterolMg', 'chol'],
  ['sodium', 'sodium', 'sodiumMg', 'sodium'],
  ['total_carb', 'totalCarb', 'carbsG', 'gram'],
  ['fibers', 'fiber', 'fiberG', 'gram'],
  ['sugars', 'sugars', 'sugarG', 'gram'],
  ['protein', 'protein', 'proteinG', 'gram'],
];

export const BUNDLES = [
  'Popcorn Chicken Big Box', 'Nugget Go Bucket with Fries', 'Nugget Go Bucket with Wedges', 'Hot & Spicy Wing Go Bucket with Fries',
  'Hot & Spicy Wing Go Bucket with Wedges', 'Wings & Sandwich Big Box', 'Wings & Tenders Big Box', 'Hot Ranch 6 Piece Combo',
  'The 12th Spice Meal, 3 Piece', 'The 12th Spice Meal, 4 Piece',
];
export const PER_100G = ['Spicy Zinger Mayo'];
export const SOURCE_ERRORS = ['kfc-sweet-kernel-corn-family'];

type CalcIngredient = Record<string, unknown> & { name: string };
type CalcDefault = { ingredient_id: number | string; quantity: number; serving_size: number; serving_weight_grams: number };
type CalcItem = { name: string; category_id: number | string };
type Calculator = {
  mainDropdown?: Array<{ id: number | string; name: string; preview_only: unknown }>;
  items?: Record<string, CalcItem>;
  ingredients?: Record<string, CalcIngredient>;
  itemIngredients?: Record<string, Array<{ ingredient_id: number | string }>>;
  itemDefaultIngredients?: Record<string, Record<string, CalcDefault> | unknown[]>;
};

export function cleanName(raw: string): string {
  const name = decodeEntities(raw).replace(/[®™]/g, '').replace(/\s+/g, ' ').trim().replace(/^NEW!\s+/, '');
  if (/&#?[a-zA-Z0-9]+;/.test(name)) throw new Error(`kfc-us: "${name}" holds an entity lib/text.ts does not decode`);
  return name;
}

/** K10: the file's own mark of one piece on an ingredient's name. */
export const ONE_PIECE = /\((?:1|each)\)$/i;
/** K10: "Kentucky Fried Nuggets" -> "Kentucky Fried Nugget"; a name whose last word is not a plural is kept. */
export function singularName(name: string): string {
  return /[^s]s$/i.test(name) ? name.slice(0, -1) : name;
}

const FL_OZ = /^(.*\S)\s*\((\d+) fl oz\)$/i;
/** "Pepsi (12 fl oz)" -> name "Pepsi", variant "size=12oz"; any other name is kept whole. */
export function nameAndVariant(clean: string): { name: string; variant: string | null } {
  const m = FL_OZ.exec(clean);
  return m ? { name: m[1], variant: `size=${m[2]}oz` } : { name: clean, variant: null };
}

export function readCalculator(body: string): Calculator {
  let data: { calculator?: Calculator };
  try {
    data = JSON.parse(body) as { calculator?: Calculator };
  } catch (e) {
    throw new Error(`kfc-us: calculator body is not JSON (${(e as Error).message})`);
  }
  const c = data?.calculator;
  if (!c || typeof c.items !== 'object' || typeof c.ingredients !== 'object' || !Array.isArray(c.mainDropdown)) {
    throw new Error('kfc-us: no calculator items, ingredients or mainDropdown');
  }
  return c;
}

const asNumber = (v: unknown, where: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`kfc-us: ${where} is not a number`);
  return v;
};

/** The calculator's ingredient as the INM modifier shape defaultParts() reads. */
function modifierOf(id: string, g: CalcIngredient): NixModifier {
  const nutrition: Record<string, number | null> = { servingWeight: typeof g.serving_weight === 'number' ? g.serving_weight : 0 };
  for (const [cf, mf] of CALC_FIELDS) nutrition[mf] = asNumber(g[cf], `ingredient ${g.name} ${cf}`);
  return { id, name: g.name, nutrition };
}

const isGrams = (g: CalcIngredient): boolean => /^grams?$/i.test(String(g.serving_unit_name ?? '').trim());

const adapter: ChainAdapter = {
  chain: 'kfc-us',
  chainName: 'KFC',
  country: 'US',
  route: 'nutritionix',
  sources: [
    { id: CALC, kind: 'nutritionix', url: `https://d2eawub7utcl6.cloudfront.net/${CALC_PATH}`, landingUrl: PAGE_URL, file: 'kfc-calculator.json' },
    { id: PAGE, kind: 'nutritionix', url: PAGE_URL, landingUrl: PAGE_URL, file: 'kfc-nutrition-calculator.html' },
  ],
  sourceDate(id, body) {
    if (id !== PAGE) return null;
    const m = /Last Updated:<\/strong>\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(body);
    if (!m) throw new Error('kfc-us: the page prints no "Last Updated: MM/DD/YYYY"');
    return `${m[3]}-${m[1]}-${m[2]}`;
  },
  parse(bodies) {
    if (!(bodies[PAGE] ?? '').includes(CALC_PATH)) throw new Error(`kfc-us: the calculator page does not load ${CALC_PATH}`);
    const c = readCalculator(bodies[CALC]);
    const preview = new Map<string, boolean>();
    for (const d of c.mainDropdown ?? []) {
      if (d.preview_only !== 0 && d.preview_only !== 1) throw new Error(`kfc-us: category "${d.name}" has preview_only ${String(d.preview_only)}`);
      preview.set(String(d.id), d.preview_only === 1);
    }
    const ing = c.ingredients ?? {};
    const mods: NixModifier[] = Object.keys(ing).map((id) => modifierOf(id, ing[id]));
    const book = defaultParts('kfc-us', 'kfc-', mods, cleanName);
    const items = new Map<string, ChainItem>();
    const bundles = new Set<string>();
    const per100 = new Set<string>();
    const errors = new Set<string>();
    const add = (item: ChainItem): void => {
      if (items.has(item.key)) throw new Error(`kfc-us: item ${item.key} appears twice`);
      items.set(item.key, item);
    };
    const ids = Object.keys(c.items ?? {}).sort((a, b) => Number(a) - Number(b));
    for (const iid of ids) {
      const it = (c.items ?? {})[iid];
      const cat = String(it.category_id);
      if (!preview.has(cat)) throw new Error(`kfc-us: item "${it.name}" has category ${cat}, not in mainDropdown`);
      if (preview.get(cat)) continue;
      const rawDefs = c.itemDefaultIngredients?.[iid];
      const defs = rawDefs && !Array.isArray(rawDefs) ? Object.values(rawDefs) : [];
      if (defs.length > 0) {
        const clean = cleanName(it.name);
        const links = [...defs].sort((a, b) => Number(a.ingredient_id) - Number(b.ingredient_id));
        if (links.some((d) => d.quantity !== 1)) {
          if (!BUNDLES.includes(clean)) throw new Error(`kfc-us: "${clean}" has a default of quantity other than 1 and is not in BUNDLES`);
          bundles.add(clean);
          continue;
        }
        const key = `kfc-${slugify(clean)}`;
        if (SOURCE_ERRORS.includes(key)) {
          errors.add(key);
          continue;
        }
        const sum: Record<string, number> = {};
        for (const d of links) {
          const g = ing[String(d.ingredient_id)];
          if (!g) throw new Error(`kfc-us: ${clean} default ingredient ${d.ingredient_id} is not in ingredients`);
          const sw = typeof g.serving_weight === 'number' ? g.serving_weight : 0;
          const f = sw > 0 && typeof d.serving_weight_grams === 'number' ? d.serving_weight_grams / sw : d.serving_size;
          for (const [cf] of CALC_FIELDS) sum[cf] = (sum[cf] ?? 0) + asNumber(g[cf], `ingredient ${g.name} ${cf}`) * f;
        }
        const nixLinks: NixLink[] = links.map((d) => ({ id: d.ingredient_id, quantity: d.quantity, servingSize: d.serving_size, servingWeightGrams: d.serving_weight_grams }));
        const parts = book.parts(clean, nixLinks);
        const values: Partial<Panel> = { addedSugarG: null };
        for (const [cf, , field, rule] of CALC_FIELDS) values[field] = fdaRound(rule, sum[cf]);
        const piece = links.length === 1 && ONE_PIECE.test(cleanName(ing[String(links[0].ingredient_id)].name));
        const { name, variant } = nameAndVariant(piece ? singularName(clean) : clean);
        add({ key, name, aliases: [], variant, servingG: null, panel: panelOf(values), sourceId: CALC, parts });
        continue;
      }
      for (const link of c.itemIngredients?.[iid] ?? []) {
        const g = ing[String(link.ingredient_id)];
        if (!g) throw new Error(`kfc-us: ${it.name} ingredient ${link.ingredient_id} is not in ingredients`);
        const clean = cleanName(g.name);
        if (isGrams(g) && g.serving_unit_quantity === 100) {
          if (!PER_100G.includes(clean)) throw new Error(`kfc-us: "${clean}" is served per 100 g and is not in PER_100G`);
          per100.add(clean);
          continue;
        }
        const values: Partial<Panel> = { addedSugarG: null };
        for (const [cf, , field, rule] of CALC_FIELDS) values[field] = fdaRound(rule, asNumber(g[cf], `ingredient ${clean} ${cf}`));
        const sw = typeof g.serving_weight === 'number' && g.serving_weight > 0 && isGrams(g) ? g.serving_weight : null;
        const { name, variant } = nameAndVariant(clean);
        add({ key: `kfc-${slugify(clean)}`, name, aliases: [], variant, servingG: sw, panel: panelOf(values), sourceId: CALC, parts: [] });
      }
    }
    for (const b of BUNDLES) if (!bundles.has(b)) throw new Error(`kfc-us: BUNDLES entry "${b}" is not in the calculator`);
    for (const p of PER_100G) if (!per100.has(p)) throw new Error(`kfc-us: PER_100G entry "${p}" is not in the calculator`);
    for (const k of SOURCE_ERRORS) if (!errors.has(k)) throw new Error(`kfc-us: SOURCE_ERRORS entry ${k} is not a build in the calculator`);
    return { items: [...items.values()], components: book.components() };
  },
  spotChecks: [
    // [item key, kcal, protein, carbs, fat, sat fat, trans fat, chol, sodium, fiber, sugar]
    ['kfc-snacker', 350, 15, 39, 16, 2, 0, 40, 730, null, 3],
    ['kfc-famous-bowl', 590, 31, 67, 22, 5, 0, 85, 2160, 4, 3],
    ['twister', 680, 29, 74, 31, 7, 0, 80, 1360, null, 3],
    ['mashed-potatoes-with-gravy-medium', 180, 4, 27, 6, 1.5, 0, 0, 680, 2, 0],
    ['original-recipe-chicken-breast', 390, 39, 11, 21, 4, 0, 120, 1190, 2, 0],
    ['extra-crispy-chicken-thigh', 330, 22, 9, 23, 4.5, 0, 100, 700, 0, 0],
  ].map(([k, kcal, proteinG, carbsG, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, fiberG, sugarG]) => ({
    id: `${k as string}-inm-2025`, itemKey: `kfc-${k as string}`, removeComponentKeys: [], addParts: [],
    observed: panelOf({ kcal, proteinG, carbsG, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, fiberG, sugarG } as Partial<Panel>),
    observedAt: '2026-12-05', where: k === 'kfc-snacker' ? `${INM} (it names this build "Chicken Littles", item 175198)` : INM,
  })),
};

export default adapter;
