/**
 * Little Caesars (US), ITEMS with the full published panel, FIRST CUT: the "PRODUCT ALLERGEN INFORMATION" guide, a
 * 7-page PDF at https://littlecaesars.com/static/usnutritionguide.pdf on the chain's own host (s481 seat-chains4,
 * 2026-12-05; littlecaesars.com/en-us/ is a script-rendered shell, so no script saw the page that links it). The PDF is
 * read by `scripts/chains/pdf-text.ts` (the scripts-only pdfjs-dist devDependency) into a text-layout TSV, and that TSV
 * is this adapter's only source body: its raw directory keeps the PDF, the TSV and a fetch.json whose sha256 is the
 * TSV's (the PDF's own sha256 is on the TSV's first line). Never run fetch-sources.ts for this chain: it would save the
 * PDF's bytes under the TSV's name (and the header check throws). Modelled on popeyes-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-4, 2026-12-05):
 *  R1 The TSV's first two lines are the pdf-text v1 header. The guide has PAGES pages. The rotated runs (r = 1) of
 *     pages 1-3, in x order, are exactly HEADER (11 nutrient labels, then 5 allergen labels); pages 4-7 (ingredient
 *     prose) have none. Any other labels throw. Pages 4-7 are not read.
 *  R2 Page 3 is the toppings builder ("ADD CALORIES TO BASE PIZZA") and the meal calorie ranges: not items, not read;
 *     its label line must start with "TOPPINGS", else throw. Pages 1 and 2 are read.
 *  R3 Rows: the unrotated runs of one page, top to bottom, a run joining the row when its y is within ROW_DY of the run
 *     before it. The label line and everything above it is page furniture. Runs left of NAME_MAX_X are the name; runs
 *     from NAME_MAX_X to TICK_MIN_X are numbers, each in the column whose label x is nearest its CENTRE (x + w / 2);
 *     runs right of TICK_MIN_X are allergen ticks ("a") and are not read. Two numbers in one column throw.
 *  R4 A row with no numbers is a SECTION heading (a key of SECTIONS), a line the guide prints with NO numbers (exactly
 *     the lines of NO_NUMBERS: left out), or a row of marks only (skipped); anything else throws.
 *  R5 A row of numbers with no name is a WRAPPED item (its name printed above and below it: the two Cookie Dough
 *     Brownies). Wrapped items are left out of this first cut; exactly WRAPPED_ROWS of them, else throw.
 *  R6 An item row has a name and 11 plain numbers, one per column (else throw). Calories from Fat is read and checked
 *     (not above Calories), not stored. addedSugarG is null (not published). servingG is null: the guide prints no
 *     weight, and every pizza row is ONE WHOLE LARGE PIZZA.
 *  R7 Names: the section's prefix and suffix around the printed name (SECTIONS: "Pepperoni" under LARGE CLASSIC PIZZAS
 *     is "Classic Pepperoni Pizza"); the " Pizza" suffix is not added to a name that already says Pizza. (R) and (TM)
 *     leave, spaces collapse. Parentheses stay ("Crazy Bread (8 bread sticks)").
 *  R8 A name ending "— at participating locations" (the guide's own words) is availability 'regional'; the phrase leaves
 *     the name.
 *  R9 Sections whose rule is null (MAKE IT STUFFED CRUST: "add to any pizza" rows; EXTRAS) are not items: left out.
 *  R10 Key "little-caesars-" + slugify(name); one key from two rows throws. No variants, components, parts or aliases.
 *  R11 SOURCE_ERRORS are left out, never fixed: Slices-N-Stix Bacon (2980 kcal against Atwater 2507) and the Ranch
 *      Caesar Dip (32 g sugar inside 4 g carbohydrate).
 *  R12 sourceDate null: the guide prints no date (only "(C)2026 LCE, Inc."), so the freshness gate falls back to fetchedAt.
 *  R13 Spot checks, FULL label: six rows typed by hand from the prep seat's reading of the TSV rows (s481 seat-chains4),
 *      never through this parser. They prove the PARSE (column order, names, marks), not the chain's numbers.
 * Nothing imports the menu file.
 */
import type { ChainAvailability, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Total Calories', 'Calories From Fat', 'Total Fat (G)', 'Saturated Fat (g)', 'Trans Fat (g)', 'Cholesterol (mg)',
  'Sodium (mg)', 'Total Carbohydrates (g)', 'Dietary Fiber (g)', 'Sugars (g)', 'Protein (g)',
  'Egg', 'Milk', 'Wheat', 'Soy', 'Other',
];
const PAGES = 7;
const ITEM_PAGES = [1, 2];
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const ROW_DY = 1.0;
const NAME_MAX_X = 200;
const TICK_MIN_X = 500;
const MARKS = new Set(['®', '™']);
/** Section heading -> [prefix, suffix] of the item name; null = not items (R9). */
export const SECTIONS: Record<string, [string, string] | null> = {
  'LARGE EXTRAMOSTBESTEST PIZZAS': ['ExtraMostBestest ', ' Pizza'],
  'LARGE SPECIALTY PIZZAS': ['', ' Pizza'],
  'LARGE CLASSIC PIZZAS': ['Classic ', ' Pizza'],
  'DETROIT-STYLE DEEP DISH PIZZAS': ['Detroit-Style Deep Dish ', ' Pizza'],
  'DETROIT-STYLE DEEP DISH PIZZAS SPECIALTY': ['Detroit-Style Deep Dish ', ' Pizza'],
  SIDES: ['', ''],
  'CAESAR WINGS': ['', ' Caesar Wings'],
  'CAESAR DIPS (serving size: 1 container)': ['', ' Caesar Dip'],
  'THIN CRUST PIZZAS': ['Thin Crust ', ' Pizza'],
  'MAKE IT STUFFED CRUST': null,
  EXTRAS: null,
};
/** R4: lines the guide prints with no numbers (verified blank on 2026-12-05: the PDF has no image on any page). */
export const NO_NUMBERS = [
  'Pretzel Crust Pizza with Pizza Sauce and Cheese', 'Old World Fanceroni Pepperoni',
  'Cookie Dough Brownie made with M&M’S', 'MINIS Chocolate Candies (full package)', 'Cookie Dough Brownie made with TWIX',
  'Cookie Bar Pieces (full package) Little Caesars Cookies (1 pack)', 'Zap Pak!', 'Parmesan Cheese Packet',
];
const WRAPPED_ROWS = 2;
const REGIONAL = /\s*—\s*at participating locations$/;
export const MARK_AVAILABILITY: ChainAvailability = 'regional';
const NUM = /^\d+(\.\d+)?$/;
/** R11: rows whose panel contradicts itself, left out and never fixed. Keys, as built by R10. */
export const SOURCE_ERRORS = ['little-caesars-slices-n-stix-bacon-pizza', 'little-caesars-ranch-caesar-dip'];

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; section: string; name: string; regional: boolean; cells: number[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('little-caesars-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`little-caesars-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

function clean(s: string): string {
  return s.replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
}

/** R1-R9: the guide's item rows, the left-out lines and rows it met. */
export function readGuide(tsv: string): { rows: GuideRow[]; noNumbers: string[]; wrapped: number; addOns: string[] } {
  const runs = readRuns(tsv);
  const pages = [...new Set(runs.map((r) => r.page))];
  if (pages.length !== PAGES) throw new Error(`little-caesars-us: ${pages.length} pages, not ${PAGES}`);
  const labelsBy = new Map<number, Run[]>();
  for (const page of pages) {
    const labels = runs.filter((r) => r.page === page && r.r === 1).sort((a, b) => a.x - b.x);
    const want = page <= 3 ? HEADER : [];
    if (labels.map((r) => r.text).join('|') !== want.join('|')) throw new Error(`little-caesars-us: page ${page} column labels are not the guide's`);
    labelsBy.set(page, labels);
  }
  const p3 = runs.filter((r) => r.page === 3 && r.r === 0 && r.y === labelsBy.get(3)![0].y).sort((a, b) => a.x - b.x);
  if (p3[0]?.text !== 'TOPPINGS') throw new Error('little-caesars-us: page 3 is not the toppings builder');
  const rows: GuideRow[] = [];
  const noNumbers: string[] = [];
  const addOns: string[] = [];
  let wrapped = 0;
  let section = '';
  for (const page of ITEM_PAGES) {
    const labels = labelsBy.get(page)!.slice(0, 11);
    const labelY = labels[0].y;
    const body = runs.filter((r) => r.page === page && r.r === 0).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Run[][] = [];
    for (const r of body) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last[last.length - 1].y - r.y) <= ROW_DY) last.push(r);
      else lines.push([r]);
    }
    for (const line of lines) {
      if (line[0].y >= labelY) continue;
      const cells = [...line].sort((a, b) => a.x - b.x);
      const text = clean(cells.filter((c) => c.x < NAME_MAX_X && !MARKS.has(c.text)).map((c) => c.text).join(' '));
      const numbers = cells.filter((c) => c.x >= NAME_MAX_X && c.x < TICK_MIN_X);
      const ticks = cells.filter((c) => c.x >= TICK_MIN_X);
      if (ticks.some((c) => c.text !== 'a')) throw new Error(`little-caesars-us: page ${page} has a tick column run that is not "a"`);
      if (numbers.length === 0) {
        if (text === '') continue;
        if (text in SECTIONS) { section = text; continue; }
        if (NO_NUMBERS.includes(text)) { noNumbers.push(text); continue; }
        throw new Error(`little-caesars-us: unknown row "${text}" on page ${page}`);
      }
      if (text === '') { wrapped++; continue; }
      if (!section) throw new Error(`little-caesars-us: row "${text}" before any section`);
      const where = `row "${text}" (${section}, page ${page})`;
      if (numbers.length !== 11) throw new Error(`little-caesars-us: ${where} has ${numbers.length} numbers, not 11`);
      const byColumn: number[] = [];
      for (const c of numbers) {
        if (!NUM.test(c.text)) throw new Error(`little-caesars-us: ${where} "${c.text}" is not a plain number`);
        const centre = c.x + c.w / 2;
        const col = labels.reduce((best, l, j) => (Math.abs(l.x - centre) < Math.abs(labels[best].x - centre) ? j : best), 0);
        if (byColumn[col] !== undefined) throw new Error(`little-caesars-us: ${where} has two numbers in column ${col}`);
        byColumn[col] = Number(c.text);
      }
      if (byColumn[1] > byColumn[0]) throw new Error(`little-caesars-us: ${where} calories from fat above calories`);
      if (SECTIONS[section] === null) { addOns.push(text); continue; }
      rows.push({ page, section, name: text.replace(REGIONAL, '').trim(), regional: REGIONAL.test(text), cells: byColumn });
    }
  }
  if (wrapped !== WRAPPED_ROWS) throw new Error(`little-caesars-us: ${wrapped} wrapped number rows, not ${WRAPPED_ROWS}`);
  return { rows, noNumbers, wrapped, addOns };
}

function itemOf(r: GuideRow): ChainItem {
  const [kcal, , fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG] = r.cells;
  const rule = SECTIONS[r.section]!;
  const suffix = rule[1] === ' Pizza' && /\bPizza\b/.test(r.name) ? '' : rule[1];
  const name = `${rule[0]}${r.name}${suffix}`;
  const panel: Panel = panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG });
  const it: ChainItem = { key: `little-caesars-${slugify(name)}`, name, aliases: [], variant: null, servingG: null, panel, sourceId: 'nutrition', parts: [] };
  if (r.regional) it.availability = MARK_AVAILABILITY;
  return it;
}

/** Typed by hand from the prep seat's reading of the TSV rows, every field named; see R13. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['classic-pepperoni-pizza', 'Pepperoni, LARGE CLASSIC PIZZAS, page 1', { kcal: 2300, fatG: 97, satFatG: 42, transFatG: 3, cholesterolMg: 230, sodiumMg: 5050, carbsG: 250, fiberG: 13, sugarG: 19, proteinG: 109 }],
  ['detroit-style-deep-dish-5-meat-feast-pizza', '5 Meat Feast, DETROIT-STYLE DEEP DISH PIZZAS SPECIALTY, page 1', { kcal: 3500, fatG: 172, satFatG: 69, transFatG: 4, cholesterolMg: 400, sodiumMg: 8140, carbsG: 322, fiberG: 16, sugarG: 23, proteinG: 171 }],
  ['slices-n-stix-jalapeno-pizza', 'Slices-N-Stix (R) Jalapeño, LARGE SPECIALTY PIZZAS, page 1', { kcal: 2330, fatG: 99, satFatG: 41, transFatG: 2.5, cholesterolMg: 205, sodiumMg: 6000, carbsG: 255, fiberG: 15, sugarG: 20, proteinG: 107 }],
  ['crazy-bread-8-bread-sticks', 'Crazy Bread (R) (8 bread sticks), SIDES, page 2', { kcal: 800, fatG: 22, satFatG: 4.5, transFatG: 0, cholesterolMg: 5, sodiumMg: 1290, carbsG: 128, fiberG: 5, sugarG: 6, proteinG: 25 }],
  ['zesty-cheese-bread-10-bread-sticks', 'Zesty Cheese Bread (10 bread sticks) — at participating locations, SIDES, page 2', { kcal: 1490, fatG: 71, satFatG: 24, transFatG: 1.5, cholesterolMg: 90, sodiumMg: 2540, carbsG: 158, fiberG: 7, sugarG: 10, proteinG: 55 }],
  ['garlic-parmesan-caesar-wings', 'Garlic Parmesan, CAESAR WINGS, page 2', { kcal: 670, fatG: 51, satFatG: 13, transFatG: 0, cholesterolMg: 290, sodiumMg: 2510, carbsG: 5, fiberG: 0, sugarG: 0, proteinG: 49 }],
];

const PDF_URL = 'https://littlecaesars.com/static/usnutritionguide.pdf';

const adapter: ChainAdapter = {
  chain: 'little-caesars-us',
  chainName: 'Little Caesars',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: PDF_URL, landingUrl: null, file: 'little-caesars-us.tsv' }],
  sourceDate() {
    return null;
  },
  parse(bodies) {
    const items = new Map<string, ChainItem>();
    for (const r of readGuide(bodies.nutrition ?? '').rows) {
      const it = itemOf(r);
      if (items.has(it.key)) throw new Error(`little-caesars-us: item ${it.key} comes from two rows`);
      items.set(it.key, it);
    }
    for (const k of SOURCE_ERRORS) {
      if (!items.delete(k)) throw new Error(`little-caesars-us: SOURCE_ERRORS key ${k} is not in the guide`);
    }
    return { items: [...items.values()], components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-guide`, itemKey: `little-caesars-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-05',
    where: `${PDF_URL}, the row ${row}, typed by hand from the prep seat's reading of the PDF text on 2026-12-05: a PARSE check, not a second source`,
  })),
};

export default adapter;
