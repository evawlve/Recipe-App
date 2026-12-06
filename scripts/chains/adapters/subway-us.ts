/**
 * Subway (US), ITEMS with the published panel and the published INGREDIENTS as components: the chain's own 4-page
 * "U.S. NUTRITION INFORMATION" PDF at SUBWAY_PDF_URL, linked from https://www.subway.com/en-us/menunutrition/nutrition
 * (s481 seat-chains11, 2026-12-06). The PDF is read by `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's
 * only source body; its raw directory keeps the PDF, the TSV and a fetch.json whose sha256 is the TSV's (the PDF's own
 * sha256 is on the TSV's first line). Never run fetch-sources.ts for this chain: it would save the PDF's bytes under the
 * TSV's name, and the harness User-Agent was not answered (the seat's one plain curl was). Modelled on portillos-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-11, 2026-12-06):
 *  S1 The TSV's first two lines are the pdf-text v1 header. Page 1 carries the one ROTATED header line: exactly HEADER
 *     (16 labels, x order), else throw; no other page has a rotated run. A number's column is the label whose x minus
 *     COL_OFFSET is within COL_TOL of the number's centre, else throw; each of the 16 columns is filled exactly once per row.
 *  S2 Lines. Runs on one page within ROW_DY of the line's first run are one line (a name prints 0.2 pt below its numbers).
 *     A line with numbers is a ROW: a name left of NAME_MAX_X and 16 cells, each a plain number or "<1", nothing else.
 *     A line without numbers is: a HEADING (SECTIONS, GROUP_RULES, CATEGORIES) with or without a printed NOTE beside it, a
 *     NOTE alone, page 1's TITLE or its date ("October 2026", at most once), or FURNITURE (the 2,000-calorie statement,
 *     the page-4 footnotes). Anything else throws. A section heading clears the group; a group heading sets it ("PROTEIN
 *     BOWLS" is printed as both, and is the group after it); a category heading (Cheesesteaks, Chicken, ...) is kept for S5.
 *  S3 Numbers. Stored: servingG (the printed grams), kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG,
 *     fiberG, sugarG, addedSugarG, proteinG. "<1" is null (less than one is not a number the chain stated; Five Guys R4).
 *     The four % DV columns are read and placed as numbers; the schema has no field for them. A row whose saturated or
 *     trans fat exceeds its total fat, or whose added sugars exceed its sugars, throws.
 *  S4 Names, by group (GROUP_RULES); the marks (®, ™, "*") leave the name. The guide prints every sandwich as ONE 6"
 *     serving ("Double values for footlong"): those rows (6" Sandwiches, Fresh Fit, both 6" breakfast breads) must start
 *     with 6", which reads "6-Inch" in the name, so a typed "6 inch" or "six inch" names the row and a typed "footlong"
 *     never does (no footlong row is invented). Other groups add their dish word to the name, before a " with " clause
 *     when there is one (Wrap, Protein Pocket, Salad, Protein Bowl, Pizza, Slider, Soup, Mini Sub; the breakfast breads
 *     "on Artisan Italian" / "on Artisan Flatbread"), so one filling in a wrap, a salad or a bowl is its own dish and a
 *     typed "wrap" names it. A slider's "(includes ...)" ingredient note leaves the name. Key "subway-" + slugify(name)
 *     + the group's key suffix. Variants: Fresh Fit menu=fresh fit (suffix fresh-fit), Kids' Mini Sub menu=kids (suffix
 *     kids), style=wrap / protein pocket / salad / protein bowl, bread=artisan italian / artisan flatbread, the 8" pizza
 *     size=8 inch, the soup size=8oz (its "(8 oz. bowl)"). Cookies & Sides as printed.
 *  S5 Availability: the legend "**At participating locations." must be printed; a row whose name, group heading or category
 *     heading carries "**" is 'regional' (Local Favorites, the three breakfast breads, the 8" pizzas, the soups, ...).
 *  S6 The 8" pizza rows are printed per WHOLE 8" pizza (293-330 g, one size only; no slice is printed): a pizza row, the
 *     Little Caesars shape of s481 SLICE-VS-PIE (#819), never a `serving=1/N pizza` fraction.
 *  S7 COMPONENTS: the BREADS & INGREDIENTS groups (Breads, Sandwich Condiments and Toppings, Seasonings and Spices,
 *     Vegetables, Cheese, Individual Proteins). Each row is one component, key "subway-" + slugify(name), removalKeys
 *     [the lowercase name without its parentheses], ONE portion with the printed grams and panel: label "1 bread" for
 *     Breads, else a trailing count "(3 rings)" / "(3 slices*)" / "(2 strips)" ... leaves the name and is the label,
 *     else "6 inch sandwich" (the guide prints these "Amount on 6\" sandwich or wrap"). 6"/9"/12" read "6-Inch" etc. A
 *     component has no availability field: its "**" is dropped. Two components with one key throw. Items have no parts:
 *     the guide prints each dish's panel whole and never which portions build it.
 *  S8 One key from two rows: equal panels fold into the first; different panels throw. No row is left out: the guide
 *     prints no catering, platter, party, giant-sub, "serves N", gallon or pick-your-own placeholder row, and every printed
 *     row passes the build's 4/4/9 gate (SOURCE_ERRORS is empty and stays a throw-if-unread list, the Portillo's P8 shape).
 *  S9 sourceDate: page 1 prints "October 2026" under the title -> 2026-10-01 (the first of the printed month); no generatedAt.
 *  S10 Spot checks, FULL label, typed by hand from the prep seat's OWN read of the PDF (Apple PDFKit cells, never
 *     pdf-text.ts or this parser). They prove the PARSE, not the chain's numbers.
 * D3 (attribution): nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainComponent, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Serving Size (g)', 'Calories', 'Total Fat (g)', 'Sat. Fat (g)', 'Trans Fat (g)*', 'Chol. (mg)', 'Sodium (mg)',
  'Carbohydrate(g)', 'Dietary Fiber (g)', 'Sugars (g)', 'Added Sugars (g)', 'Protein(g)', 'Vitamin A % DV',
  'Vitamin C % DV', 'Calcium % DV', 'Iron % DV',
];
export const SECTIONS = new Set([
  'SANDWICHES', 'WRAPS', 'SALADS', 'PROTEIN BOWLS', 'BREAKFAST & PIZZA & SLIDERS', 'BREADS & INGREDIENTS', 'DESSERTS & SIDES',
]);
export const CATEGORIES = new Set(['Cheesesteaks', 'Chicken', 'Italians', 'Deli Classics', 'Clubs', 'Local Favorites **']);

export type GroupRule = { kind: 'item'; six?: boolean; word?: string; variant?: string; suffix?: string } | { kind: 'component'; label: string };
/** S4 / S7: how each printed group names its rows. */
export const GROUP_RULES: Record<string, GroupRule> = {
  '6" Sandwiches': { kind: 'item', six: true },
  'Fresh Fit®': { kind: 'item', six: true, variant: 'menu=fresh fit', suffix: 'fresh-fit' },
  "Kids' Mini Sub": { kind: 'item', word: 'Mini Sub', variant: 'menu=kids', suffix: 'kids' },
  Wraps: { kind: 'item', word: 'Wrap', variant: 'style=wrap' },
  'Protein Pockets': { kind: 'item', word: 'Protein Pocket', variant: 'style=protein pocket' },
  Salads: { kind: 'item', word: 'Salad', variant: 'style=salad' },
  'PROTEIN BOWLS': { kind: 'item', word: 'Protein Bowl', variant: 'style=protein bowl' },
  'Egg Patty on 6" Artisan Italian **': { kind: 'item', six: true, word: 'on Artisan Italian', variant: 'bread=artisan italian' },
  'Egg Patty on 6" Artisan Flatbread **': { kind: 'item', six: true, word: 'on Artisan Flatbread', variant: 'bread=artisan flatbread' },
  'Egg Patty on 12" Wrap **': { kind: 'item', word: 'Wrap', variant: 'style=wrap' },
  '8" Pizza**': { kind: 'item', word: 'Pizza', variant: 'size=8 inch' },
  Sliders: { kind: 'item', word: 'Slider' },
  'Cookies & Sides': { kind: 'item' },
  'Soup** (8 oz. bowl)': { kind: 'item', word: 'Soup', variant: 'size=8oz' },
  Breads: { kind: 'component', label: '1 bread' },
  'Sandwich Condiments and Toppings': { kind: 'component', label: '6 inch sandwich' },
  'Seasonings and Spices': { kind: 'component', label: '6 inch sandwich' },
  Vegetables: { kind: 'component', label: '6 inch sandwich' },
  Cheese: { kind: 'component', label: '6 inch sandwich' },
  'Individual Proteins': { kind: 'component', label: '6 inch sandwich' },
};
/** Printed notes beside a heading or on a line of their own (x past NAME_MAX_X). */
export const NOTES = new Set([
  'Double values for footlong nutrition information (one footlong=two 6" servings)',
  'Values include multigrain bread and all the fresh vegetables',
  'Values include mini multigrain bread and all the fresh vegetables',
  'Values include 12" wrap, cheese, select fresh vegetables and footlong meat portion',
  'Values include 9" wrap (pocket), cheese, select fresh vegetables and suggested sauce',
  'Values include lettuce, spinach, tomatoes, onions, green peppers, cucumbers, olives, protein and cheese.',
  'Values do not include dressing unless noted.',
  'Values include footlong meat portion, lettuce, spinach, tomatoes, onions, green peppers, cucumbers and',
  'olives. Values do not include dressing or cheese unless noted',
  'Values include 6" Artisan Italian, egg and American cheese. Double values for footlong nutrition information',
  'Values include 6" Artisan Flatbread, egg and American cheese. Double values for footlong nutrition information',
  '(one footlong=two 6" servings)',
  'Values include wrap, egg and American cheese.',
  'Amount on 6" sandwich or Wrap. Double values for footlong nutrition information (one footlong=two 6"',
  'servings). Double sauce values for salad dressing portion',
  'Amount on 6" sandiwch or wrap',
  'Amount on 6" sandiwch, salad or wrap',
  'Amount on 6" sub or salad, double values for footlong or wrap',
]);
const TITLE = 'U.S. NUTRITION INFORMATION';
const LEGEND = '**At participating locations.';
export const FURNITURE = new Set([
  '2,000 calories a day is used for general nutrition advice, but calorie needs vary.',
  'A Registered Dietitian compiled this nutrition information from the following data: Nutrition analysis from approved food manufacturers, independent laboratories and the USDA Nutrient Database for Standard Reference. The nutrition information listed here',
  'is based on standard recipes and product formulations, however slight variations may occur due to season of the year, use of an alternate supplier, region of the country and/or small differences in product assembly. Nutrition information for these items are',
  'based on the most common formulas and ingredients.',
  '*Number of salami slces varies by build.',
  LEGEND,
  '1',
  'The gluten-free bread is manufactured in a gluten-free facility. However, other menu items and ingredients in our restaurants contain gluten and are prepared on shared equipment, so we cannot guarantee that our menu items are 100% gluten-free.',
]);
/** S8: printed panels that fail 4/4/9, left out by name (none in the October 2026 guide). */
export const SOURCE_ERRORS = new Set<string>([]);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DATE_LINE = new RegExp(`^(${MONTHS.join('|')}) (20\\d\\d)$`);
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const NAME_MAX_X = 265;
const COL_OFFSET = 5.35;
const COL_TOL = 1.5;
const ROW_DY = 1.0;
const CELL = /^(\d+|<1)$/;
const COUNT = /\s*\((\d+) (rings|slices|strips|chips|wheels)\*?\)$/;

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; group: string; category: string; name: string; cells: (number | null)[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('subway-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`subway-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

/** S1-S2: every printed row under its group, the date line and whether the "**" legend is printed. */
export function readGuide(tsv: string): { rows: GuideRow[]; date: string | null; legend: boolean } {
  const runs = readRuns(tsv);
  const labels = runs.filter((r) => r.r === 1).sort((a, b) => a.x - b.x);
  if (labels.some((r) => r.page !== 1)) throw new Error('subway-us: a rotated run outside page 1');
  if (labels.map((r) => r.text).join('|') !== HEADER.join('|')) throw new Error('subway-us: the page 1 header is not HEADER');
  const cols = labels.map((r) => r.x - COL_OFFSET);
  const rows: GuideRow[] = [];
  const dates: string[] = [];
  let legend = false;
  let group = '';
  let category = '';
  const pages = [...new Set(runs.map((r) => r.page))].sort((a, b) => a - b);
  for (const page of pages) {
    const flat = runs.filter((r) => r.page === page && r.r === 0).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Run[][] = [];
    for (const r of flat) {
      const cur = lines[lines.length - 1];
      if (cur && cur[0].y - r.y <= ROW_DY) cur.push(r);
      else lines.push([r]);
    }
    for (const line of lines) {
      const cells = [...line].sort((a, b) => a.x - b.x);
      const left = cells.filter((c) => c.x < NAME_MAX_X).map((c) => c.text).join(' ');
      const right = cells.filter((c) => c.x >= NAME_MAX_X);
      const nums = right.filter((c) => CELL.test(c.text));
      const where = `"${cells.map((c) => c.text).join(' ')}" on page ${page}`;
      if (nums.length === 0) {
        const note = right.map((c) => c.text).join(' ');
        if (left === '') {
          if (page === 1 && note === TITLE) continue;
          if (page === 1 && DATE_LINE.test(note)) { dates.push(note); continue; }
          if (NOTES.has(note)) continue;
          throw new Error(`subway-us: unknown line ${where}`);
        }
        if (note !== '' && !NOTES.has(note)) throw new Error(`subway-us: unknown line ${where}`);
        if (note === '' && FURNITURE.has(left)) { if (left === LEGEND) legend = true; continue; }
        if (SECTIONS.has(left)) { group = ''; category = ''; }
        if (left in GROUP_RULES) { group = left; category = ''; continue; }
        if (SECTIONS.has(left)) continue;
        if (CATEGORIES.has(left)) { category = left; continue; }
        throw new Error(`subway-us: unknown line ${where}`);
      }
      if (left === '' || right.length !== nums.length) throw new Error(`subway-us: unknown line ${where}`);
      if (!group) throw new Error(`subway-us: row "${left}" (page ${page}) before any group heading`);
      const filled: (number | null | undefined)[] = HEADER.map(() => undefined);
      for (const c of nums) {
        const centre = c.x + c.w / 2;
        const col = cols.findIndex((x) => Math.abs(x - centre) <= COL_TOL);
        if (col < 0) throw new Error(`subway-us: row "${left}" (page ${page}) cell "${c.text}" sits under no column`);
        if (filled[col] !== undefined) throw new Error(`subway-us: row "${left}" (page ${page}) has two numbers under "${HEADER[col]}"`);
        filled[col] = c.text === '<1' ? null : Number(c.text);
      }
      const missing = filled.findIndex((v) => v === undefined);
      if (missing >= 0) throw new Error(`subway-us: row "${left}" (page ${page}) has no number under "${HEADER[missing]}"`);
      rows.push({ page, group, category, name: left, cells: filled as (number | null)[] });
    }
  }
  if (dates.length > 1) throw new Error(`subway-us: ${dates.length} date lines on page 1`);
  return { rows, date: dates[0] ?? null, legend };
}

export function panelOfRow(r: GuideRow): Panel {
  const [, kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, addedSugarG, proteinG] = r.cells;
  const over = (part: number | null, whole: number | null) => part !== null && whole !== null && part > whole;
  if (over(satFatG, fatG) || over(transFatG, fatG)) throw new Error(`subway-us: row "${r.name}" prints more saturated or trans fat than total fat`);
  if (over(addedSugarG, sugarG)) throw new Error(`subway-us: row "${r.name}" prints more added sugars than sugars`);
  return panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, addedSugarG, proteinG });
}

/** The marks leave a printed name; spaces collapse. */
export function clean(name: string): string {
  return name.replace(/[®™]/g, '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
}

/** "Meatball Marinara with MVP ..." + "Salad" -> "Meatball Marinara Salad with MVP ...". */
const withWord = (name: string, word: string): string => {
  const at = name.indexOf(' with ');
  return at < 0 ? `${name} ${word}` : `${name.slice(0, at)} ${word}${name.slice(at)}`;
};
const inches = (name: string): string => name.replace(/^(\d+)" /, '$1-Inch ');

export function itemOf(r: GuideRow, legend: boolean): ChainItem {
  const rule = GROUP_RULES[r.group];
  if (rule.kind !== 'item') throw new Error(`subway-us: ${r.group} is not an item group`);
  let name = r.name.replace(/ \(includes [^)]*\)/, '');
  if (rule.six) {
    if (!/^6" /.test(name)) throw new Error(`subway-us: row "${r.name}" under ${r.group} is not printed as a 6" serving`);
    name = inches(name);
  } else if (/^\d+" /.test(name)) throw new Error(`subway-us: row "${r.name}" under ${r.group} prints a size`);
  name = clean(name);
  if (rule.word) name = withWord(name, rule.word);
  const key = ['subway', slugify(name), ...(rule.suffix ? [rule.suffix] : [])].join('-');
  const it: ChainItem = { key, name, aliases: [], variant: rule.variant ?? null, servingG: r.cells[0], panel: panelOfRow(r), sourceId: 'nutrition', parts: [] };
  if ([r.name, r.group, r.category].some((s) => s.includes('**'))) {
    if (!legend) throw new Error(`subway-us: row "${r.name}" carries "**" but the legend is not printed`);
    it.availability = 'regional';
  }
  return it;
}

export function componentOf(r: GuideRow): ChainComponent {
  const rule = GROUP_RULES[r.group];
  if (rule.kind !== 'component') throw new Error(`subway-us: ${r.group} is not a component group`);
  let name = inches(r.name);
  let label = rule.label;
  const m = COUNT.exec(name);
  if (m) { label = `${m[1]} ${m[2]}`; name = name.slice(0, m.index); }
  name = clean(name).replace(/,$/, '');
  const removal = name.replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
  return {
    key: `subway-${slugify(name)}`, name, removalKeys: [removal],
    portions: [{ label, grams: r.cells[0], panel: panelOfRow(r), sourceId: 'nutrition' }],
  };
}

const samePanel = (a: Panel, b: Panel): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Typed by hand from the prep seat's own PDFKit read of the PDF; see S10. A "<1" fiber is null (not compared). */
const SPOT: [string, string, Partial<Panel>][] = [
  ['6-inch-steak-philly', '6" Steak Philly, 6" Sandwiches / Cheesesteaks, page 1', { kcal: 510, fatG: 25, satFatG: 9, transFatG: 1, cholesterolMg: 85, sodiumMg: 1320, carbsG: 43, fiberG: 2, sugarG: 5, addedSugarG: 3, proteinG: 28 }],
  ['steak-philly-wrap', 'Steak Philly, WRAPS / Cheesesteaks, page 1', { kcal: 710, fatG: 35, satFatG: 11, transFatG: 1, cholesterolMg: 140, sodiumMg: 1970, carbsG: 56, fiberG: 3, sugarG: 5, addedSugarG: 3, proteinG: 46 }],
  ['black-forest-ham-mini-sub-kids', "Black Forest Ham, Kids' Mini Sub, page 1", { kcal: 180, fatG: 3, satFatG: 1, transFatG: 0, cholesterolMg: 15, sodiumMg: 480, carbsG: 28, fiberG: 3, sugarG: 4, addedSugarG: 3, proteinG: 11 }],
  ['grilled-chicken-salad', 'Grilled Chicken, SALADS / Chicken, page 2', { kcal: 450, fatG: 34, satFatG: 9, transFatG: 1, cholesterolMg: 95, sodiumMg: 580, carbsG: 12, fiberG: 4, sugarG: 5, addedSugarG: 0, proteinG: 26 }],
  ['b-m-t-protein-bowl', 'B.M.T.®, PROTEIN BOWLS / Italians, page 2', { kcal: 800, fatG: 66, satFatG: 22, transFatG: 2, cholesterolMg: 160, sodiumMg: 2230, carbsG: 14, fiberG: 3, sugarG: 6, addedSugarG: 2, proteinG: 38 }],
  ['6-inch-egg-and-cheese-on-artisan-flatbread', '6" Egg & Cheese, Egg Patty on 6" Artisan Flatbread **, page 3', { kcal: 440, fatG: 22, satFatG: 6, transFatG: 0, cholesterolMg: 250, sodiumMg: 810, carbsG: 42, fiberG: 2, sugarG: 3, addedSugarG: 2, proteinG: 18 }],
  ['pepperoni-pizza', 'Pepperoni, 8" Pizza**, page 3', { kcal: 780, fatG: 29, satFatG: 12, transFatG: 1, cholesterolMg: 70, sodiumMg: 1660, carbsG: 96, fiberG: 5, sugarG: 8, addedSugarG: 3, proteinG: 33 }],
  ['broccoli-cheddar-soup', 'Broccoli Cheddar**, Soup** (8 oz. bowl), page 4', { kcal: 200, fatG: 13, satFatG: 8, transFatG: 0, cholesterolMg: 45, sodiumMg: 960, carbsG: 16, fiberG: null, sugarG: 7, addedSugarG: 0, proteinG: 9 }],
];

const SUBWAY_PDF_URL = 'https://media.subway.com/dam/urn:aaid:aem:f20a4541-8c88-496b-940d-4aa8318cae26/original/as/us-nutrition-en.pdf';

const adapter: ChainAdapter = {
  chain: 'subway-us',
  chainName: 'Subway',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: SUBWAY_PDF_URL, landingUrl: 'https://www.subway.com/en-us/menunutrition/nutrition', file: 'subway-us.tsv' }],
  sourceDate(_id, body) {
    const { date } = readGuide(body);
    if (!date) return null;
    const [month, year] = date.split(' ');
    return `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}-01`;
  },
  parse(bodies) {
    const { rows, legend } = readGuide(bodies.nutrition ?? '');
    const seenErrors = new Set<string>();
    const items = new Map<string, ChainItem>();
    const components = new Map<string, ChainComponent>();
    for (const r of rows) {
      if (SOURCE_ERRORS.has(r.name)) { seenErrors.add(r.name); continue; }
      if (GROUP_RULES[r.group].kind === 'component') {
        const c = componentOf(r);
        if (components.has(c.key)) throw new Error(`subway-us: component ${c.key} comes from two rows`);
        components.set(c.key, c);
        continue;
      }
      const it = itemOf(r, legend);
      const prev = items.get(it.key);
      if (prev && !samePanel(prev.panel, it.panel)) throw new Error(`subway-us: item ${it.key} comes from two rows with different panels`);
      if (!prev) items.set(it.key, it);
    }
    for (const n of SOURCE_ERRORS) if (!seenErrors.has(n)) throw new Error(`subway-us: SOURCE_ERRORS row "${n}" is not in the guide`);
    return { items: [...items.values()], components: [...components.values()] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-guide`, itemKey: `subway-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-06',
    where: `${SUBWAY_PDF_URL}, the row ${row}, typed by hand from the prep seat's own PDFKit read of the PDF on 2026-12-06: a PARSE check, not a second source`,
  })),
};

export default adapter;
