/**
 * Del Taco (US), ITEMS with the full published panel and their weight in grams: "DEL TACO MENU ITEMS - NUTRITIONAL
 * LIST (November 2026)", a 4-page PDF at https://deltaco.com/files/pdf/2026/nutritional-11-2026.pdf?v=1, which
 * https://deltaco.com/nutrition.html opens (a meta refresh to it; s481 seat-chains4, 2026-12-05). The PDF is read by
 * `scripts/chains/pdf-text.ts` (the scripts-only pdfjs-dist devDependency) into a text-layout TSV, and that TSV is this
 * adapter's only source body: its raw directory keeps the PDF, the TSV and a fetch.json whose sha256 is the TSV's (the
 * PDF's own sha256 is on the TSV's first line). Never run fetch-sources.ts for this chain: it would save the PDF's bytes
 * under the TSV's name (and the header check throws). Modelled on popeyes-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-4, 2026-12-05):
 *  R1 The TSV's first two lines are the pdf-text v1 header. The guide has PAGES pages. The rotated runs (r = 1) of
 *     pages 1 and 4, in x order, are exactly HEADER_GRAMS and HEADER_FLOZ (the column labels, each printed on one or
 *     two lines); pages 2 and 3 have none. Any other labels throw.
 *  R2 Rows: the unrotated runs of one page, top to bottom, a run joining the row when its y is within ROW_DY of the
 *     run before it (a name sits 0.3-0.4 pt above its numbers, and a superscript mark 2.9 pt above: a row of its own).
 *  R3 Columns: runs left of NAME_MIN_X are the section column (headings: read by no rule, items carry no section);
 *     runs from NAME_MIN_X to CELL_MIN_X are the name; runs right of CELL_MIN_X are cells. A cell belongs to the column
 *     whose anchor is nearest its CENTRE (x + w / 2); a column's anchor is the x of its LAST label line (page 1). Two
 *     cells in one column throw.
 *  R4 An item row has a name and 11 cells, one per column. The serving cell is grams ("264g" -> servingG 264) or fluid
 *     ounces ("24 fl oz" -> servingG null: a gram figure would be our conversion, not the chain's); anything else
 *     throws. The other 10 cells are plain numbers, else throw. addedSugarG is null (not published).
 *  R5 A MEAL row (its name ends " Meal", 2 or 4 whole-number cells: the guide prints only a calorie range per meal) is
 *     left out and counted; the meal table's own header rows (Calorie Range, (Regular) / (Large), Min / Max) are skipped.
 *  R6 A row with no cells is skipped when its name text is marks only, FURNITURE, a note starting "*" or the title; the
 *     title (TITLE) is read on every page. From the row starting PROSE (page 4) on, the page is the footnote block and is
 *     skipped. Any other row throws, so a changed guide fails loudly.
 *  R7 Names: the name runs joined by one space, the (R) and (TM) marks removed, spaces collapsed, as printed otherwise
 *     ("FLAMIN' HOT Queso Beef Roller"). Sizes printed in a name ("Coca-Cola (Large)", "Regular Shake (Vanilla)") stay
 *     in the name, variant null: the chain reader reads a size word in a name.
 *  R8 Key "del-taco-" + slugify(name); one key from two rows throws. No variants, no availability (no item carries a
 *     mark; the "*Fountain Drinks and Iced Tea vary by location." note is on no row), no components, parts or aliases.
 *  R9 SOURCE_ERRORS are left out, never fixed: Gold Peak Sweet Tea Large (400 kcal against 121 g carbohydrate, Atwater
 *     484) and Regular (250 against 73 g, Atwater 292).
 *  R10 sourceDate is the title's month, the same on every page ("(November 2026)" -> 2026-11-01); else throw.
 *  R11 Spot checks, FULL label: six rows typed by hand from the prep seat's reading of the TSV rows (s481 seat-chains4),
 *      never through this parser. They prove the PARSE (column order, split names, marks, units), not the chain's numbers.
 * Nothing imports the menu file.
 */
import type { ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

const LABELS_TAIL = [
  'Calories', '(kcal)', 'Fat (g)', 'Saturated', 'Fat (g)', 'Trans', 'Fat (g)', 'Cholesterol', '(mg)', 'Sodium', '(mg)',
  'Carbo-', 'hydrates (g)', 'Dietary', 'Fiber (g)', 'Total', 'Sugars (g)', 'Protein (g)',
];
export const HEADER_GRAMS = ['Serving Size', 'Weight (g)', ...LABELS_TAIL];
export const HEADER_FLOZ = ['Serving Size', '(fl oz)', ...LABELS_TAIL];
/** Index in the header of each column's LAST label line: serving, kcal, fat, sat, trans, chol, sodium, carbs, fiber, sugar, protein. */
const ANCHOR_LABELS = [1, 3, 4, 6, 8, 10, 12, 14, 16, 18, 19];
const PAGES = 4;
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const ROW_DY = 1.0;
const NAME_MIN_X = 130;
const CELL_MIN_X = 340;
const MARKS = new Set(['®', '™']);
const TITLE = /^DEL TACO MENU ITEMS - NUTRITIONAL LIST \((January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})\)$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const FURNITURE = /^(Menu Item Name|Page \d+ of \d+|\*.*)$/;
const PROSE = 'We calculated our nutritional information';
const MEAL_HEADER = new Set(['Calorie Range', '(Regular)', '(Large)', 'Min', 'Max']);
const NUM = /^\d+(\.\d+)?$/;
/** R9: rows whose panel contradicts itself, left out and never fixed. Keys, as built by R8. */
export const SOURCE_ERRORS = [
  'del-taco-gold-peak-real-brewed-tea-sweet-tea-large',
  'del-taco-gold-peak-real-brewed-tea-sweet-tea-regular',
];

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; name: string; servingG: number | null; cells: number[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('del-taco-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`del-taco-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

function labelsOf(runs: Run[], page: number): Run[] {
  return runs.filter((r) => r.page === page && r.r === 1).sort((a, b) => a.x - b.x);
}

/** R1-R6, R10: the guide's item rows, the meal rows it left out, and the title month of every page. */
export function readGuide(tsv: string): { rows: GuideRow[]; meals: string[]; dates: string[] } {
  const runs = readRuns(tsv);
  const pages = [...new Set(runs.map((r) => r.page))];
  if (pages.length !== PAGES) throw new Error(`del-taco-us: ${pages.length} pages, not ${PAGES}`);
  const want: Record<number, string[]> = { 1: HEADER_GRAMS, 2: [], 3: [], 4: HEADER_FLOZ };
  for (const page of pages) {
    const got = labelsOf(runs, page).map((r) => r.text);
    if (got.join('|') !== (want[page] ?? []).join('|')) throw new Error(`del-taco-us: page ${page} column labels are not the guide's`);
  }
  const anchors = ANCHOR_LABELS.map((i) => labelsOf(runs, 1)[i].x);
  const rows: GuideRow[] = [];
  const meals: string[] = [];
  const dates: string[] = [];
  let prose = 0;
  for (const page of pages) {
    const body = runs.filter((r) => r.page === page && r.r === 0).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Run[][] = [];
    for (const r of body) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last[last.length - 1].y - r.y) <= ROW_DY) last.push(r);
      else lines.push([r]);
    }
    let footnotes = false;
    for (const line of lines) {
      const runsInX = [...line].sort((a, b) => a.x - b.x);
      const nameRuns = runsInX.filter((c) => c.x >= NAME_MIN_X && c.x < CELL_MIN_X).map((c) => c.text);
      const cells = runsInX.filter((c) => c.x >= CELL_MIN_X);
      const text = nameRuns.join(' ');
      if (text.startsWith(PROSE)) { footnotes = true; prose++; }
      if (footnotes) continue;
      const title = text.match(TITLE);
      if (title) { dates.push(`${title[2]}-${String(MONTHS.indexOf(title[1]) + 1).padStart(2, '0')}-01`); continue; }
      const name = nameRuns.filter((t) => !MARKS.has(t)).join(' ').replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
      if (cells.length === 0) {
        if (name === '' || FURNITURE.test(name)) continue;
        throw new Error(`del-taco-us: unknown row "${name}" on page ${page}`);
      }
      if (cells.every((c) => MEAL_HEADER.has(c.text))) continue;
      if (name.endsWith(' Meal') && (cells.length === 2 || cells.length === 4) && cells.every((c) => /^\d+$/.test(c.text))) {
        meals.push(name);
        continue;
      }
      if (!name) throw new Error(`del-taco-us: a row of cells with no name on page ${page}`);
      const where = `row "${name}" (page ${page})`;
      if (cells.length !== 11) throw new Error(`del-taco-us: ${where} has ${cells.length} cells, not 11`);
      const byColumn: string[] = [];
      for (const c of cells) {
        const centre = c.x + c.w / 2;
        const col = anchors.reduce((best, a, j) => (Math.abs(a - centre) < Math.abs(anchors[best] - centre) ? j : best), 0);
        if (byColumn[col] !== undefined) throw new Error(`del-taco-us: ${where} has two cells in column ${col}`);
        byColumn[col] = c.text;
      }
      const serving = byColumn[0];
      let servingG: number | null;
      const grams = serving.match(/^(\d+)g$/);
      if (grams) servingG = Number(grams[1]);
      else if (/^\d+(\.\d+)? fl oz$/.test(serving)) servingG = null;
      else throw new Error(`del-taco-us: ${where} serving "${serving}" is neither grams nor fluid ounces`);
      const numbers = byColumn.slice(1).map((v, i) => {
        if (!NUM.test(v)) throw new Error(`del-taco-us: ${where} column ${i + 2} "${v}" is not a plain number`);
        return Number(v);
      });
      rows.push({ page, name, servingG, cells: numbers });
    }
  }
  if (prose !== 1) throw new Error(`del-taco-us: the footnote block starts ${prose} times, not once`);
  return { rows, meals, dates };
}

function itemOf(r: GuideRow): ChainItem {
  const [kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG] = r.cells;
  const panel: Panel = panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG });
  return { key: `del-taco-${slugify(r.name)}`, name: r.name, aliases: [], variant: null, servingG: r.servingG, panel, sourceId: 'nutrition', parts: [] };
}

/** Typed by hand from the prep seat's reading of the TSV rows, every field named; see R11. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['all-american-burgertaco', 'All-American Burgertaco, 264g, page 1', { kcal: 690, fatG: 49, satFatG: 18, transFatG: 2, cholesterolMg: 125, sodiumMg: 970, carbsG: 32, fiberG: 2, sugarG: 4, proteinG: 31 }],
  ['crunchtada-tostada', 'Crunchtada (R) Tostada, 181g, page 1', { kcal: 350, fatG: 14, satFatG: 4.5, transFatG: 0, cholesterolMg: 15, sodiumMg: 440, carbsG: 44, fiberG: 9, sugarG: 1, proteinG: 13 }],
  ['flamin-hot-queso-crispy-chicken-burrito', "FLAMIN' HOT (R) Queso Crispy Chicken Burrito, 237g, page 1", { kcal: 563, fatG: 30, satFatG: 11, transFatG: 0, cholesterolMg: 74, sodiumMg: 1392, carbsG: 49, fiberG: 1, sugarG: 2, proteinG: 22 }],
  ['double-del-cheeseburger', 'Double Del (R) Cheeseburger, 266g, page 2', { kcal: 690, fatG: 47, satFatG: 18, transFatG: 2, cholesterolMg: 125, sodiumMg: 1230, carbsG: 35, fiberG: 1, sugarG: 7, proteinG: 30 }],
  ['hashbrown-sticks-5-pc', 'Hashbrown Sticks (5 Pc.), 71g, page 2', { kcal: 230, fatG: 17, satFatG: 3.5, transFatG: 0, cholesterolMg: 0, sodiumMg: 180, carbsG: 18, fiberG: 0, sugarG: 0, proteinG: 0 }],
  ['coca-cola-regular', 'Coca-Cola (R) (Regular), 24 fl oz, page 4', { kcal: 290, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 80, carbsG: 80, fiberG: 0, sugarG: 80, proteinG: 0 }],
];

const PDF_URL = 'https://deltaco.com/files/pdf/2026/nutritional-11-2026.pdf?v=1';

const adapter: ChainAdapter = {
  chain: 'del-taco-us',
  chainName: 'Del Taco',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: PDF_URL, landingUrl: 'https://deltaco.com/nutrition.html', file: 'del-taco-us.tsv' }],
  sourceDate(_id, body) {
    const g = readGuide(body);
    const dates = [...new Set(g.dates)];
    if (g.dates.length !== PAGES || dates.length !== 1) throw new Error(`del-taco-us: the title dates are ${g.dates.join(', ') || 'missing'}, not one date on every page`);
    return dates[0];
  },
  parse(bodies) {
    const items = new Map<string, ChainItem>();
    for (const r of readGuide(bodies.nutrition ?? '').rows) {
      const it = itemOf(r);
      if (items.has(it.key)) throw new Error(`del-taco-us: item ${it.key} comes from two rows`);
      items.set(it.key, it);
    }
    for (const k of SOURCE_ERRORS) {
      if (!items.delete(k)) throw new Error(`del-taco-us: SOURCE_ERRORS key ${k} is not in the guide`);
    }
    return { items: [...items.values()], components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-guide`, itemKey: `del-taco-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-05',
    where: `${PDF_URL}, the row ${row}, typed by hand from the prep seat's reading of the PDF text on 2026-12-05: a PARSE check, not a second source`,
  })),
};

export default adapter;
