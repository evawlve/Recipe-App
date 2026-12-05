/**
 * Arby's (US), ITEMS with the full published panel: "Arby's Nutrition & Allergen Information (U.S.)", November 2026, a
 * 10-page PDF at https://assets.ctfassets.net/30q5w5l98nbx/6CplhZeKpu7X9ts2pSE3Lg/624b24407875e1dbdf6f07f0da28897e/Arbys_Nutritional_and_Allergen_NOV_2026.pdf,
 * linked from https://www.arbys.com/nutrition/ (s481 seat-chains survey, 2026-12-05). The PDF is read by
 * `scripts/chains/pdf-text.ts` (the scripts-only pdfjs-dist devDependency) into a text-layout TSV, and that TSV is this
 * adapter's only source body: its raw directory keeps the PDF, the TSV and a fetch.json whose sha256 is the TSV's (the
 * PDF's own sha256 is on the TSV's first line). Never run fetch-sources.ts for this chain: it would save the PDF's bytes
 * under the TSV's name (and the header check throws). Modelled on popeyes-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-3, 2026-12-05):
 *  R1 The TSV's first two lines are the pdf-text v1 header. On every page the rotated runs (r = 1), in x order, are the
 *     12 column labels of HEADER, with an optional 13th "or Amount" (pages 5-8, under Serving Weight) that is not a
 *     column; any other labels throw. Runs on one page whose y is within 1.0 of a row's first run are one row, in x order.
 *     Everything at or above the label line is page furniture and is skipped.
 *  R2 A row with a number run right of NUMBER_MIN_X is an item row. Each run right of it is assigned to the label whose x
 *     is nearest the run's CENTRE (x + w / 2); the 11 nutrient columns must each appear exactly once, else throw. Calories
 *     from Fat is read and checked (not above Calories), not stored.
 *  R3 The Serving Weight cell is grams (-> servingG), a drink size Small|Med|Large|XL (-> variant size=small|medium|
 *     large|xl, the name + ", Small" / ", Medium" / ", Large" / ", XL", servingG null) or "8oz" (servingG null, name
 *     unchanged). Anything else throws.
 *  R4 The name is the runs left of NUMBER_MIN_X, in x order, up to the first allergen run (Contains / May contain / a
 *     comma, or a run starting with an allergen word). The mark runs (MARKS) leave the name; the rest is joined by one
 *     space, "‘ n " becomes "‘n ", a trailing " Adds" leaves, (R) and (TM) leave, spaces collapse. A size printed in a
 *     name ("Curly Fries – Medium") stays in the name, variant null.
 *  R5 A row with no number run whose text (marks dropped) is all capitals is a SECTION heading; a row of marks only is
 *     skipped; any other words-only row is a note and skipped. A row with numbers but no name, or a number outside a
 *     column, throws.
 *  R6 A bullet on the item row is the guide's own legend, "Menu item may not be available at all Arby's restaurants":
 *     availability 'regional'. The dagger, asterisks, degree sign and "u" are allergen / oil / ice notes: no field.
 *  R7 Rows under the KIDS MENU section are kids portions: variant menu=kids (joined with a size by ";", sorted), key +
 *     "-kids".
 *  R8 Key "arbys-" + slugify(the name without its size suffix) + "-<size>" + "-kids". The same key twice with identical
 *     panel, weight and mark keeps the first; any difference throws.
 *  R9 A number cell is a plain number; "0+" (the guide's mark for under 1 mg) is null; anything else throws.
 *     addedSugarG is null (not published).
 *  R10 SOURCE_ERRORS are left out, never fixed (a panel whose kcal contradicts its own macros).
 *  R11 Items in guide order (page, then top to bottom). sourceId "nutrition". No components, no parts, no aliases.
 *  R12 sourceDate is the sentence "This information is effective as of" + "October 2026." on the last page (two runs
 *      on one row), read as the first of the month; a missing or different sentence throws.
 *  R13 Spot checks, FULL label: six rows typed by hand from the prep seat's reading of the TSV rows, never through this
 *      parser. They prove the PARSE (column order, names, sizes, marks), not the chain's numbers.
 * Nothing imports the menu file.
 */
import type { ChainAvailability, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Serving Weight (g)', 'Calories', 'Calories from Fat', 'Fat - Total (g)', 'Saturated Fat (g)', 'Trans Fat (g)',
  'Cholesterol (mg)', 'Sodium (mg)', 'Total Carbohydrate (g)', 'Dietary Fiber (g)', 'Sugars (g)', 'Protein (g)',
];
const AMOUNT_LABEL = 'or Amount';
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const NUMBER_MIN_X = 390;
const KIDS_SECTION = 'KIDS MENU';
const MARKS = new Set(['•', '†', '*', '**', '°', 'u', '®', '™']);
const ALLERGEN_RUN = /^(Contains:?|May contain:?|,|(Egg|Milk|Soy|Wheat|Fish|Sesame|Peanut|Tree Nut|Shellfish)\b)/;
const BULLET = '•';
export const MARK_AVAILABILITY: ChainAvailability = 'regional';
const SIZES: Record<string, string> = { Small: 'small', Med: 'medium', Large: 'large', XL: 'xl' };
const SIZE_NAMES: Record<string, string> = { small: 'Small', medium: 'Medium', large: 'Large', xl: 'XL' };
const NUM = /^\d+(\.\d+)?$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const EFFECTIVE = /This information is effective as of\s+(January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})\./;
/** R10: rows whose panel contradicts itself, left out and never fixed. Keys, as built by R8. */
export const SOURCE_ERRORS = ['arbys-mello-yello-medium'];

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = {
  page: number; section: string; name: string; size: string | null; servingG: number | null; mark: boolean; cells: (number | null)[];
};

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error("arbys-us: the body is not a pdf-text v1 TSV");
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`arbys-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

function cleanName(runs: string[]): string {
  return runs
    .join(' ')
    .replace(/‘ n /g, '‘n ')
    .replace(/ Adds$/, '')
    .replace(/[®™]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function numberOf(raw: string, where: string): number | null {
  if (raw === '0+') return null;
  if (!NUM.test(raw)) throw new Error(`arbys-us: ${where} "${raw}" is not a plain number`);
  return Number(raw);
}

/** R1-R5, R12: the guide's item rows under their headings, plus the effective-date sentences it printed. */
export function readGuide(tsv: string): { rows: GuideRow[]; dates: string[] } {
  const runs = readRuns(tsv);
  const pages = [...new Set(runs.map((r) => r.page))];
  const rows: GuideRow[] = [];
  const dates: string[] = [];
  let section = '';
  for (const page of pages) {
    const onPage = runs.filter((r) => r.page === page);
    const labelRuns = onPage.filter((r) => r.r === 1).sort((a, b) => a.x - b.x);
    const labels = labelRuns.filter((r) => r.text !== AMOUNT_LABEL);
    if (labels.map((r) => r.text).join('|') !== HEADER.join('|')) throw new Error(`arbys-us: page ${page} column labels are not HEADER`);
    const labelY = labelRuns[0].y;
    const body = onPage.filter((r) => r.r === 0).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Run[][] = [];
    for (const r of body) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last[0].y - r.y) <= 1.0) last.push(r);
      else lines.push([r]);
    }
    for (const line of lines) {
      const cells = [...line].sort((a, b) => a.x - b.x);
      const text = cells.map((c) => c.text).join(' ');
      const date = text.match(EFFECTIVE);
      if (date) dates.push(`${date[2]}-${String(MONTHS.indexOf(date[1]) + 1).padStart(2, '0')}-01`);
      if (cells[0].y >= labelY) continue;
      const left = cells.filter((c) => c.x < NUMBER_MIN_X);
      const right = cells.filter((c) => c.x >= NUMBER_MIN_X);
      if (!right.some((c) => /^\d+(\.\d+)?\+?$/.test(c.text))) {
        const words = left.map((c) => c.text).filter((t) => !MARKS.has(t));
        if (words.length === 0) continue;
        const joined = words.join(' ').replace(/[®™]/g, '').trim();
        if (joined === joined.toUpperCase() && /[A-Z]/.test(joined)) section = joined;
        continue;
      }
      if (!section) throw new Error(`arbys-us: an item row on page ${page} before any section`);
      const stop = left.findIndex((c, i) => i > 0 && ALLERGEN_RUN.test(c.text));
      const nameRuns = (stop < 0 ? left : left.slice(0, stop)).map((c) => c.text).filter((t) => !MARKS.has(t));
      const name = cleanName(nameRuns);
      if (!name) throw new Error(`arbys-us: a number row on page ${page} has no name`);
      const where = `row "${name}" (${section}, page ${page})`;
      const cols = new Map<number, string>();
      for (const c of right) {
        const centre = c.x + c.w / 2;
        const nearest = labels.reduce((best, l, j) => (Math.abs(l.x - centre) < Math.abs(labels[best].x - centre) ? j : best), 0);
        if (cols.has(nearest)) throw new Error(`arbys-us: ${where} has two runs under "${HEADER[nearest]}"`);
        cols.set(nearest, c.text);
      }
      for (let i = 0; i < HEADER.length; i++) if (!cols.has(i)) throw new Error(`arbys-us: ${where} has nothing under "${HEADER[i]}"`);
      let servingG: number | null = null;
      let size: string | null = null;
      const weight = cols.get(0) as string;
      if (SIZES[weight]) size = SIZES[weight];
      else if (weight === '8oz') servingG = null;
      else if (NUM.test(weight)) servingG = Number(weight);
      else throw new Error(`arbys-us: ${where} serving weight "${weight}"`);
      const nutrients = HEADER.slice(1).map((h, i) => numberOf(cols.get(i + 1) as string, `${where} "${h}"`));
      if (nutrients[0] === null || nutrients[1] === null || nutrients[1] > nutrients[0]) throw new Error(`arbys-us: ${where} calories ${nutrients[0]}, calories from fat ${nutrients[1]}`);
      rows.push({ page, section, name, size, servingG, mark: left.some((c) => c.text === BULLET), cells: nutrients });
    }
  }
  return { rows, dates };
}

function itemOf(r: GuideRow): ChainItem {
  const c = r.cells;
  const panel: Panel = panelOf({
    kcal: c[0], fatG: c[2], satFatG: c[3], transFatG: c[4], cholesterolMg: c[5], sodiumMg: c[6],
    carbsG: c[7], fiberG: c[8], sugarG: c[9], proteinG: c[10],
  });
  const kids = r.section === KIDS_SECTION;
  const variant: string[] = [];
  const suffix: string[] = [];
  if (kids) variant.push('menu=kids');
  if (r.size) variant.push(`size=${r.size}`);
  variant.sort();
  if (r.size) suffix.push(r.size);
  if (kids) suffix.push('kids');
  const display = r.size ? `${r.name}, ${SIZE_NAMES[r.size]}` : r.name;
  const key = ['arbys', slugify(r.name), ...suffix].join('-');
  const it: ChainItem = { key, name: display, aliases: [], variant: variant.length > 0 ? variant.join(';') : null, servingG: r.servingG, panel, sourceId: 'nutrition', parts: [] };
  if (r.mark) it.availability = MARK_AVAILABILITY;
  return it;
}

/** Typed by hand from the prep seat's reading of the TSV rows, every field named; see R13. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['classic-beef-n-cheddar', 'Classic Beef \'n Cheddar, SLOW ROASTED BEEF, page 2', { kcal: 450, proteinG: 23, carbsG: 45, fatG: 20, satFatG: 6, transFatG: 1, cholesterolMg: 50, sodiumMg: 1280, fiberG: 2, sugarG: 9 }],
  ['curly-fries-medium', 'Curly Fries - Medium, SIGNATURE SIDES, page 3', { kcal: 410, proteinG: 5, carbsG: 49, fatG: 22, satFatG: 3, transFatG: 0, cholesterolMg: 0, sodiumMg: 940, fiberG: 5, sugarG: 0 }],
  ['jamocha-shake-small', 'Jamocha Shake - Small, SHAKES, page 4', { kcal: 540, proteinG: 12, carbsG: 88, fatG: 16, satFatG: 10, transFatG: 0, cholesterolMg: 50, sodiumMg: 320, fiberG: 1, sugarG: 74 }],
  ['coca-cola-medium', 'Coca-Cola, MEDIUM DRINKS (Med), page 6', { kcal: 180, proteinG: 0, carbsG: 48, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 50, fiberG: 1, sugarG: 48 }],
  ['bacon-egg-and-cheese-croissant', 'Bacon, Egg & Cheese Croissant, BREAKFAST (bullet: regional), page 9', { kcal: 430, proteinG: 18, carbsG: 29, fatG: 26, satFatG: 13, transFatG: 0.5, cholesterolMg: 175, sodiumMg: 1010, fiberG: 1, sugarG: 4 }],
  ['chicken-tenders-2-kids', 'Chicken Tenders (2), KIDS MENU, page 5', { kcal: 160, proteinG: 13, carbsG: 7, fatG: 9, satFatG: 1.5, transFatG: 0, cholesterolMg: 40, sodiumMg: 420, fiberG: 1, sugarG: 0 }],
];

const PDF_URL = 'https://assets.ctfassets.net/30q5w5l98nbx/6CplhZeKpu7X9ts2pSE3Lg/624b24407875e1dbdf6f07f0da28897e/Arbys_Nutritional_and_Allergen_NOV_2026.pdf';

const adapter: ChainAdapter = {
  chain: 'arbys-us',
  chainName: "Arby's",
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: PDF_URL, landingUrl: 'https://www.arbys.com/nutrition/', file: 'arbys-us.tsv' }],
  sourceDate(_id, body) {
    const dates = [...new Set(readGuide(body).dates)];
    if (dates.length !== 1) throw new Error(`arbys-us: the effective dates are ${dates.join(', ') || 'missing'}, not one date`);
    return dates[0];
  },
  parse(bodies) {
    const items = new Map<string, ChainItem>();
    for (const r of readGuide(bodies.nutrition ?? '').rows) {
      const it = itemOf(r);
      if (SOURCE_ERRORS.includes(it.key)) continue;
      const seen = items.get(it.key);
      if (seen) {
        if (JSON.stringify([seen.panel, seen.servingG, seen.availability]) !== JSON.stringify([it.panel, it.servingG, it.availability])) {
          throw new Error(`arbys-us: item ${it.key} comes from two different rows`);
        }
        continue;
      }
      items.set(it.key, it);
    }
    return { items: [...items.values()], components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-guide`, itemKey: `arbys-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-05',
    where: `${PDF_URL}, the row ${row}, typed by hand from the prep seat's reading of the PDF text on 2026-12-05: a PARSE check, not a second source`,
  })),
};

export default adapter;
