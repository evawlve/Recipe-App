/**
 * Moe's Southwest Grill (US), COMPONENTS ONLY: the chain's 3-page "Nutrition Chart" PDF at MOES_PDF_URL (file name
 * "MOES_1906368_Nutrition_Chart_2026_R4.pdf", on the chain's own Contentful asset host), which https://www.moes.com/menu
 * links (https://www.moes.com/nutrition answers 301 to it) (s481 seat-chains7, 2026-12-05). The chart prints what a Moe's
 * order is BUILT from, each at the portion a dish uses (a protein Small / Medium / Double, rice "Ingredient for Burrito",
 * beans "Cup"), and no burrito, bowl or taco as a whole and no weights. So every printed row is a component portion and
 * `items` is empty: a default build ("moes homewrecker") is a design call, never a row this adapter can read. The PDF is
 * read by `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's only source body; its raw directory keeps the
 * PDF, the TSV and a fetch.json whose sha256 is the TSV's (the PDF's own sha256 is on the TSV's first line). Never run
 * fetch-sources.ts for this chain: it would save the PDF's bytes under the TSV's name (and the header check throws).
 * Modelled on five-guys-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-7, 2026-12-05):
 *  M1 The TSV's first two lines are the pdf-text v1 header; the chart has PAGES pages and no rotated run. Pages 1 and 2
 *     each print the column labels as two lines, exactly LABELS then UNITS (left to right); page 3 is the disclaimer
 *     and must carry DISCLAIMER_END (the chart's only "MOES.COM"). Anything else throws.
 *  M2 Columns: a cell belongs to the column whose label (CALS ... PROT, on its own page) starts nearest the cell's start
 *     x, within COL_TOL (cells are printed left-aligned under their label); two cells in one column throw. Runs left of
 *     CELL_MIN_X are the name.
 *  M3 Lines: the runs of pages 1 and 2 below the UNITS line and above the page's LEGEND line, top to bottom, a run
 *     joining the line when its y is within ROW_DY of the run before it. The LEGEND line (the proteins' portion key,
 *     "SMALL: TACOS, KIDS MEAL / MEDIUM: BURRITO, ... / DOUBLE: DOUBLE PROTEIN") and "PAGE <n>" below it are page
 *     furniture, required once each on pages 1 and 2; nothing below the LEGEND is read.
 *  M4 A line with no cells is a section heading (HEADINGS, each once, in print order across the two pages) or, when it
 *     sits within WRAP_DY below the row before it, the second line of that row's name ("(Tacos, Kids)", "free
 *     modifier", "Bowl, Nacho, Quesadilla, Stack"), joined with a space; else it throws.
 *  M5 A row has a name and exactly 10 cells, each a plain number (kcal, fat, sat fat, trans fat, cholesterol, sodium,
 *     carbs, fiber, sugar, protein, as labelled); anything else throws. addedSugarG is null (not published); grams are
 *     null on every portion (the chart prints no weight; a "Medium" is the chart's word, not a number).
 *  M6 Component and portion label, by section:
 *     - FRESH INGREDIENTS: one printed portion per ingredient, so the whole printed name is the component ("Onions,
 *       Diced", "Jalapenos, Pickled": pickled and fresh are two foods) and the label is 'serving'.
 *     - PROTEINS and DRINKS: "<component>, <portion>": the component is the text before the first ", ", the label the
 *       rest in lowercase, one of PROTEIN_LABELS / DRINK_LABELS, else throw. The one wrapped "(Tacos, Kids)" restates
 *       the LEGEND's "SMALL: TACOS, KIDS MEAL" and leaves the label (every protein's small is 'small'). Tofu prints
 *       "Large" where the others print "Double": kept as printed, never renamed.
 *     - every other section names ONE component (SECTION_COMPONENT): the printed name starts with it, then ", " or " ";
 *       the label is the rest as printed, in lowercase ("ingredient for burrito", "cup", "add-on, small", "jr.
 *       ingredient portion/taco fresh free modifier"); else throw.
 *     Names keep the chart's characters (Moe’s, 12”). Key "moes-" + slugify(name). Two rows on one component portion
 *     throw. "Guac" and "Tortilla Chips" under FRESH INGREDIENTS are the 'serving' portion of the GUAC and TORTILLA
 *     CHIPS components.
 *  M7 No items, aliases, parts, availability or removalKeys. Every printed row passes the 4/4/9 gate (0 of 84 fail,
 *     MEASURED by the seat), so nothing is left out; a refresh that prints a self-contradicting row fails the build's
 *     atwater gate, and a person decides.
 *  M8 sourceDate null: the chart prints no date (the file name's "2026_R4" is a revision; the PDF's own metadata date is
 *     not in the TSV), so the freshness gate falls back to fetchedAt (the Little Caesars rule).
 *  M9 Spot checks, FULL label: seven builds from components alone (itemKey null), typed by hand from the prep seat's OWN
 *     read of the PDF (a standard-library Python read of its content streams, never pdf-text.ts or this parser): six
 *     single rows and one tortilla + rice + beans + chicken sum the chart does not print. They prove the PARSE (column
 *     order, wrapped names, labels, both pages), not the chain's numbers: there is no second Moe's source.
 * D3: nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainComponent, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const LABELS = ['INGREDIENTS', 'CALS', 'FAT', 'SATFAT', 'TRANSFAT', 'CHOL', 'SOD', 'CARB', 'TOTAL', 'SUGAR', 'PROT'];
export const UNITS = ['(KCAL)', '(G)', '(G)', '(G)', '(MG)', '(MG)', '(G)', 'FIBER (G)', '(G)', '(G)'];
export const LEGEND = 'PROTEINS SMALL: SMALL: TACOS, KIDS MEAL MEDIUM: MEDIUM: BURRITO, BOWLS, SALADS, NACHOS, QUESADILLAS, STACKS DOUBLE: DOUBLE: DOUBLE PROTEIN (PROTEIN CLAIM ITEMS)';
export const HEADINGS = ['TORTILLA CHIPS', 'PROTEINS', 'QUESO', 'GUAC', 'SEASONED RICE', 'CILANTRO LIME RICE', 'BLACK BEANS', 'PINTO BEANS', 'FRESH INGREDIENTS', 'DRINKS'];
export const SECTION_COMPONENT: Record<string, string> = {
  'TORTILLA CHIPS': 'Tortilla Chips', QUESO: 'Queso', GUAC: 'Guac', 'SEASONED RICE': 'Seasoned Rice',
  'CILANTRO LIME RICE': 'Cilantro Lime Rice', 'BLACK BEANS': 'Black Beans', 'PINTO BEANS': 'Pinto Beans',
};
export const PROTEIN_LABELS = ['small', 'medium', 'double', 'large'];
export const DRINK_LABELS = ['kids', 'regular', 'large'];
const SMALL_NOTE = 'small (tacos, kids)';
const DISCLAIMER_END = 'FOR MORE DETAILED ALLERGEN INFORMATION, PLEASE VISIT MOES.COM.';
const PAGES = 3;
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const ROW_DY = 2.0;
const WRAP_DY = 9.0;
const COL_TOL = 3.0;
const CELL_MIN_X = 150;
const NUM = /^\d+(\.\d+)?$/;

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type ChartRow = { section: string; name: string; page: number; cells: number[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('moes-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`moes-us: a TSV line with ${f.length} fields: "${line}"`);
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

const textOf = (line: Run[]): string => line.map((r) => r.text).join(' ');

/** M1-M5: the chart's rows in print order, each with its section, its name (wrapped lines joined) and its 10 numbers. */
export function readChart(tsv: string): ChartRow[] {
  const runs = readRuns(tsv);
  const pages = [...new Set(runs.map((r) => r.page))];
  if (pages.length !== PAGES) throw new Error(`moes-us: ${pages.length} pages, not ${PAGES}`);
  if (runs.some((r) => r.r !== 0)) throw new Error('moes-us: a rotated run');
  if (!runs.some((r) => r.page === 3 && r.text.endsWith(DISCLAIMER_END))) throw new Error("moes-us: page 3 is not Moe's disclaimer");
  const rows: ChartRow[] = [];
  const seen: string[] = [];
  let section = '';
  for (const page of [1, 2]) {
    const lines = linesOf(runs.filter((r) => r.page === page));
    const top = lines.findIndex((l) => textOf(l) === LABELS.join(' '));
    if (top < 0 || textOf(lines[top + 1] ?? []) !== UNITS.join(' ')) throw new Error(`moes-us: page ${page} column labels are not the chart's`);
    const legend = lines.filter((l) => textOf(l) === LEGEND);
    if (legend.length !== 1) throw new Error(`moes-us: ${legend.length} portion legends on page ${page}, not 1`);
    const end = lines.indexOf(legend[0]);
    if (lines.slice(end + 1).map(textOf).join('|') !== `PAGE ${page}`) throw new Error(`moes-us: page ${page} has more than "PAGE ${page}" below its legend`);
    const anchors = lines[top].slice(1).map((r) => r.x);
    let last: { row: ChartRow; y: number } | null = null;
    for (const line of lines.slice(top + 2, end)) {
      const nameRuns = line.filter((c) => c.x < CELL_MIN_X);
      const cells = line.filter((c) => c.x >= CELL_MIN_X);
      const name = nameRuns.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim();
      const y = line[0].y;
      if (cells.length === 0) {
        if (HEADINGS.includes(name)) {
          if (HEADINGS[seen.length] !== name) throw new Error(`moes-us: heading "${name}" out of order on page ${page}`);
          seen.push(name);
          section = name;
          last = null;
          continue;
        }
        if (last && last.y - y > 0 && last.y - y <= WRAP_DY && name) {
          last.row.name = `${last.row.name} ${name}`;
          last = null;
          continue;
        }
        throw new Error(`moes-us: unknown row "${name}" on page ${page}`);
      }
      if (!name) throw new Error(`moes-us: a row of cells with no name on page ${page}`);
      if (!section) throw new Error(`moes-us: row "${name}" comes before any section heading`);
      const where = `row "${name}" (page ${page})`;
      if (cells.length !== 10) throw new Error(`moes-us: ${where} has ${cells.length} cells, not 10`);
      const byColumn: string[] = [];
      for (const c of cells) {
        const col = anchors.reduce((best, a, j) => (Math.abs(a - c.x) < Math.abs(anchors[best] - c.x) ? j : best), 0);
        if (Math.abs(anchors[col] - c.x) > COL_TOL) throw new Error(`moes-us: ${where} has a cell "${c.text}" between columns`);
        if (byColumn[col] !== undefined) throw new Error(`moes-us: ${where} has two cells in column ${col + 1}`);
        byColumn[col] = c.text;
      }
      const values = byColumn.map((v, i) => {
        if (!NUM.test(v)) throw new Error(`moes-us: ${where} column ${i + 1} "${v}" is not a plain number`);
        return Number(v);
      });
      const row: ChartRow = { section, name, page, cells: values };
      rows.push(row);
      last = { row, y };
    }
  }
  if (seen.length !== HEADINGS.length) throw new Error(`moes-us: ${seen.length} section headings, not ${HEADINGS.length}`);
  return rows;
}

/** M6: the component and the portion label a row lands on. */
export function placeOf(r: ChartRow): { key: string; name: string; label: string } {
  let name: string;
  let label: string;
  if (r.section === 'FRESH INGREDIENTS') {
    name = r.name;
    label = 'serving';
  } else if (r.section === 'PROTEINS' || r.section === 'DRINKS') {
    const at = r.name.indexOf(', ');
    if (at < 0) throw new Error(`moes-us: ${r.section} row "${r.name}" is not "<name>, <portion>"`);
    name = r.name.slice(0, at);
    label = r.name.slice(at + 2).toLowerCase();
    if (r.section === 'PROTEINS' && label === SMALL_NOTE) label = 'small';
    const allowed = r.section === 'PROTEINS' ? PROTEIN_LABELS : DRINK_LABELS;
    if (!allowed.includes(label)) throw new Error(`moes-us: ${r.section} row "${r.name}" has the portion "${label}"`);
  } else {
    name = SECTION_COMPONENT[r.section];
    const rest = name && r.name.startsWith(`${name}, `) ? r.name.slice(name.length + 2) : name && r.name.startsWith(`${name} `) ? r.name.slice(name.length + 1) : '';
    if (!rest) throw new Error(`moes-us: ${r.section} row "${r.name}" does not start with its component name`);
    label = rest.toLowerCase();
  }
  return { key: `moes-${slugify(name)}`, name, label };
}

function panelOfRow(r: ChartRow): Panel {
  const [kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG] = r.cells;
  return panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG });
}

export const MOES_PDF_URL = 'https://assets.ctfassets.net/zqt8tllj2cy0/229Bgcvw5c0RwcUkhyghXG/d3722a14b4b1dd925316a8936200f5bd/MOES_1906368_Nutrition_Chart_2026_R4.pdf';
const SEEN = `${MOES_PDF_URL}, typed by hand from the prep seat's own read of the PDF (Python standard library, not pdf-text.ts) on 2026-12-05`;
const PARSE = 'a PARSE check, not a second source';

/** M9: [id, parts, where, observed], every field named. */
const SPOT: [string, [string, string, number][], string, Partial<Panel>][] = [
  ['adobo-chicken-medium', [['moes-adobo-chicken', 'medium', 1]], `${SEEN}, page 1, the row "Adobo Chicken, Medium": ${PARSE}`,
    { kcal: 100, fatG: 5, satFatG: 2, transFatG: 0, cholesterolMg: 80, sodiumMg: 510, carbsG: 1, fiberG: 1, sugarG: 0, proteinG: 14 }],
  ['queso-cup', [['moes-queso', 'cup', 1]], `${SEEN}, page 1, the row "Queso, Cup": ${PARSE}`,
    { kcal: 410, fatG: 32, satFatG: 21, transFatG: 2, cholesterolMg: 95, sodiumMg: 1590, carbsG: 11, fiberG: 0, sugarG: 2, proteinG: 17 }],
  ['cilantro-lime-rice-burrito', [['moes-cilantro-lime-rice', 'ingredient for burrito', 1]], `${SEEN}, page 1, the row "Cilantro Lime Rice, Ingredient for Burrito": ${PARSE}`,
    { kcal: 140, fatG: 3, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 231, carbsG: 27, fiberG: 0, sugarG: 0, proteinG: 3 }],
  ['black-beans-jr-wrapped', [['moes-black-beans', 'jr. ingredient portion/taco fresh free modifier', 1]],
    `${SEEN}, page 1, the row "Black Beans Jr. Ingredient portion/taco fresh" printed over two lines with "free modifier": ${PARSE}`,
    { kcal: 30, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 120, carbsG: 6, fiberG: 2, sugarG: 0, proteinG: 2 }],
  ['moes-sauce', [['moes-moe-s-sauce', 'serving', 1]], `${SEEN}, page 2, the FRESH INGREDIENTS row "Moe’s Sauce": ${PARSE}`,
    { kcal: 110, fatG: 11, satFatG: 2, transFatG: 0, cholesterolMg: 15, sodiumMg: 410, carbsG: 3, fiberG: 0, sugarG: 2, proteinG: 1 }],
  ['coca-cola-large', [['moes-coca-cola', 'large', 1]], `${SEEN}, page 2, the last row "Coca-Cola, Large": ${PARSE}`,
    { kcal: 360, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 100, carbsG: 97, fiberG: 1, sugarG: 97, proteinG: 0 }],
  ['tortilla-rice-beans-chicken-sum', [['moes-12-flour-tortilla', 'serving', 1], ['moes-seasoned-rice', 'ingredient for burrito', 1],
    ['moes-black-beans', 'ingredient portion for burrito, bowl, nacho, quesadilla, stack', 1], ['moes-adobo-chicken', 'medium', 1]],
  `${SEEN}, the rows "12” Flour Tortilla", "Seasoned Rice, Ingredient for Burrito", "Black Beans, Ingredient portion for Burrito, Bowl, Nacho, Quesadilla, Stack" and "Adobo Chicken, Medium" summed by hand (a sum Moe's does not print): ${PARSE}`,
    { kcal: 620, fatG: 16, satFatG: 5, transFatG: 0, cholesterolMg: 80, sodiumMg: 1409, carbsG: 91, fiberG: 5, sugarG: 1, proteinG: 28 }],
];

const adapter: ChainAdapter = {
  chain: 'moes-us',
  chainName: "Moe's Southwest Grill",
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: MOES_PDF_URL, landingUrl: 'https://www.moes.com/menu', file: 'moes-us.tsv' }],
  sourceDate() {
    return null;
  },
  parse(bodies) {
    const components = new Map<string, ChainComponent>();
    for (const r of readChart(bodies.nutrition ?? '')) {
      const { key, name, label } = placeOf(r);
      const c = components.get(key) ?? { key, name, removalKeys: [], portions: [] };
      if (c.name !== name) throw new Error(`moes-us: component ${key} is named "${c.name}" and "${name}"`);
      if (c.portions.some((p) => p.label === label)) throw new Error(`moes-us: component ${key} portion "${label}" comes from two rows`);
      c.portions.push({ label, grams: null, panel: panelOfRow(r), sourceId: 'nutrition' });
      components.set(key, c);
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
