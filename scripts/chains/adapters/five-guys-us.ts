/**
 * Five Guys (US), COMPONENTS ONLY: "NUTRITION & ALLERGEN INFORMATION - USA", footer "Nutrition & Allergen - USA - 9-1-2026",
 * a 3-page PDF at FG_PDF_URL, which https://www.fiveguys.com/nutritional-allergy-information/ links (s481 seat-chains5,
 * 2026-12-05). The guide prints what a Five Guys order is BUILT from (patties, buns, every topping, fries by size, the shake
 * base and its mix-ins, drinks, sauces) with grams, and no burger, hot dog or shake as a whole. So every printed row is a
 * component portion and `items` is empty: a default build ("five guys cheeseburger") is a design call, not a row this
 * adapter can read. The PDF is read by `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's only source
 * body; its raw directory keeps the PDF, the TSV and a fetch.json whose sha256 is the TSV's (the PDF's own sha256 is on the
 * TSV's first line). Never run fetch-sources.ts for this chain: it would save the PDF's bytes under the TSV's name (and the
 * header check throws). Modelled on del-taco-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-5, 2026-12-05):
 *  R1 The TSV's first two lines are the pdf-text v1 header; the guide has PAGES pages and no rotated run. Page 1 carries
 *     TITLE and 'USA'; its runs from the 'NUTRITION' table heading down to (not including) the first 'MEAT' heading are
 *     exactly HEADER, top to bottom, left to right. Anything else throws.
 *  R2 Lines: the runs of page 1 below that header and of page 2 above its 'INGREDIENT LISTING' heading, top to bottom, a run
 *     joining the line when its y is within ROW_DY of the run before it (the protein cell sits 1.5 pt below its row). Runs
 *     left of CELL_MIN_X are the name; runs from CELL_MIN_X to ALLERGEN_MIN_X are cells; the allergen marks are drawings,
 *     never text, and a run right of ALLERGEN_MIN_X throws. The ingredient prose (page 2 below the heading, page 3) is not read.
 *  R3 A line with no cells is a section heading (HEADINGS), the mix-ins heading followed by MIXINS_NOTE, or it throws.
 *  R4 A row has a name and 12 cells, one per column: a cell belongs to the column whose ANCHORS x is nearest its centre and
 *     must sit within COL_TOL of it; two cells in one column throw. Serving size is grams (a plain number), or a range
 *     ("1-2", Chives Seasoning) -> grams null; anything else throws. The 11 nutrition cells are plain numbers, or "<1" /
 *     "< 1" -> null (less than one is not a number the chain stated, `num()`); anything else throws. Calories From Fat is
 *     read and checked, but the schema has no field for it; addedSugarG is null (not published).
 *  R5 Component and portion, by section:
 *     - FRIES: "<Mini|Little|Regular|Large> <Five Guys|Cajun> Style" is component "<style> Style Fries", portion the size
 *       word in lowercase; any other name throws.
 *     - MILKSHAKES, MINI MILKSHAKES and MIX-INS: the portion is the shake the section serves, 'shake' after MILKSHAKES and
 *       'mini shake' after MINI MILKSHAKES (the second MIX-INS table, page 2, follows MINI MILKSHAKES and prints half
 *       portions). Under MINI MILKSHAKES a leading "Mini " leaves the name; a count in brackets ("(2 pieces)") leaves the
 *       name. A MIX-INS row is component "<name> (mix-in)", key "five-guys-mix-in-" + slugify(name), apart from the MEAT bacon.
 *     - every other section: a count in brackets (COUNT: "(2 pieces)", "(1 piece)", "(1 slice)", "(1/2 slice)", "(1oz.)",
 *       "(1tbs)", "(2)") is the portion label as printed and leaves the name; else the portion is 'serving'. A supplier
 *       ("(Supplier S)") stays in the name: two suppliers are two components, never averaged or picked between.
 *     Names lose the (R) and (TM) marks and keep everything else as printed. Key "five-guys-" + slugify(name).
 *  R6 Two rows landing on one component portion throw, except the one row in LEFT_OUT: a second "Mini Five Guys Style"
 *     (178 g, 413 kcal) printed where a "Mini Cajun Style" would sit, whose numbers are not Cajun-seasoned (8 mg more
 *     sodium than the first; a Cajun size prints 331 to 365 mg more). It is left out, never renamed; the first is kept. If
 *     the guide stops printing it, the build throws: take it out of LEFT_OUT.
 *  R6b SOURCE_ERRORS are left out, never fixed (the CHAINS-3 / CHAINS-4 rule for a panel that contradicts itself): the
 *     Hamburger Patty (65 g, 302 kcal against 16 g protein, 0 g carbs and 17 g fat: Atwater 217) and the Mini Patty (35 g,
 *     163 kcal against Atwater 117). Both print the same in the August 2026 guide. A SOURCE_ERRORS entry the guide no
 *     longer prints throws.
 *  R7 No items, aliases, parts or availability; removalKeys are empty (a removal subtracts from a build, and there is none).
 *  R8 sourceDate is the page-3 footer's date (FOOTER, "9-1-2026" -> 2026-09-01); else throw.
 *  R9 Spot checks, FULL label, each a build from components alone (itemKey null): six typed by hand from Five Guys' AUGUST
 *     2026 guide (AUG_PDF_URL, a SECOND, older source; its rows for these components print the same numbers), one of
 *     them a bun + bacon + ketchup sum, and one PARSE check typed from this guide's own mini shake base row (no older guide
 *     prints mini shakes). The August guide's Vanilla Shake Base (396 g, 670 kcal) differs from this one (315 g, 524):
 *     a menu change, so it is not a spot check.
 * D3: nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainComponent, ComponentPortion, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { num, panelOf, slugify } from '../lib/text';

export const HEADER = [
  'NUTRITION', 'ALLERGENS', 'Serving', 'Calories', 'Total Fat', 'Saturated', 'Trans Fat', 'Cholesterol', 'Sodium', 'Tree',
  'Calories', 'Carbs (g)', 'Fiber (g)', 'Sugars (g) Protein (g)', 'Milk', 'Eggs', 'Wheat', 'Soybean', 'Peanuts', 'Sesame',
  'Shellfish', 'Fish', 'From Fat', '(g)', 'Fat (g)', '(g)', '(mg)', '(mg)', 'Nuts', 'Size', '(g)',
];
export const HEADINGS = ['MEAT', 'BUN', 'FRIES - COOKED IN 100% PEANUT OIL', 'TOPPINGS', 'MILKSHAKES', 'MIX-INS', 'MINI MILKSHAKES', 'DRINKS', 'SAUCES', 'PEANUTS', 'OTHER ITEMS'];
export const MIXINS_NOTE = '(All nutritional values shown for the mix-ins are calculated from the manufacturer specifications.';
/** Column centres (serving, kcal, kcal from fat, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein), measured on the guide. */
export const ANCHORS = [106, 131, 156, 181, 208, 235, 262.7, 290.2, 315.3, 340.4, 365.4, 390.5];
const COL_TOL = 5;
const PAGES = 3;
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const ROW_DY = 2.0;
const CELL_MIN_X = 95;
const ALLERGEN_MIN_X = 400;
const TITLE = 'NUTRITION & ALLERGEN INFORMATION';
const FOOTER = /^Nutrition & Allergen - USA - (\d{1,2})-(\d{1,2})-(\d{4})$/;
const COUNT = / \((\d+(?:\/\d+)? (?:pieces?|slices?)|\d+oz\.|\d+tbs|\d+)\)/;
const FRIES = /^(Mini|Little|Regular|Large) (Five Guys|Cajun) Style$/;
const NUM = /^\d+(\.\d+)?$/;
/** R6: the one printed row left out (name and serving grams as printed). */
export const LEFT_OUT = [{ name: 'Mini Five Guys Style', grams: 178 }];
/** R6b: component portions whose printed panel contradicts itself, left out and never fixed. `<key>/<portion>`, as built by R5. */
export const SOURCE_ERRORS = ['five-guys-hamburger-patty/serving', 'five-guys-mini-patty/serving'];

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { section: string; shake: string | null; name: string; grams: number | null; cells: (number | null)[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('five-guys-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`five-guys-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

function linesOf(runs: Run[]): Run[][] {
  const out: Run[][] = [];
  for (const r of [...runs].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[last.length - 1].y - r.y) <= ROW_DY) last.push(r);
    else out.push([r]);
  }
  return out.map((l) => l.sort((a, b) => a.x - b.x));
}

/** R1-R4, R8: the guide's nutrition rows in print order, with their section, and the footer date. */
export function readGuide(tsv: string): { rows: GuideRow[]; date: string } {
  const runs = readRuns(tsv);
  const pages = [...new Set(runs.map((r) => r.page))];
  if (pages.length !== PAGES) throw new Error(`five-guys-us: ${pages.length} pages, not ${PAGES}`);
  if (runs.some((r) => r.r !== 0)) throw new Error('five-guys-us: a rotated run');
  const p1 = runs.filter((r) => r.page === 1);
  if (!p1.some((r) => r.text === TITLE) || !p1.some((r) => r.text === 'USA')) throw new Error('five-guys-us: page 1 is not the US guide');
  const top = p1.find((r) => r.text === 'NUTRITION');
  const meat = p1.filter((r) => r.text === 'MEAT' && top && r.y < top.y).sort((a, b) => b.y - a.y)[0];
  if (!top || !meat) throw new Error('five-guys-us: page 1 has no NUTRITION table');
  const head = p1.filter((r) => r.y <= top.y && r.y > meat.y).sort((a, b) => b.y - a.y || a.x - b.x).map((r) => r.text);
  if (head.join('|') !== HEADER.join('|')) throw new Error("five-guys-us: page 1 column labels are not the guide's");
  const stop = runs.find((r) => r.page === 2 && r.text === 'INGREDIENT LISTING');
  if (!stop) throw new Error('five-guys-us: page 2 has no INGREDIENT LISTING heading');
  const body = [
    ...linesOf(p1.filter((r) => r.y <= meat.y)),
    ...linesOf(runs.filter((r) => r.page === 2 && r.y > stop.y)),
  ];
  const rows: GuideRow[] = [];
  let section = '';
  let shake: string | null = null;
  for (const line of body) {
    const page = line[0].page;
    const nameRuns = line.filter((c) => c.x < CELL_MIN_X);
    const cells = line.filter((c) => c.x >= CELL_MIN_X);
    const far = cells.find((c) => c.x >= ALLERGEN_MIN_X);
    if (far) throw new Error(`five-guys-us: a run right of the nutrition columns on page ${page}: "${far.text}"`);
    const name = nameRuns.map((c) => c.text).join(' ').replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
    if (cells.length === 0) {
      const first = nameRuns[0]?.text ?? '';
      const rest = nameRuns.slice(1).map((c) => c.text).join(' ');
      if (HEADINGS.includes(first) && (rest === '' || (first === 'MIX-INS' && rest.startsWith(MIXINS_NOTE)))) {
        section = first;
        if (first === 'MILKSHAKES') shake = 'shake';
        if (first === 'MINI MILKSHAKES') shake = 'mini shake';
        continue;
      }
      throw new Error(`five-guys-us: unknown row "${name}" on page ${page}`);
    }
    if (!name) throw new Error(`five-guys-us: a row of cells with no name on page ${page}`);
    if (!section) throw new Error(`five-guys-us: row "${name}" comes before any section heading`);
    const where = `row "${name}" (page ${page})`;
    if (cells.length !== 12) throw new Error(`five-guys-us: ${where} has ${cells.length} cells, not 12`);
    const byColumn: string[] = [];
    for (const c of cells) {
      const centre = c.x + c.w / 2;
      const col = ANCHORS.reduce((best, a, j) => (Math.abs(a - centre) < Math.abs(ANCHORS[best] - centre) ? j : best), 0);
      if (Math.abs(ANCHORS[col] - centre) > COL_TOL) throw new Error(`five-guys-us: ${where} has a cell "${c.text}" between columns`);
      if (byColumn[col] !== undefined) throw new Error(`five-guys-us: ${where} has two cells in column ${col + 1}`);
      byColumn[col] = c.text;
    }
    const serving = byColumn[0];
    let grams: number | null;
    if (NUM.test(serving)) grams = Number(serving);
    else if (/^\d+-\d+$/.test(serving)) grams = null;
    else throw new Error(`five-guys-us: ${where} serving "${serving}" is neither grams nor a range`);
    const values = byColumn.slice(1).map((v, i) => {
      if (NUM.test(v)) return Number(v);
      if (/^<\s?1$/.test(v)) return num(v);
      throw new Error(`five-guys-us: ${where} column ${i + 2} "${v}" is not a plain number or "<1"`);
    });
    rows.push({ section, shake, name, grams, cells: values });
  }
  const foot = runs.filter((r) => r.page === PAGES).map((r) => r.text.match(FOOTER)).filter((m): m is RegExpMatchArray => m !== null);
  if (foot.length !== 1) throw new Error(`five-guys-us: ${foot.length} footer dates on page ${PAGES}, not 1`);
  const [, m, d, y] = foot[0];
  return { rows, date: `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` };
}

/** R5: the component and the portion label a row lands on. */
export function placeOf(r: GuideRow): { key: string; name: string; label: string } {
  if (r.section.startsWith('FRIES')) {
    const m = r.name.match(FRIES);
    if (!m) throw new Error(`five-guys-us: fries row "${r.name}" is not "<size> <style> Style"`);
    const name = `${m[2]} Style Fries`;
    return { key: `five-guys-${slugify(name)}`, name, label: m[1].toLowerCase() };
  }
  if (r.section === 'MILKSHAKES' || r.section === 'MINI MILKSHAKES' || r.section === 'MIX-INS') {
    if (!r.shake) throw new Error(`five-guys-us: row "${r.name}" serves no shake`);
    let base = r.section === 'MINI MILKSHAKES' ? r.name.replace(/^Mini /, '') : r.name;
    base = base.replace(/ \(\d+ pieces?\)/, '');
    if (r.section === 'MIX-INS') return { key: `five-guys-mix-in-${slugify(base)}`, name: `${base} (mix-in)`, label: r.shake };
    return { key: `five-guys-${slugify(base)}`, name: base, label: r.shake };
  }
  const m = r.name.match(COUNT);
  const name = m ? (r.name.slice(0, m.index) + r.name.slice((m.index ?? 0) + m[0].length)).trim() : r.name;
  return { key: `five-guys-${slugify(name)}`, name, label: m ? m[1] : 'serving' };
}

function panelOfRow(r: GuideRow): Panel {
  const [kcal, , fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG] = r.cells;
  return panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG });
}

export const FG_PDF_URL = 'https://www.fiveguys.com/wp-content/uploads/2026/09/Five-Guys-US-Nutrition-Allergen-Guide-English-September-2026.pdf';
export const AUG_PDF_URL = 'https://www.fiveguys.com/wp-content/uploads/2026/08/Five-Guys-US-Nutrition-Allergen-Guide-English-August-2026.pdf';
const AUG = `Five Guys' August 2026 US guide (${AUG_PDF_URL}, sha256 21a61297), page 1`;

/** R9: typed by hand, every field named; a "<1" is null and not compared. [id, parts, where, observed]. */
const SPOT: [string, [string, string, number][], string, Partial<Panel>][] = [
  ['hamburger-bun-august', [['five-guys-hamburger-bun', 'serving', 1]], `${AUG}, the row Bun (77 g; this guide calls it Hamburger Bun): a SECOND, older source`,
    { kcal: 240, fatG: 8, satFatG: 3, transFatG: 0, cholesterolMg: 5, sodiumMg: 310, carbsG: 35, fiberG: 1, sugarG: 6, proteinG: 7 }],
  ['bun-bacon-ketchup-august', [['five-guys-hamburger-bun', 'serving', 1], ['five-guys-bacon-supplier-s', '2 pieces', 1], ['five-guys-ketchup', 'serving', 1]],
    `${AUG}, the rows Bun (77 g), Bacon (2 pieces) (Supplier S) and Ketchup summed by hand: a SECOND, older source, and a sum Five Guys does not print`,
    { kcal: 340, fatG: 14, satFatG: 5, transFatG: 0, cholesterolMg: 20, sodiumMg: 680, carbsG: 40, fiberG: 1, sugarG: 10, proteinG: 12 }],
  ['cheese-supplier-k-1-slice-august', [['five-guys-cheese-supplier-k', '1 slice', 1]], `${AUG}, the row Cheese (1 slice) (Supplier K); its carbs and sugars "<1" are not compared: a SECOND, older source`,
    { kcal: 70, fatG: 6, satFatG: 3.5, transFatG: 0, cholesterolMg: 20, sodiumMg: 300, fiberG: 0, proteinG: 4 }],
  ['bacon-supplier-d-1-piece-august', [['five-guys-bacon-supplier-d', '1 piece', 1]], `${AUG}, the row Bacon (1 piece) (Supplier D): a SECOND, older source`,
    { kcal: 36, fatG: 3, satFatG: 1, transFatG: 0, cholesterolMg: 5, sodiumMg: 106, carbsG: 0, fiberG: 0, sugarG: 0, proteinG: 3 }],
  ['little-five-guys-style-fries-august', [['five-guys-five-guys-style-fries', 'little', 1]], `${AUG}, the row Little Five Guys Style (227 g): a SECOND, older source`,
    { kcal: 526, fatG: 23, satFatG: 4, transFatG: 0, cholesterolMg: 0, sodiumMg: 531, carbsG: 72, fiberG: 8, sugarG: 2, proteinG: 8 }],
  ['oreo-creme-mix-in-shake-august', [['five-guys-mix-in-oreo-creme', 'shake', 1]], `${AUG}, the MIX-INS row Oreo (R) Creme (50 g): a SECOND, older source`,
    { kcal: 320, fatG: 25, satFatG: 7, transFatG: 0, cholesterolMg: 0, sodiumMg: 48, carbsG: 23, fiberG: 0, sugarG: 23, proteinG: 0 }],
  ['vanilla-shake-base-mini-shake-guide', [['five-guys-vanilla-shake-base', 'mini shake', 1]],
    `${FG_PDF_URL}, page 1, the MINI MILKSHAKES row Mini Vanilla Shake Base (155 g), typed by hand from the prep seat's reading of the PDF on 2026-12-05: a PARSE check, not a second source`,
    { kcal: 250, fatG: 12, satFatG: 8, transFatG: 0, cholesterolMg: 48, sodiumMg: 157, carbsG: 33, fiberG: 0, sugarG: 32, proteinG: 5 }],
];

const adapter: ChainAdapter = {
  chain: 'five-guys-us',
  chainName: 'Five Guys',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: FG_PDF_URL, landingUrl: 'https://www.fiveguys.com/nutritional-allergy-information/', file: 'five-guys-us.tsv' }],
  sourceDate(_id, body) {
    return readGuide(body).date;
  },
  parse(bodies) {
    const components = new Map<string, ChainComponent>();
    const left = new Set<string>();
    for (const r of readGuide(bodies.nutrition ?? '').rows) {
      const { key, name, label } = placeOf(r);
      const c = components.get(key) ?? { key, name, removalKeys: [], portions: [] };
      if (c.name !== name) throw new Error(`five-guys-us: component ${key} is named "${c.name}" and "${name}"`);
      if (c.portions.some((p) => p.label === label)) {
        const out = LEFT_OUT.find((l) => l.name === r.name && l.grams === r.grams);
        if (!out || left.has(out.name)) throw new Error(`five-guys-us: component ${key} portion "${label}" comes from two rows`);
        left.add(out.name);
        continue;
      }
      const portion: ComponentPortion = { label, grams: r.grams, panel: panelOfRow(r), sourceId: 'nutrition' };
      c.portions.push(portion);
      components.set(key, c);
    }
    for (const l of LEFT_OUT) if (!left.has(l.name)) throw new Error(`five-guys-us: LEFT_OUT row "${l.name}" (${l.grams} g) is not in the guide`);
    for (const e of SOURCE_ERRORS) {
      const [key, label] = e.split('/');
      const c = components.get(key);
      const at = c ? c.portions.findIndex((p) => p.label === label) : -1;
      if (!c || at < 0) throw new Error(`five-guys-us: SOURCE_ERRORS entry ${e} is not in the guide`);
      c.portions.splice(at, 1);
      if (c.portions.length === 0) components.delete(key);
    }
    return { items: [], components: [...components.values()] };
  },
  spotChecks: SPOT.map(([id, parts, where, values]) => ({
    id, itemKey: null, removeComponentKeys: [],
    addParts: parts.map(([componentKey, portionLabel, quantity]) => ({ componentKey, portionLabel, quantity })),
    observed: panelOf(values), observedAt: '2026-12-05', where,
  })),
};

export default adapter;
