/**
 * QDOBA Mexican Eats (US), ITEMS with the published panel and the published INGREDIENT PORTIONS as components: the
 * chain's own 5-page "Nutrition Facts 2026" PDF at QDOBA_PDF_URL (file name "Nutrition_11.3.26 (2).pdf" on the chain's
 * Contentful asset host), which the footer of https://www.qdoba.com/nutrition lists (s481 seat-chains12, 2026-12-06).
 * The PDF is read by `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's only source body; its raw
 * directory keeps the PDF, the TSV and a fetch.json whose sha256 is the TSV's (the PDF's own sha256 is on the TSV's
 * first line). Never run fetch-sources.ts for this chain: it would save the PDF's bytes under the TSV's name. Modelled
 * on subway-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-12, 2026-12-06):
 *  Q1 The TSV's first two lines are the pdf-text v1 header; the guide has PAGES pages. Every page prints the ROTATED
 *     column labels, exactly HEADER (14 labels, x order), and the TITLE once; nothing else is rotated. Page PAGES is the
 *     key page: it must print KEY_MARK, and nothing on it is a row (a number there throws).
 *  Q2 Lines. Runs on one page within ROW_DY of the line's first run are one line; the page marker ("1of5") leaves the
 *     line. The NAME is the runs left of NAME_MAX_X, joined with a space in x order. Right of it: at most one ALLERGEN
 *     code left of ALLERGEN_MAX_X (text, never stored), then the 13 numeric columns: a cell belongs to the label whose
 *     x minus COL_OFFSET is within COL_TOL of the cell's centre, each column filled once. A line is: a ROW (a name and
 *     13 cells, each a plain number, or all 13 "-"), a SECTION heading (SECTIONS; the two fluid-ounce sections print
 *     FLOZ_NOTE in the serving column), the TITLE, or, inside a RANGE section, a range line. Anything else throws.
 *  Q3 Numbers. Stored: servingG (the printed grams), kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG,
 *     fiberG, sugarG, proteinG. Calories from Fat and Potassium are read and placed, never stored; the guide prints no
 *     added sugars (null). A row whose saturated or trans fat exceeds its total fat throws. In the two fluid-ounce
 *     sections (and the milk rows printed under the bottled section on the next page) the serving column holds FLUID
 *     OUNCES, so servingG is null there, never grams.
 *  Q4 Country. The menu is the US one: a row marked "(CANADA)" or "(CANADA only)" leaves the menu (COUNTRY, counted); a
 *     "(US)" mark leaves the name. Availability: "(Select Locations)" or "*select locations only*" leaves the name and
 *     makes an item 'regional'; every dish under "Limited Time Offerings" is 'limited'. The vegan mark "(v)", the marks
 *     ®, ™ and "**", and a trailing comma leave the name.
 *  Q5 Left out, each counted and each rule throwing when it reads nothing (so a stale rule cannot hide): PLACEHOLDER
 *     rows (every cell "-", the name says "(refer to caloric range below)": "Mini Bowl", "Taco"); and every line under
 *     the two RANGE headings: the "Create Your Own QDOBA Kit" catering row "(Feeds 4-6) (cal. 1170 - 2090)" (CATERING,
 *     the #823 precedent) and the "Menu Board Entrée Calorie Ranges" rows (RANGE: a calorie range is never a panel). A
 *     line there that prints no "(cal ...)" throws. SOURCE_ERRORS (a printed panel that fails the build's Atwater gate,
 *     the CHAINS-3 / Five Guys R6b rule) are left out, never fixed: Seasoned Potatoes 2 oz (100 kcal against 4P+4C+9F
 *     52: 0 g fat, 12 g carbohydrate, 1 g protein) and Three Cheese Queso 4 oz (170 kcal against 197; its 2 oz row
 *     passes). A component left with no portion leaves the menu; an entry the guide no longer prints throws.
 *  Q6 COMPONENTS: the rows under "Ingredients for Entrées" and "Ingredients for Kids Items", and a row under "Limited
 *     Time Offerings" whose name prints a portion ("Chicken Tinga (3.5 oz)", "Tortilla Soup (4 oz)": a component has no
 *     availability field, so their limited mark is not stored). Component = the cleaned name without its printed
 *     portion; key "qdoba-" + slugify(name); removal key the lowercase name, brackets and commas as spaces. Portion
 *     label = the printed portion in canonical form ("4 oz", "0.12 oz", "5.5 inch"), else 'serving'; grams = the
 *     printed serving grams. Two printed portions of one ingredient are one component with two portions (Bacon 1 / 2 oz,
 *     Guacamole 2 / 4 oz, the kids 2 oz rows); an equal reprint folds (Flour Tortilla 5.5", Sour Cream 1 oz on both
 *     lists); one label with two panels throws. Names stay as printed: "Hand Smashed Guac" (kids) and "Hand Crafted
 *     Guacamole", "Grilled Chicken" (kids) and "Grilled Adobo Chicken" are kept apart.
 *  Q7 ITEMS: Signature Eats, the Limited Time Offerings dishes, drinks and Dessert, one row each. Fountain drinks print
 *     "(Reg)" / "(Lrg)" (or " Reg" / " Lrg"): the mark leaves the name and is size=regular / size=large. A printed
 *     bottle "(20 fl. oz.)" leaves the name and is size=20oz. The milks print "/ CA Standards" or "/ Fed Standards":
 *     standards=ca / standards=fed. A pack printed with its count keeps the count in the name and is billed whole
 *     ("Street Style Chicken Tacos (3) Flour" -> "Street Style Chicken Tacos (3)", tortilla=flour). Key "qdoba-" +
 *     slugify(name) + the variant values. One key from two rows: equal panels fold, different panels throw.
 *  Q8 sourceDate: the guide prints only "Nutrition Facts 2026" -> 2026-01-01, the first day of the printed year (the
 *     Subway S9 first-of-the-printed-period rule); no generatedAt.
 *  Q9 Spot checks, FULL label, typed by hand from the prep seat's OWN read of the PDF (Apple PDFKit, never pdf-text.ts
 *     or this parser). They prove the PARSE, not the chain's numbers.
 * D3 (attribution): nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainAvailability, ChainComponent, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Allergens', 'Serving Size (g)', 'Calories per Serving', 'Calories from Fat', 'Total Fat (g)', 'Saturated Fat (g)',
  'Trans Fat (g)', 'Cholesterol (mg)', 'Total Carbohydrate (g)', 'Dietary Fiber (g)', 'Sugar (g)', 'Protein (g)',
  'Sodium (mg)', 'Potassium (mg)',
];
export type Section = { kind: 'component' | 'item' | 'range'; flOz?: boolean; limited?: boolean };
/** Q2: the printed section headings and how each one's rows are read. */
export const SECTIONS: Record<string, Section> = {
  'Ingredients for Entrées': { kind: 'component' },
  'Signature Eats®': { kind: 'item' },
  'Small Bites': { kind: 'item' },
  'Limited Time Offerings': { kind: 'item', limited: true },
  'Ingredients for Kids Items': { kind: 'component' },
  'Fountain Beverages (fl. oz)': { kind: 'item', flOz: true },
  'Bottled Beverages (fl.oz)': { kind: 'item', flOz: true },
  Dessert: { kind: 'item' },
  'Create Your Own QDOBA Kit Calorie Ranges**': { kind: 'range' },
  'Menu Board Entrée Calorie Ranges**': { kind: 'range' },
};
export const TITLE = 'Nutrition Facts 2026';
const FLOZ_NOTE = 'Fl. oz.';
const KEY_MARK = 'Allergen Key';
export const PAGES = 5;
const NAME_MAX_X = 190;
const ALLERGEN_MAX_X = 230;
const COL_OFFSET = 2.0;
const COL_TOL = 1.0;
const ROW_DY = 1.0;
const CELL = /^\d+(\.\d+)?$/;
const ALLERGEN = /^(-|(?:Se|[SEFMPCTWG])+\*?)$/;
const PAGE_MARK = /^\d+of\d+$/;
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;

/** Q4: marks read off a printed name. */
const CANADA = /\s*\((?:CANADA|CANADA only)\)/;
const US_MARK = /\s*\(US\)/;
const SELECT = /\s*(?:\(Select Locations\)|\*select locations only\*)/;
const VEGAN = /\s*\(v\)/;
/** Q5 */
export const PLACEHOLDER = '(refer to caloric range below)';
const CAL_RANGE = /\(\s*cal\.?\s+\d/i;
const FEEDS = /\(Feeds \d+-\d+\)/;
/** Q6 / Q7: printed portions and sizes. */
const PORTION_OZ = /\s*\(\s*(\d*\.?\d+)\s*oz\.?\s*\)/;
const PORTION_INCH = /\s*\((\d+(?:\.\d+)?)"\)/;
const FL_OZ = /\s*\((\d+(?:\.\d+)?)\s*fl\.?\s*oz\.?\)/i;
const FOUNTAIN = /\s*(?:\((Reg|Lrg)\)|\s(Reg|Lrg))$/;
const STANDARDS = /\s*\/\s*(CA|Fed) Standards$/;
const PACK = /^(.*\(\d+\)) (Flour)$/;
/** Q5: "component key|portion label" of each printed panel that fails the Atwater gate. */
export const SOURCE_ERRORS = ['qdoba-seasoned-potatoes|2 oz', 'qdoba-three-cheese-queso|4 oz'];

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; section: string; name: string; cells: (number | null)[]; placeholder: boolean };
export type Guide = { rows: GuideRow[]; ranges: { section: string; text: string }[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('qdoba-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`qdoba-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

/** Q1-Q2: every printed row under its section, and the range lines. */
export function readGuide(tsv: string): Guide {
  const runs = readRuns(tsv);
  const pages = [...new Set(runs.map((r) => r.page))].sort((a, b) => a - b);
  if (pages.join(',') !== Array.from({ length: PAGES }, (_, i) => i + 1).join(',')) throw new Error(`qdoba-us: pages ${pages.join(',')}, not 1-${PAGES}`);
  const rows: GuideRow[] = [];
  const ranges: Guide['ranges'] = [];
  let section = '';
  let titles = 0;
  let key = false;
  for (const page of pages) {
    const labels = runs.filter((r) => r.page === page && r.r === 1).sort((a, b) => a.x - b.x);
    if (labels.map((r) => r.text).join('|') !== HEADER.join('|')) throw new Error(`qdoba-us: the page ${page} header is not HEADER`);
    const cols = labels.map((r) => r.x - COL_OFFSET);
    const flat = runs.filter((r) => r.page === page && r.r === 0 && !PAGE_MARK.test(r.text)).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Run[][] = [];
    for (const r of flat) {
      const cur = lines[lines.length - 1];
      if (cur && cur[0].y - r.y <= ROW_DY) cur.push(r);
      else lines.push([r]);
    }
    for (const line of lines) {
      const cells = [...line].sort((a, b) => a.x - b.x);
      const name = cells.filter((c) => c.x < NAME_MAX_X).map((c) => c.text).join(' ');
      const right = cells.filter((c) => c.x >= NAME_MAX_X);
      const all = cells.map((c) => c.text).join(' ');
      const where = `"${all}" on page ${page}`;
      if (page === PAGES) {
        if (right.some((c) => CELL.test(c.text))) throw new Error(`qdoba-us: a number on the key page: ${where}`);
        if (name === TITLE) titles++;
        if (name === KEY_MARK) key = true;
        continue;
      }
      if (name === TITLE && right.length === 0) { titles++; continue; }
      if (name in SECTIONS && (right.length === 0 || (SECTIONS[name].flOz === true && right.length === 1 && right[0].text === FLOZ_NOTE))) {
        section = name;
        continue;
      }
      if (section !== '' && SECTIONS[section].kind === 'range') {
        if (!CAL_RANGE.test(all)) throw new Error(`qdoba-us: a line under ${section} prints no calorie range: ${where}`);
        ranges.push({ section, text: all });
        continue;
      }
      if (section === '' || name === '') throw new Error(`qdoba-us: unknown line ${where}`);
      const allergen = right.filter((c) => c.x < ALLERGEN_MAX_X);
      if (allergen.length > 1 || allergen.some((c) => !ALLERGEN.test(c.text))) throw new Error(`qdoba-us: unknown line ${where}`);
      const nums = right.filter((c) => c.x >= ALLERGEN_MAX_X);
      const filled: (number | null | undefined)[] = HEADER.slice(1).map(() => undefined);
      for (const c of nums) {
        if (!CELL.test(c.text) && c.text !== '-') throw new Error(`qdoba-us: unknown line ${where}`);
        const centre = c.x + c.w / 2;
        const col = cols.findIndex((x) => Math.abs(x - centre) <= COL_TOL);
        if (col < 1) throw new Error(`qdoba-us: row "${name}" (page ${page}) cell "${c.text}" sits under no number column`);
        if (filled[col - 1] !== undefined) throw new Error(`qdoba-us: row "${name}" (page ${page}) has two cells under "${HEADER[col]}"`);
        filled[col - 1] = c.text === '-' ? null : Number(c.text);
      }
      const missing = filled.findIndex((v) => v === undefined);
      if (missing >= 0) throw new Error(`qdoba-us: row "${name}" (page ${page}) has no cell under "${HEADER[missing + 1]}"`);
      const dashes = nums.filter((c) => c.text === '-').length;
      if (dashes > 0 && dashes !== nums.length) throw new Error(`qdoba-us: row "${name}" (page ${page}) mixes numbers and "-"`);
      rows.push({ page, section, name, cells: filled as (number | null)[], placeholder: dashes > 0 });
    }
  }
  if (titles !== PAGES) throw new Error(`qdoba-us: the title is printed on ${titles} pages, not ${PAGES}`);
  if (!key) throw new Error(`qdoba-us: page ${PAGES} does not print "${KEY_MARK}"`);
  return { rows, ranges };
}

/** Q3: cells are serving, kcal, kcal from fat, fat, sat fat, trans fat, chol, carbs, fiber, sugar, protein, sodium, potassium. */
export function panelOfRow(r: GuideRow): Panel {
  const [, kcal, , fatG, satFatG, transFatG, cholesterolMg, carbsG, fiberG, sugarG, proteinG, sodiumMg] = r.cells;
  const over = (part: number | null, whole: number | null) => part !== null && whole !== null && part > whole;
  if (over(satFatG, fatG) || over(transFatG, fatG)) throw new Error(`qdoba-us: row "${r.name}" prints more saturated or trans fat than total fat`);
  return panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, addedSugarG: null, proteinG });
}

export type Cleaned = { name: string; canada: boolean; regional: boolean };
/** Q4: the marks leave a printed name; spaces collapse. */
export function clean(printed: string): Cleaned {
  const canada = CANADA.test(printed);
  let name = printed.replace(CANADA, '').replace(US_MARK, '');
  const regional = SELECT.test(name);
  name = name.replace(SELECT, '').replace(VEGAN, '').replace(/[®™]/g, '').replace(/\*\*/g, '');
  name = name.replace(/\s+/g, ' ').trim().replace(/,$/, '');
  return { name, canada, regional };
}

const num = (s: string): string => String(Number(s));

/** Q6: "Black Beans (4 oz.)" -> { name: "Black Beans", label: "4 oz" }; "Flour Tortilla (5.5")" -> "5.5 inch". */
export function portionOf(name: string): { name: string; label: string } {
  const oz = PORTION_OZ.exec(name);
  if (oz) return { name: name.replace(PORTION_OZ, '').replace(/\s+/g, ' ').trim().replace(/,$/, ''), label: `${num(oz[1])} oz` };
  const inch = PORTION_INCH.exec(name);
  if (inch) return { name: name.replace(PORTION_INCH, '').trim(), label: `${num(inch[1])} inch` };
  return { name, label: 'serving' };
}

/** Q7: the item's name and variant pairs. */
export function itemNameOf(name: string): { name: string; variant: Record<string, string> } {
  const v: Record<string, string> = {};
  let n = name;
  const std = STANDARDS.exec(n);
  if (std) { v.standards = std[1].toLowerCase(); n = n.replace(STANDARDS, ''); }
  const fl = FL_OZ.exec(n);
  if (fl) { v.size = `${num(fl[1])}oz`; n = n.replace(FL_OZ, ''); }
  const f = FOUNTAIN.exec(n);
  if (f) { v.size = (f[1] ?? f[2]) === 'Reg' ? 'regular' : 'large'; n = n.replace(FOUNTAIN, ''); }
  const pack = PACK.exec(n);
  if (pack) { v.tortilla = pack[2].toLowerCase(); n = pack[1]; }
  return { name: n.replace(/\s+/g, ' ').trim(), variant: v };
}

const samePanel = (a: Panel, b: Panel): boolean => JSON.stringify(a) === JSON.stringify(b);

export type Counts = { rows: number; items: number; components: number; portions: number; folded: number; canada: number; placeholder: number; catering: number; range: number; sourceErrors: number };

/** Q3-Q7: the menu and its counts. */
export function buildMenu(tsv: string): { items: ChainItem[]; components: ChainComponent[]; counts: Counts } {
  const { rows, ranges } = readGuide(tsv);
  const items = new Map<string, ChainItem>();
  const components = new Map<string, ChainComponent>();
  const c: Counts = { rows: rows.length, items: 0, components: 0, portions: 0, folded: 0, canada: 0, placeholder: 0, catering: 0, range: 0, sourceErrors: 0 };
  for (const r of ranges) {
    if (FEEDS.test(r.text)) c.catering++;
    else c.range++;
  }
  for (const r of rows) {
    const sec = SECTIONS[r.section];
    if (r.placeholder) {
      if (!r.name.includes(PLACEHOLDER)) throw new Error(`qdoba-us: row "${r.name}" prints "-" cells but is not a placeholder`);
      c.placeholder++;
      continue;
    }
    if (r.name.includes(PLACEHOLDER)) throw new Error(`qdoba-us: placeholder "${r.name}" prints numbers`);
    const cl = clean(r.name);
    if (cl.canada) { c.canada++; continue; }
    const panel = panelOfRow(r);
    const portion = portionOf(cl.name);
    if (sec.kind === 'component' || (sec.limited === true && portion.label !== 'serving')) {
      const key = `qdoba-${slugify(portion.name)}`;
      const comp = components.get(key) ?? { key, name: portion.name, removalKeys: [portion.name.toLowerCase().replace(/[(),]/g, ' ').replace(/\s+/g, ' ').trim()], portions: [] };
      const prev = comp.portions.find((p) => p.label === portion.label);
      if (SOURCE_ERRORS.includes(`${key}|${portion.label}`)) {
        c.sourceErrors++;
        components.set(key, comp);
        continue;
      }
      if (prev) {
        if (!samePanel(prev.panel, panel) || prev.grams !== r.cells[0]) throw new Error(`qdoba-us: component ${key} portion "${portion.label}" comes from two rows with different panels`);
        c.folded++;
      } else comp.portions.push({ label: portion.label, grams: r.cells[0], panel, sourceId: 'nutrition' });
      components.set(key, comp);
      continue;
    }
    if (sec.kind !== 'item') throw new Error(`qdoba-us: row "${r.name}" under ${r.section}`);
    const { name, variant } = itemNameOf(cl.name);
    const keys = Object.keys(variant).sort();
    const key = ['qdoba', slugify(name), ...keys.map((k) => slugify(variant[k]))].join('-');
    const it: ChainItem = {
      key, name, aliases: [], variant: keys.length ? keys.map((k) => `${k}=${variant[k]}`).join(';') : null,
      servingG: sec.flOz === true ? null : r.cells[0], panel, sourceId: 'nutrition', parts: [],
    };
    const availability: ChainAvailability | null = cl.regional && sec.limited ? 'regional-or-limited' : cl.regional ? 'regional' : sec.limited ? 'limited' : null;
    if (availability) it.availability = availability;
    const prev = items.get(key);
    if (prev) {
      if (!samePanel(prev.panel, it.panel)) throw new Error(`qdoba-us: item ${key} comes from two rows with different panels`);
      c.folded++;
      continue;
    }
    items.set(key, it);
  }
  if (c.canada === 0) throw new Error('qdoba-us: the COUNTRY rule read no CANADA row');
  if (c.placeholder === 0) throw new Error('qdoba-us: the PLACEHOLDER rule read no row');
  if (c.catering === 0) throw new Error('qdoba-us: the CATERING rule read no row');
  if (c.range === 0) throw new Error('qdoba-us: the RANGE rule read no row');
  if (c.sourceErrors !== SOURCE_ERRORS.length) throw new Error(`qdoba-us: ${c.sourceErrors} SOURCE_ERRORS rows read, ${SOURCE_ERRORS.length} listed`);
  for (const [k, comp] of components) if (comp.portions.length === 0) components.delete(k);
  c.items = items.size;
  c.components = components.size;
  c.portions = [...components.values()].reduce((n, x) => n + x.portions.length, 0);
  return { items: [...items.values()], components: [...components.values()], counts: c };
}

/** Q9: typed by hand from the prep seat's own PDFKit read of the PDF. [id, item key | null, "component|label" | null, row, label]. */
const SPOT: [string, string | null, string | null, string, Partial<Panel>][] = [
  ['chicken-queso-bowl', 'qdoba-chicken-queso-bowl', null, 'Chicken Queso Bowl, Signature Eats, page 1', { kcal: 750, fatG: 33, satFatG: 15, transFatG: 0.5, cholesterolMg: 140, carbsG: 74, fiberG: 1, sugarG: 4, proteinG: 43, sodiumMg: 1820 }],
  ['southwest-steak-burrito', 'qdoba-southwest-steak-burrito', null, 'Southwest Steak Burrito, Signature Eats, page 2', { kcal: 1220, fatG: 58, satFatG: 16, transFatG: 1.5, cholesterolMg: 90, carbsG: 134, fiberG: 2, sugarG: 6, proteinG: 43, sodiumMg: 2480 }],
  ['impossible-taco-salad', 'qdoba-impossible-taco-salad', null, 'Impossible Taco Salad *select locations only*, Signature Eats, page 1', { kcal: 510, fatG: 23, satFatG: 10, transFatG: 0, cholesterolMg: 30, carbsG: 46, fiberG: 5, sugarG: 4, proteinG: 31, sodiumMg: 1200 }],
  ['queso-fundido-w-chips', 'qdoba-queso-fundido-w-chips', null, 'Queso Fundido w/ Chips, Limited Time Offerings, page 2', { kcal: 930, fatG: 59, satFatG: 24, transFatG: 1, cholesterolMg: 85, carbsG: 86, fiberG: 1, sugarG: 5, proteinG: 24, sodiumMg: 1630 }],
  ['coca-cola-large', 'qdoba-coca-cola-large', null, 'Coca-Cola (Lrg), Fountain Beverages, page 3', { kcal: 360, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, carbsG: 100, fiberG: 0, sugarG: 100, proteinG: 0, sodiumMg: 120 }],
  ['double-chocolate-brownie', 'qdoba-double-chocolate-brownie', null, 'Double Chocolate Brownie (US), Dessert, page 4', { kcal: 390, fatG: 19, satFatG: 4, transFatG: 0, cholesterolMg: 0, carbsG: 49, fiberG: 3, sugarG: 36, proteinG: 6, sodiumMg: 150 }],
  ['grilled-adobo-chicken-3-5-oz', null, 'qdoba-grilled-adobo-chicken|3.5 oz', 'Grilled Adobo Chicken (3.5 oz.), Ingredients for Entrées, page 1', { kcal: 190, fatG: 12, satFatG: 3.5, transFatG: 0, cholesterolMg: 90, carbsG: 2, fiberG: 0, sugarG: 1, proteinG: 19, sodiumMg: 440 }],
  ['hand-crafted-guacamole-4-oz', null, 'qdoba-hand-crafted-guacamole|4 oz', 'Hand Crafted Guacamole (4 oz.), Ingredients for Entrées, page 1', { kcal: 170, fatG: 15, satFatG: 2, transFatG: 0, cholesterolMg: 0, carbsG: 9, fiberG: 7, sugarG: 1, proteinG: 2, sodiumMg: 380 }],
];

const QDOBA_PDF_URL = 'https://assets.ctfassets.net/0tc4847zqy12/bQFJBCmsAk4ww4qzdfAOm/43aa302d523214dcd4e395ec2207d81a/Nutrition_11.3.26__2_.pdf';

const adapter: ChainAdapter = {
  chain: 'qdoba-us',
  chainName: 'QDOBA',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: QDOBA_PDF_URL, landingUrl: 'https://www.qdoba.com/nutrition', file: 'qdoba-us.tsv' }],
  sourceDate(_id, body) {
    readGuide(body);
    const year = /^Nutrition Facts (20\d\d)$/.exec(TITLE)?.[1];
    return year ? `${year}-01-01` : null;
  },
  parse(bodies) {
    const { items, components } = buildMenu(bodies.nutrition ?? '');
    return { items, components };
  },
  spotChecks: SPOT.map(([id, itemKey, part, row, values]) => {
    const [componentKey, portionLabel] = part ? part.split('|') : ['', ''];
    return {
      id: `${id}-guide`, itemKey, removeComponentKeys: [],
      addParts: part ? [{ componentKey, portionLabel, quantity: 1 }] : [],
      observed: panelOf({ addedSugarG: null, ...values }), observedAt: '2026-12-06',
      where: `${QDOBA_PDF_URL}, the row ${row}, typed by hand from the prep seat's own PDFKit read of the PDF on 2026-12-06: a PARSE check, not a second source`,
    };
  }),
};

export default adapter;
