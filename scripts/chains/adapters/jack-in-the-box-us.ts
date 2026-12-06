/**
 * Jack in the Box (US), ITEMS with the published panel: the chain's own one-page "2026 NUTRITION FACTS" poster PDF at
 * JITB_PDF_URL, which https://www.jackinthebox.com/menu names as its `nutritionUrl` in the page's own server-rendered data
 * (s481 seat-chains9, 2026-12-06; the 2026-11-15 survey only knew a 2015 PDF). The PDF is read by
 * `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's only source body; its raw directory keeps the PDF, the
 * TSV and a fetch.json whose sha256 is the TSV's (the PDF's own sha256 is on the TSV's first line). Never run
 * fetch-sources.ts for this chain: it would save the PDF's bytes under the TSV's name (and the header check throws).
 * Modelled on popeyes-us.ts (items, rotated labels) and dominos-us.ts (left-out sections, copies checked).
 *
 * Rules this adapter applies (s481 row CHAINS-9, 2026-12-06):
 *  J1 The TSV's first two lines are the pdf-text v1 header and the poster is ONE page. Its text is glyph-FRAGMENTED (a
 *     name arrives as several runs on one baseline: "M", "ini", "C", "hur", "r", "os (5 pc.)"), so runs are joined by
 *     their x gap: a gap under NAME_GAP pt joins, a wider one is a space.
 *  J2 Columns: the rotated runs, grouped by x (a new column more than 2 pt right of the last), each column's runs in
 *     reading order joined with no spaces, are exactly HEADER (spaces aside), else throw; every rotated run sits left of
 *     BLOCK_X. The poster has two tables side by side (left of BLOCK_X and right of it) and prints the labels once, over
 *     the left one: a number run belongs to the column whose label x, less CELL_SHIFT (and plus RIGHT_OFFSET in the
 *     right table), is nearest the run's CENTRE, within COL_TOL, else throw.
 *  J3 Furniture: the top line must read TITLE and is dropped. Each table ends at its footer line (FOOTERS); everything
 *     below it is the allergen key and the fine print, read only for J10.
 *  J4 Rows: in each table, runs whose baseline is within ROW_DY of the run above are one row (the poster prints a name up
 *     to 2.7 pt off its numbers). In a row, runs left of NAME_MAX_X (+ RIGHT_OFFSET) are the name, runs up to
 *     ALLERGEN_MAX_X are the allergen letters (checked against the poster's key, never stored), the rest are numbers.
 *     A row with no number is a heading (exactly SECTIONS, in order, per table) or a footnote line (a mark "*", "^", "#",
 *     "~", ">" first, or one of NOTE_TAILS), else throw. A row with numbers and no name is an ORPHAN: the poster draws that
 *     row's name as artwork, not text (4 rows), so it is left out and counted.
 *  J5 Cells: the runs of one column in one row join when the gap between them is under CELL_GAP pt (the poster splits
 *     "2", ".", "5"); a wider gap is a missing glyph and the row is a SOURCE_ERROR. Inside one run, "1 4" (a kerning
 *     space between two digits) reads 14. "--" is the poster's own "not given": null. A blank Serving Size is null; any
 *     other blank cell makes the row a SOURCE_ERROR. Fat calories and potassium are read and checked as numbers; the
 *     schema has no field for them; addedSugarG is null (not printed).
 *  J6 Sections left out whole (LEFT_OUT_SECTIONS): Breakfast. Its rows contradict the rest of the poster (Breakfast Jack
 *     410 kcal here, 350 under Kids; Meat Lovers Breakfast Burrito (no salsa) prints Hash Brown's 13 numbers; Extreme
 *     Sausage Sandwich prints 68 g, 260 kcal, 0 mg cholesterol) and three of its rows have blank cells, so its numbers
 *     cannot be trusted to sit on their names; a later poster or a person decides (s481 seat-chains9).
 *  J7 Names: the marks ®, ™ and a trailing footnote mark (*, ^, #, ~, >) leave the name; otherwise as printed, sizes too
 *     ("French Fries (Medium)", "Rg Chocolate Shake with Whipped Topping - 16 oz": the Del Taco rule, variant null).
 *     CUT_NAMES print only part of their name as text ("Sweet N"): left out, never completed.
 *  J8 Copies: Better for You, Kids, Jack's Munchie Meals and Jack's Deals repeat rows of other tables. One name is one
 *     item (its first row in reading order: the left table top down, then the right); every copy must print the same 13
 *     numbers, else every copy is a SOURCE_ERROR (Jumbo Jack Cheeseburger: Serving Size 38 under Burgers & More, 238 under
 *     Jack's Deals). A name with any defective copy (J5) is left out whole.
 *  J9 Key "jack-in-the-box-" + slugify(name); two names on one key throw. No variants, aliases, parts, components or
 *     availability ("(seasonal)" stays in the name; the poster has no availability legend). servingG is the printed
 *     Serving Size (g); every kept row passes the 4/4/9 gate as printed (MEASURED by the seat's own read), so no row
 *     carries atwaterExempt.
 *  J10 sourceDate: the fine print under the right table says "... is effective as of <Month> <YYYY>." exactly once
 *     ("November 2026" -> 2026-11-01), else throw. The title's "2026" alone is not used.
 *  J11 Spot checks, FULL label, typed by hand from the prep seat's OWN read of the PDF (a standard-library Python read of
 *     its content streams, glyph by glyph, never pdf-text.ts or this parser). They prove the PARSE, not the chain's
 *     numbers: there is no second Jack in the Box source.
 * D3 (attribution): nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Allergens', 'Serving Size (g)', 'Calories per Serving', 'Calories from Fat', 'Total Fat (g)', 'Saturated Fat (g)',
  'Trans Fat (g)', 'Cholesterol (mg)', 'Sodium (mg)', 'Potassium (mg)', 'Total Carbohydrate (g)', 'Dietary Fiber (g)',
  'Sugar (g)', 'Protein (g)',
];
export const TITLE = '2026 NUTRITION FACTS';
export const SECTIONS: [string[], string[]] = [
  ['Better for You', 'Burgers & More', 'Chicken & More', 'Salads', 'Snacks & Sides', 'Breakfast', 'Jack\'s Munchie Meals®'],
  ['Old-Fashioned Shakes & Desserts', 'Kids', 'Jack’s Deals', 'Cheeses', 'Dipping Sauces', 'Sandwich Sauces', 'Other', 'Beverages'],
];
export const LEFT_OUT_SECTIONS = new Set(['Breakfast']);
export const FOOTERS = ['ALLERGEN KEY', 'For all drinks see nutritional booklet for information.'];
export const NOTE_TAILS = new Set(['include salad dressing or crunchy toppings.', 'salad dressing or crunchy toppings.', '20fl. oz Coca Cola (Small Drink).']);
export const CUT_NAMES = new Set(['Sweet N']);
const NOTE = /^[*^#~>]/;
const ALLERGENS = /^([CEFMPSTW]|ss)+$/;
const BLOCK_X = 640;
const NAME_MAX_X = 240;
const ALLERGEN_MAX_X = 279;
const RIGHT_OFFSET = 595;
const CELL_SHIFT = 3.5;
const COL_TOL = 9;
const ROW_DY = 3.5;
const NAME_GAP = 1.0;
const CELL_GAP = 2.5;
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=(\d+) pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const NUM = /^\d*\.?\d+$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DATE = new RegExp(`effective as of (${MONTHS.join('|')}) (\\d{4})\\.`, 'g');

export type Run = { y: number; x: number; w: number; r: number; text: string };
/** One printed row: `cells` are the 13 number columns (Serving Size .. Protein), each '' when blank, null when split (J5). */
export type PosterRow = { table: number; section: string; name: string; allergens: string; cells: (string | null)[] };
export type Poster = { rows: PosterRow[]; orphans: string[]; fine: string };

export function readRuns(tsv: string): Run[] {
  const head = TSV_HEAD.exec(tsv);
  if (!head) throw new Error('jack-in-the-box-us: the body is not a pdf-text v1 TSV');
  if (head[1] !== '1') throw new Error(`jack-in-the-box-us: the poster has ${head[1]} pages, not 1`);
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6 || f[0] !== '1') throw new Error(`jack-in-the-box-us: a TSV line that is not one page-1 run: "${line}"`);
    return { y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

/** J1: runs in x order, joined across a gap under `gap` pt, else with one space. */
export function joinRuns(runs: Run[], gap = NAME_GAP): string {
  const s = [...runs].sort((a, b) => a.x - b.x);
  let out = '';
  s.forEach((r, i) => { out += (i > 0 && r.x - (s[i - 1].x + s[i - 1].w) >= gap ? ' ' : '') + r.text; });
  return out.replace(/\s+/g, ' ').trim();
}

/** J2: the cell x of each of the 13 number columns, read from the rotated runs. */
function columnsOf(runs: Run[]): number[] {
  const rot = runs.filter((r) => r.r === 1).sort((a, b) => a.x - b.x || a.y - b.y);
  if (rot.some((r) => r.x >= BLOCK_X)) throw new Error('jack-in-the-box-us: a column label right of the left table');
  const cols: Run[][] = [];
  for (const r of rot) {
    const last = cols[cols.length - 1];
    if (last && r.x - last[0].x <= 2) last.push(r); else cols.push([r]);
  }
  const words = cols.map((c) => [...c].sort((a, b) => a.y - b.y).map((r) => r.text).join('').replace(/\s/g, ''));
  if (words.join('|') !== HEADER.map((h) => h.replace(/\s/g, '')).join('|')) throw new Error(`jack-in-the-box-us: the column labels are not HEADER: ${words.join(' | ')}`);
  return cols.slice(1).map((c) => Math.min(...c.map((r) => r.x)) - CELL_SHIFT);
}

/** J5: one cell's runs -> its text ('' when blank, null when a gap shows a missing glyph). */
function cellText(runs: Run[], where: string): string | null {
  const s = [...runs].sort((a, b) => a.x - b.x);
  for (let i = 1; i < s.length; i++) if (s[i].x - (s[i - 1].x + s[i - 1].w) >= CELL_GAP) return null;
  return s.map((r) => {
    if (/^\d( \d)+$/.test(r.text)) return r.text.replace(/ /g, '');
    if (r.text.includes(' ')) throw new Error(`jack-in-the-box-us: ${where} run "${r.text}" holds a space`);
    return r.text;
  }).join('');
}

/** J1-J5: every printed row of both tables, under its heading, plus the orphans and the fine print. */
export function readPoster(tsv: string): Poster {
  const runsAll = readRuns(tsv);
  const labelX = columnsOf(runsAll);
  const all = runsAll.filter((r) => r.r === 0);
  const top = Math.max(...all.map((r) => r.y));
  const title = all.filter((r) => r.y === top);
  if (joinRuns(title) !== TITLE) throw new Error(`jack-in-the-box-us: the top line is "${joinRuns(title)}", not "${TITLE}"`);
  const body = all.filter((r) => r.y !== top);
  const rows: PosterRow[] = [];
  const orphans: string[] = [];
  let fine = '';
  for (const table of [0, 1]) {
    const off = table === 0 ? 0 : RIGHT_OFFSET;
    const runs = body.filter((r) => (table === 0 ? r.x < BLOCK_X : r.x >= BLOCK_X)).sort((a, b) => b.y - a.y || a.x - b.x);
    const clusters: Run[][] = [];
    for (const r of runs) {
      const last = clusters[clusters.length - 1];
      if (last && last[last.length - 1].y - r.y <= ROW_DY) last.push(r); else clusters.push([r]);
    }
    const sections = SECTIONS[table];
    let section = '';
    let ended = false;
    for (const c of clusters) {
      const nameRuns = c.filter((r) => r.x < NAME_MAX_X + off);
      const name = joinRuns(nameRuns);
      if (!ended && name.startsWith(FOOTERS[table])) ended = true;
      if (ended) {
        const byY = new Map<number, Run[]>();
        for (const r of c) byY.set(r.y, [...(byY.get(r.y) ?? []), r]);
        for (const y of [...byY.keys()].sort((a, b) => b - a)) fine += ` ${joinRuns(byY.get(y) as Run[])}`;
        continue;
      }
      const alRuns = c.filter((r) => r.x >= NAME_MAX_X + off && r.x < ALLERGEN_MAX_X + off);
      const numRuns = c.filter((r) => r.x >= ALLERGEN_MAX_X + off);
      if (numRuns.length === 0 && alRuns.length === 0) {
        if (sections.includes(name)) {
          if (sections.indexOf(name) !== (section ? sections.indexOf(section) + 1 : 0)) throw new Error(`jack-in-the-box-us: heading "${name}" out of order`);
          section = name;
        } else if (!NOTE.test(name) && !NOTE_TAILS.has(name)) throw new Error(`jack-in-the-box-us: unknown line "${name}"`);
        continue;
      }
      const where = `row "${name}" (${section})`;
      const cells: Run[][] = labelX.map(() => []);
      for (const r of numRuns) {
        const centre = r.x + r.w / 2 - off;
        const k = labelX.reduce((best, x, j) => (Math.abs(x - centre) < Math.abs(labelX[best] - centre) ? j : best), 0);
        if (Math.abs(labelX[k] - centre) > COL_TOL) throw new Error(`jack-in-the-box-us: ${where} run "${r.text}" at x ${r.x} sits under no column`);
        cells[k].push(r);
      }
      if (!name) { orphans.push(`${table === 0 ? 'left' : 'right'} ${c[0].y}: ${cells.map((cr) => cellText(cr, where) ?? '?').filter((t) => t !== '').join(' ')}`); continue; }
      if (!section) throw new Error(`jack-in-the-box-us: ${where} before any heading`);
      if (Math.max(...nameRuns.map((r) => r.y)) - Math.min(...nameRuns.map((r) => r.y)) > 0.5) throw new Error(`jack-in-the-box-us: ${where} name runs on two lines`);
      const allergens = alRuns.map((r) => r.text).join('').replace(/[ ,]/g, '');
      if (allergens && !ALLERGENS.test(allergens)) throw new Error(`jack-in-the-box-us: ${where} allergens "${allergens}"`);
      rows.push({ table, section, name, allergens, cells: cells.map((cr) => cellText(cr, where)) });
    }
    if (!ended) throw new Error(`jack-in-the-box-us: the ${table === 0 ? 'left' : 'right'} table has no footer "${FOOTERS[table]}"`);
  }
  return { rows, orphans, fine: fine.trim() };
}

/** J7. */
export function cleanName(raw: string): string {
  return raw.replace(/[®™]/g, '').replace(/[*^#~>\s]+$/, '').replace(/\s+/g, ' ').trim();
}

/** J5: the 13 numbers of a row, or the reason it is a SOURCE_ERROR. */
function valuesOf(r: PosterRow): (number | null)[] | string {
  const out: (number | null)[] = [];
  for (let j = 0; j < r.cells.length; j++) {
    const c = r.cells[j];
    if (c === null) return `split cell "${HEADER[j + 1]}"`;
    if (c === '') {
      if (j === 0) { out.push(null); continue; }
      return `blank cell "${HEADER[j + 1]}"`;
    }
    if (c === '--') { out.push(null); continue; }
    if (!NUM.test(c)) throw new Error(`jack-in-the-box-us: row "${r.name}" cell "${c}" is not a plain number`);
    out.push(Number(c));
  }
  return out;
}

export type Reading = { items: ChainItem[]; leftOut: { name: string; reason: string }[]; orphans: string[] };

/** J6-J9: the kept items, and every row left out with its reason. */
export function readItems(tsv: string): Reading {
  const { rows, orphans } = readPoster(tsv);
  const leftOut: { name: string; reason: string }[] = [];
  const first = new Map<string, (number | null)[]>();
  const bad = new Map<string, string>();
  const order: string[] = [];
  for (const r of rows) {
    const name = cleanName(r.name);
    if (LEFT_OUT_SECTIONS.has(r.section)) { leftOut.push({ name, reason: `section ${r.section}` }); continue; }
    if (CUT_NAMES.has(name)) { bad.set(name, bad.get(name) ?? 'name cut'); continue; }
    const v = valuesOf(r);
    if (typeof v === 'string') { bad.set(name, bad.get(name) ?? `${r.section}: ${v}`); continue; }
    const seen = first.get(name);
    if (!seen) { first.set(name, v); order.push(name); continue; }
    if (seen.join('|') !== v.join('|')) bad.set(name, bad.get(name) ?? `${r.section}: copies disagree`);
  }
  for (const [name, reason] of bad) leftOut.push({ name, reason });
  const items: ChainItem[] = [];
  const keys = new Set<string>();
  for (const name of order) {
    if (bad.has(name)) continue;
    const [servingG, kcal, , fatG, satFatG, transFatG, cholesterolMg, sodiumMg, , carbsG, fiberG, sugarG, proteinG] = first.get(name) as (number | null)[];
    const key = `jack-in-the-box-${slugify(name)}`;
    if (keys.has(key)) throw new Error(`jack-in-the-box-us: item ${key} comes from two names`);
    keys.add(key);
    const panel: Panel = panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG });
    items.push({ key, name, aliases: [], variant: null, servingG, panel, sourceId: 'nutrition', parts: [] });
  }
  return { items, leftOut, orphans };
}

/** Typed by hand from the prep seat's own glyph-level read of the PDF, every field named; see J11. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['jumbo-jack', 'Jumbo Jack®^, Burgers & More (left table)', { kcal: 520, fatG: 33, satFatG: 10, transFatG: 1.5, cholesterolMg: 60, sodiumMg: 700, carbsG: 32, fiberG: 2, sugarG: 6, proteinG: 23 }],
  ['bacon-ultimate-cheeseburger', 'Bacon Ultimate Cheeseburger™^, Burgers & More', { kcal: 930, fatG: 65, satFatG: 25, transFatG: 3, cholesterolMg: 165, sodiumMg: 1960, carbsG: 32, fiberG: 1, sugarG: 6, proteinG: 55 }],
  ['tacos-regular-2-tacos', 'Tacos, Regular (2 Tacos), Jack’s Deals (right table)', { kcal: 340, fatG: 19, satFatG: 6, transFatG: 0.5, cholesterolMg: 25, sodiumMg: 720, carbsG: 33, fiberG: 5, sugarG: 2, proteinG: 12 }],
  ['seasoned-curly-fries-medium', 'Seasoned Curly Fries (Medium), Snacks & Sides', { kcal: 430, fatG: 25, satFatG: 2, transFatG: 0, cholesterolMg: 0, sodiumMg: 940, carbsG: 46, fiberG: 4, sugarG: 0, proteinG: 5 }],
  ['sourdough-jack', 'Sourdough Jack®, Burgers & More', { kcal: 690, fatG: 44, satFatG: 15, transFatG: 1.5, cholesterolMg: 90, sodiumMg: 1300, carbsG: 39, fiberG: 3, sugarG: 7, proteinG: 33 }],
  ['stuffed-jalapenos-7-pc', 'Stuffed Jalapeños (7 pc.), Snacks & Sides (Serving Size blank)', { kcal: 510, fatG: 29, satFatG: 10, transFatG: 0.5, cholesterolMg: 40, sodiumMg: 1690, carbsG: 49, fiberG: 3, sugarG: 5, proteinG: 14 }],
  ['mocha-sweet-cream-iced-coffee-lg', 'Mocha Sweet Cream Iced Coffee - Lg., Beverages (trans fat printed ".5")', { kcal: 280, fatG: 5, satFatG: 4, transFatG: 0.5, cholesterolMg: 15, sodiumMg: 180, carbsG: 54, fiberG: 0, sugarG: 44, proteinG: 5 }],
  ['dasani-water-bottle', 'Dasani® Water Bottle, Beverages (cholesterol printed "--")', { kcal: 0, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: null, sodiumMg: 0, carbsG: 0, fiberG: 0, sugarG: 0, proteinG: 0 }],
];

export const JITB_PDF_URL = 'https://cdn.sanity.io/files/j2jr32rk/content-production/5cbdb27f7f3cd5978732e01d566d4e11e064f0e4.pdf';

const adapter: ChainAdapter = {
  chain: 'jack-in-the-box-us',
  chainName: 'Jack in the Box',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: JITB_PDF_URL, landingUrl: 'https://www.jackinthebox.com/menu', file: 'jack-in-the-box-us.tsv' }],
  sourceDate(_id, body) {
    const found = [...readPoster(body).fine.matchAll(DATE)];
    if (found.length !== 1) throw new Error(`jack-in-the-box-us: ${found.length} "effective as of" dates in the fine print, not one`);
    return `${found[0][2]}-${String(MONTHS.indexOf(found[0][1]) + 1).padStart(2, '0')}-01`;
  },
  parse(bodies) {
    return { items: readItems(bodies.nutrition ?? '').items, components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-poster`, itemKey: `jack-in-the-box-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-06',
    where: `${JITB_PDF_URL}, the row ${row}, typed by hand from the prep seat's own read of the PDF on 2026-12-06: a PARSE check, not a second source`,
  })),
};

export default adapter;
