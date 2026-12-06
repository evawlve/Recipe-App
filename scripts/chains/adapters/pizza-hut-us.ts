/**
 * Pizza Hut (US), items and their default COMPONENTS: the Nutritionix Pizza Hut nutrition calculator
 * (https://www.nutritionix.com/pizza-hut/nutrition-calculator/premium), whose page loads ONE gzipped JSON calculator file.
 * The KFC calculator kind (kfc-us.ts, CHAINS-6), its code lifted here with the pizza rules below (mobile repo s481
 * CHAINS-11, seat-chains11, 2026-12-06).
 *
 * Rules this adapter applies:
 *  PH1 Provenance: pizzahut.com's nutrition page links Nutritionix's Pizza Hut calculator (consolidation's Chrome survey,
 *      2026-12-06); no script-reachable Pizza Hut file exists. The INM file for Pizza Hut (nix-vue-inm
 *      .../pizza-hut/data/menu-latest.json.gz) carries generatedAt 2025-04-29: stale, never a source here (PH11).
 *  PH2 Two sources, the KFC K2 shape. `calculator` is the file (served gzip; the saved body is its JSON). `page` is the
 *      calculator page: parse() throws unless the page names the calculator file's own path (the link proof), and its
 *      sourceDate is the page's "Last Updated: MM/DD/YYYY" (else throw). The calculator source has no date of its own.
 *  PH3 Categories: every `mainDropdown` entry's preview_only is 0 or 1 (else throw) and every item's category is in it
 *      (else throw). The preview_only categories (Regional (INM only), Buffet Slices, INM Only, API Mapping Only, Test,
 *      Small Original Pan, ...) are left out.
 *  PH4 An item WITH default ingredients is its default build: each default a part and each ingredient used as a default
 *      ONE component ("pizza-hut-" + slugify(clean name)) through lib/nutritionix.ts `defaultParts()`, unchanged; the
 *      panel is, per field, the UNROUNDED sum of ingredient value x f (f = serving_weight_grams / serving_weight, else
 *      serving_size), through `fdaRound`: the sum Nutritionix itself publishes as an item's calculated panel (MEASURED on
 *      the 2025 INM file: 248 of its 249 builds). servingG null, aliases [], addedSugarG null (as KFC).
 *  PH5 PLACEHOLDER: an item named "*Create your own ..." (every crust and size, and the Melt) is a build whose toppings
 *      the guest picks: its defaults are the crust, sauce and cheese only. Left out (the IHOP pick-plate finding,
 *      CHAINS-3); a file with none throws.
 *  PH6 WINGS (the KFC K5 bundle rule): a build with a default of quantity other than 1 is left out: each wing build is
 *      ONE wing ingredient x its count (6 to 48), served per 100 g, whose serving_weight_grams already counts the whole
 *      order (212.04 g for 6, 424.08 g for 12), and defaultParts() refuses it. A quantity-other-than-1 build not in
 *      WINGS throws, and so does a WINGS name the file no longer holds.
 *  PH7 PIZZAS: an item of a "Pizza - ..." category is ONE SLICE (serving unit "Slice"; the file prints no slices per
 *      pie anywhere). Name = the specialty (the printed name before " - ", a trailing " Pizza" dropped) + " Slice", so the
 *      chain lane's reader fires it only when "slice" is typed (s481 SLICE-VS-PIE: a slice is never the pie). The crust,
 *      size and Express menu come from the category (PIZZA_CATEGORIES; a "Pizza - " category not in it throws) into the
 *      variant `crust=..;[menu=express;]serving=1 slice;[size=..]`. Key "pizza-hut-" + slugify(the whole clean name).
 *  PH8 "(Limited Time)" in a category's, item's or ingredient's printed name is the source's own mark: availability
 *      'limited', and the mark leaves the name.
 *  PH9 An item WITHOUT defaults is a picker (drinks, dipping sauces, garlic bread, P'Zone): each ingredient in its
 *      `itemIngredients` list is an item with its own panel through `fdaRound`, parts []. servingG = serving_weight when
 *      the serving unit is grams, else null. An ingredient served as exactly 100 g (in grams, or as 3.5274 oz) is a
 *      per-100 g recipe row, not a portion: left out (PER_100G); a new one throws. A trailing "(N fl oz)" leaves the
 *      name for the variant "size=Noz".
 *  PH10 Names: entities decoded (one left undecoded throws), the marks dropped, spaces collapsed. Two rows with one key
 *      throw. SOURCE_ERRORS (a build whose panel contradicts itself) are left out before their parts are read; an entry
 *      that is not a build in the file throws.
 *  PH11 Spot checks: builds whose 2025 INM calculated panel, through `fdaRound`, still matches (a SECOND, older source),
 *      and pickers whose 2025 INM modifier panel does.
 *  PH12 PIECES (s481 PIECES): a non-pizza row the file serves as ONE piece (serving 1 of PIECE_UNITS, the build's own
 *      serving unit or the picked ingredient's) is named for that piece, so the chain lane's reader never bills one piece
 *      for the whole: a name that already names it ("Breadstick", "Cinnamon Stick", "Fried Apple Pie") or prints "(1)"
 *      is kept; a plural of it becomes singular ("Cinnabon Mini Rolls" -> "Cinnabon Mini Roll"); any other name gets
 *      the piece ("The Ultimate Chocolate Chip Cookie Slice", "Triple Chocolate Brownie Square", "Garlic Bread Slice").
 *      The key stays the printed name's. The file prints no pieces per order, so none is invented.
 * Nothing imports the menu file.
 */
import type { ChainAvailability, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { fdaRound } from '../lib/fda-round';
import type { FdaRule } from '../lib/fda-round';
import { defaultParts } from '../lib/nutritionix';
import type { NixLink, NixModifier } from '../lib/nutritionix';
import { decodeEntities, panelOf, slugify } from '../lib/text';

const CALC = 'calculator';
const PAGE = 'page';
const PAGE_URL = 'https://www.nutritionix.com/pizza-hut/nutrition-calculator/premium';
const CALC_PATH = 'calculator/7785-0-1796067313.json.gz';
const INM = 'https://nix-vue-inm.s3.amazonaws.com/restaurant/pizza-hut/data/menu-latest.json.gz (generatedAt 2025-04-29): a SECOND, older source';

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

/** The pizza categories, by clean category name ("(Limited Time)" removed): the crust, size and menu of their slices (PH7). */
export const PIZZA_CATEGORIES: Record<string, { crust: string; size?: string; menu?: string }> = {
  'Pizza - Caulicrust': { crust: 'caulicrust' },
  'Pizza - Big New Yorker': { crust: 'big new yorker' },
  'Pizza - Personal Pan Pizza': { crust: 'pan', size: 'personal' },
  'Pizza - Small Hand Tossed': { crust: 'hand tossed', size: 'small' },
  "Pizza - Small Thin 'N Crispy": { crust: 'thin n crispy', size: 'small' },
  'Pizza - Medium Original Pan': { crust: 'original pan', size: 'medium' },
  'Pizza - Medium Crispy Parm Pan': { crust: 'crispy parm pan', size: 'medium' },
  'Pizza - Medium Hand Tossed': { crust: 'hand tossed', size: 'medium' },
  "Pizza - Medium Thin 'N Crispy": { crust: 'thin n crispy', size: 'medium' },
  'Pizza - Medium Original Stuffed Crust': { crust: 'original stuffed crust', size: 'medium' },
  'Pizza - Medium Chicago Tavern-Style': { crust: 'chicago tavern-style', size: 'medium' },
  'Pizza - Large Original Pan': { crust: 'original pan', size: 'large' },
  'Pizza - Large Crispy Parm Pan': { crust: 'crispy parm pan', size: 'large' },
  'Pizza - Large Hand Tossed': { crust: 'hand tossed', size: 'large' },
  "Pizza - Large Thin 'N Crispy": { crust: 'thin n crispy', size: 'large' },
  'Pizza - Large Original Stuffed Crust': { crust: 'original stuffed crust', size: 'large' },
  'Pizza - Large Chicago Tavern-Style': { crust: 'chicago tavern-style', size: 'large' },
  'Pizza - Large Cheesy Bites Crust': { crust: 'cheesy bites', size: 'large' },
  'Pizza - Express Personal Pan Pizza': { crust: 'pan', menu: 'express', size: 'personal' },
  'Pizza - Express Small Hand Tossed': { crust: 'hand tossed', menu: 'express', size: 'small' },
};

export const PLACEHOLDER = /^\*Create your own /i;
export const WINGS = [
  'Traditional Wings - 6 Count', 'Traditional Wings - 12 Count', 'Traditional Wings - 18 Count', 'Traditional Wings - 36 Count',
  'Boneless Wings - 8 Count', 'Boneless Wings - 16 Count', 'Boneless Wings - 24 Count', 'Boneless Wings - 48 Count',
  'Baked Bone-In Wings - 6 Count', 'Baked Bone-In Wings - 12 Count', 'Baked Bone-In Wings - 18 Count', 'Baked Bone-In Wings - 36 Count',
  'Baked Boneless Wings - 8 Count', 'Baked Boneless Wings - 16 Count', 'Baked Boneless Wings - 24 Count', 'Baked Boneless Wings - 48 Count',
];
export const PER_100G = ['Ketchup Dip Cup', 'Cinnamon Sticks White Icing Dip'];
export const SOURCE_ERRORS: string[] = [];

type CalcIngredient = Record<string, unknown> & { name: string };
type CalcDefault = { ingredient_id: number | string; quantity: number; serving_size: number; serving_weight_grams: number };
type CalcItem = { name: string; category_id: number | string; serving_unit_quantity?: unknown; serving_unit_name?: unknown };
type Calculator = {
  mainDropdown?: Array<{ id: number | string; name: string; preview_only: unknown }>;
  items?: Record<string, CalcItem>;
  ingredients?: Record<string, CalcIngredient>;
  itemIngredients?: Record<string, Array<{ ingredient_id: number | string }>>;
  itemDefaultIngredients?: Record<string, Record<string, CalcDefault> | unknown[]>;
};

const LIMITED = /\s*\(Limited Time\)/i;

export function cleanName(raw: string): string {
  const name = decodeEntities(raw).replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
  if (/&#?[a-zA-Z0-9]+;/.test(name)) throw new Error(`pizza-hut-us: "${name}" holds an entity lib/text.ts does not decode`);
  return name;
}

/** "(Limited Time)" leaves the name and marks the row limited (PH8). */
export function limitedOf(clean: string): { name: string; limited: boolean } {
  return LIMITED.test(clean) ? { name: clean.replace(LIMITED, '').replace(/\s+/g, ' ').trim(), limited: true } : { name: clean, limited: false };
}

const FL_OZ = /^(.*\S)\s*\((\d+) fl oz\)$/i;
/** "Pepsi (20 fl oz)" -> name "Pepsi", variant "size=20oz"; any other name is kept whole. */
export function nameAndVariant(clean: string): { name: string; variant: string | null } {
  const m = FL_OZ.exec(clean);
  return m ? { name: m[1], variant: `size=${m[2]}oz` } : { name: clean, variant: null };
}

/** A slice of a pizza category: the specialty + " Slice" and the crust / menu / serving / size variant (PH7). */
export function pizzaRow(clean: string, category: string): { name: string; variant: string } {
  const cat = PIZZA_CATEGORIES[category];
  if (!cat) throw new Error(`pizza-hut-us: pizza category "${category}" is not in PIZZA_CATEGORIES`);
  const at = clean.indexOf(' - ');
  if (at <= 0) throw new Error(`pizza-hut-us: pizza "${clean}" has no " - " between the specialty and the crust`);
  const specialty = clean.slice(0, at).replace(/ Pizza$/, '');
  const variant = [`crust=${cat.crust}`, ...(cat.menu ? [`menu=${cat.menu}`] : []), 'serving=1 slice', ...(cat.size ? [`size=${cat.size}`] : [])].join(';');
  return { name: `${specialty} Slice`, variant };
}

/** PH12: the serving units that are one piece of something. */
export const PIECE_UNITS = ['slice', 'square', 'roll', 'stick', 'pie', 'piece'];
/** PH12: a non-pizza name for the piece the file serves (`unit`, quantity `qty`); any other row keeps its name. */
export function pieceName(name: string, qty: unknown, unit: unknown): string {
  const u = String(unit ?? '').trim().toLowerCase();
  if (qty !== 1 || !PIECE_UNITS.includes(u) || /\(1\)/.test(name)) return name;
  const words = name.split(' ');
  const last = words[words.length - 1];
  if (words.some((w) => w.toLowerCase().endsWith(u))) return name;
  if (last.toLowerCase() === `${u}s`) return [...words.slice(0, -1), last.slice(0, -1)].join(' ');
  return `${name} ${u[0].toUpperCase()}${u.slice(1)}`;
}

export function readCalculator(body: string): Calculator {
  let data: { calculator?: Calculator };
  try {
    data = JSON.parse(body) as { calculator?: Calculator };
  } catch (e) {
    throw new Error(`pizza-hut-us: calculator body is not JSON (${(e as Error).message})`);
  }
  const c = data?.calculator;
  if (!c || typeof c.items !== 'object' || typeof c.ingredients !== 'object' || !Array.isArray(c.mainDropdown)) {
    throw new Error('pizza-hut-us: no calculator items, ingredients or mainDropdown');
  }
  return c;
}

const asNumber = (v: unknown, where: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`pizza-hut-us: ${where} is not a number`);
  return v;
};

/** The calculator's ingredient as the INM modifier shape defaultParts() reads. */
function modifierOf(id: string, g: CalcIngredient): NixModifier {
  const nutrition: Record<string, number | null> = { servingWeight: typeof g.serving_weight === 'number' ? g.serving_weight : 0 };
  for (const [cf, mf] of CALC_FIELDS) nutrition[mf] = asNumber(g[cf], `ingredient ${g.name} ${cf}`);
  return { id, name: g.name, nutrition };
}

const unitOf = (g: CalcIngredient): string => String(g.serving_unit_name ?? '').trim().toLowerCase();
const isGrams = (g: CalcIngredient): boolean => /^grams?$/.test(unitOf(g));
const isPer100g = (g: CalcIngredient): boolean => g.serving_weight === 100
  && ((isGrams(g) && g.serving_unit_quantity === 100) || (unitOf(g) === 'oz' && g.serving_unit_quantity === 3.5274));

const adapter: ChainAdapter = {
  chain: 'pizza-hut-us',
  chainName: 'Pizza Hut',
  country: 'US',
  route: 'nutritionix',
  sources: [
    { id: CALC, kind: 'nutritionix', url: `https://d2eawub7utcl6.cloudfront.net/${CALC_PATH}`, landingUrl: PAGE_URL, file: 'calculator.json' },
    { id: PAGE, kind: 'nutritionix', url: PAGE_URL, landingUrl: PAGE_URL, file: 'page.html' },
  ],
  sourceDate(id, body) {
    if (id !== PAGE) return null;
    const m = /Last Updated:<\/strong>\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(body);
    if (!m) throw new Error('pizza-hut-us: the page prints no "Last Updated: MM/DD/YYYY"');
    return `${m[3]}-${m[1]}-${m[2]}`;
  },
  parse(bodies) {
    if (!(bodies[PAGE] ?? '').includes(CALC_PATH)) throw new Error(`pizza-hut-us: the calculator page does not load ${CALC_PATH}`);
    const c = readCalculator(bodies[CALC]);
    const preview = new Map<string, boolean>();
    const catName = new Map<string, string>();
    for (const d of c.mainDropdown ?? []) {
      if (d.preview_only !== 0 && d.preview_only !== 1) throw new Error(`pizza-hut-us: category "${d.name}" has preview_only ${String(d.preview_only)}`);
      preview.set(String(d.id), d.preview_only === 1);
      catName.set(String(d.id), d.name);
    }
    const ing = c.ingredients ?? {};
    const mods: NixModifier[] = Object.keys(ing).map((id) => modifierOf(id, ing[id]));
    const book = defaultParts('pizza-hut-us', 'pizza-hut-', mods, cleanName);
    const items = new Map<string, ChainItem>();
    const wings = new Set<string>();
    const per100 = new Set<string>();
    const errors = new Set<string>();
    let placeholders = 0;
    const add = (item: ChainItem, limited: boolean): void => {
      if (items.has(item.key)) throw new Error(`pizza-hut-us: item ${item.key} appears twice`);
      const availability: ChainAvailability | undefined = limited ? 'limited' : undefined;
      items.set(item.key, availability ? { ...item, availability } : item);
    };
    const ids = Object.keys(c.items ?? {}).sort((a, b) => Number(a) - Number(b));
    for (const iid of ids) {
      const it = (c.items ?? {})[iid];
      const cat = String(it.category_id);
      if (!preview.has(cat)) throw new Error(`pizza-hut-us: item "${it.name}" has category ${cat}, not in mainDropdown`);
      if (preview.get(cat)) continue;
      const category = limitedOf(cleanName(catName.get(cat) ?? ''));
      const rawDefs = c.itemDefaultIngredients?.[iid];
      const defs = rawDefs && !Array.isArray(rawDefs) ? Object.values(rawDefs) : [];
      if (defs.length > 0) {
        const clean = cleanName(it.name);
        if (PLACEHOLDER.test(clean)) {
          placeholders++;
          continue;
        }
        const links = [...defs].sort((a, b) => Number(a.ingredient_id) - Number(b.ingredient_id));
        if (links.some((d) => d.quantity !== 1)) {
          if (!WINGS.includes(clean)) throw new Error(`pizza-hut-us: "${clean}" has a default of quantity other than 1 and is not in WINGS`);
          wings.add(clean);
          continue;
        }
        const key = `pizza-hut-${slugify(clean)}`;
        if (SOURCE_ERRORS.includes(key)) {
          errors.add(key);
          continue;
        }
        const sum: Record<string, number> = {};
        for (const d of links) {
          const g = ing[String(d.ingredient_id)];
          if (!g) throw new Error(`pizza-hut-us: ${clean} default ingredient ${d.ingredient_id} is not in ingredients`);
          const sw = typeof g.serving_weight === 'number' ? g.serving_weight : 0;
          const f = sw > 0 && typeof d.serving_weight_grams === 'number' ? d.serving_weight_grams / sw : d.serving_size;
          for (const [cf] of CALC_FIELDS) sum[cf] = (sum[cf] ?? 0) + asNumber(g[cf], `ingredient ${g.name} ${cf}`) * f;
        }
        const nixLinks: NixLink[] = links.map((d) => ({ id: d.ingredient_id, quantity: d.quantity, servingSize: d.serving_size, servingWeightGrams: d.serving_weight_grams }));
        const parts = book.parts(clean, nixLinks);
        const values: Partial<Panel> = { addedSugarG: null };
        for (const [cf, , field, rule] of CALC_FIELDS) values[field] = fdaRound(rule, sum[cf]);
        const own = limitedOf(clean);
        const { name, variant } = category.name.startsWith('Pizza - ') ? pizzaRow(own.name, category.name)
          : nameAndVariant(pieceName(own.name, it.serving_unit_quantity, it.serving_unit_name));
        add({ key, name, aliases: [], variant, servingG: null, panel: panelOf(values), sourceId: CALC, parts }, own.limited || category.limited);
        continue;
      }
      for (const link of c.itemIngredients?.[iid] ?? []) {
        const g = ing[String(link.ingredient_id)];
        if (!g) throw new Error(`pizza-hut-us: ${it.name} ingredient ${link.ingredient_id} is not in ingredients`);
        const clean = cleanName(g.name);
        if (isPer100g(g)) {
          if (!PER_100G.includes(clean)) throw new Error(`pizza-hut-us: "${clean}" is served per 100 g and is not in PER_100G`);
          per100.add(clean);
          continue;
        }
        const values: Partial<Panel> = { addedSugarG: null };
        for (const [cf, , field, rule] of CALC_FIELDS) values[field] = fdaRound(rule, asNumber(g[cf], `ingredient ${clean} ${cf}`));
        const sw = typeof g.serving_weight === 'number' && g.serving_weight > 0 && isGrams(g) ? g.serving_weight : null;
        const own = limitedOf(clean);
        const { name, variant } = nameAndVariant(pieceName(own.name, g.serving_unit_quantity, g.serving_unit_name));
        add({ key: `pizza-hut-${slugify(clean)}`, name, aliases: [], variant, servingG: sw, panel: panelOf(values), sourceId: CALC, parts: [] }, own.limited || category.limited);
      }
    }
    if (placeholders === 0) throw new Error('pizza-hut-us: no "*Create your own" placeholder in the calculator (PLACEHOLDER is stale)');
    for (const w of WINGS) if (!wings.has(w)) throw new Error(`pizza-hut-us: WINGS entry "${w}" is not in the calculator`);
    for (const p of PER_100G) if (!per100.has(p)) throw new Error(`pizza-hut-us: PER_100G entry "${p}" is not in the calculator`);
    for (const k of SOURCE_ERRORS) if (!errors.has(k)) throw new Error(`pizza-hut-us: SOURCE_ERRORS entry ${k} is not a build in the calculator`);
    return { items: [...items.values()], components: book.components() };
  },
  spotChecks: [
    // [item key, kcal, protein, carbs, fat, sat fat, trans fat, chol, sodium, fiber, sugar]: the 2025 INM file's panel through fdaRound
    ['pepperoni-medium-thin-n-crispy-slice', 200, 9, 22, 9, 4, 0, 25, 470, 1, 3],
    ['cheese-large-thin-n-crispy-slice', 250, 13, 29, 9, 5, 0, 30, 580, 2, 5],
    ['pepperoni-caulicrust-slice', 190, 7, 18, 11, 4, 0, 30, 390, 1, 2],
    ['oven-baked-italian-meats-pasta', 850, 35, 97, 36, 15, 1, 85, 1640, 8, 17],
    ['meat-lover-s-pizza-hut-half-melt', 560, 25, 48, 30, 12, 0.5, 65, 1380, 4, 9],
    ['triple-chocolate-brownie', 230, 3, 34, 10, 3.5, 0, 15, 80, 2, 25],
    ['p-zone-pepperoni-with-marinara-sauce', 970, 42, 123, 34, 16, 1, 85, 1780, 9, 8],
    ['pepsi-20-fl-oz', 250, 0, 69, 0, 0, 0, 0, 55, 0, 69],
  ].map(([k, kcal, proteinG, carbsG, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, fiberG, sugarG]) => ({
    id: `${k as string}-inm-2025`, itemKey: `pizza-hut-${k as string}`, removeComponentKeys: [], addParts: [],
    observed: panelOf({ kcal, proteinG, carbsG, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, fiberG, sugarG } as Partial<Panel>),
    observedAt: '2026-12-06', where: INM,
  })),
};

export default adapter;
