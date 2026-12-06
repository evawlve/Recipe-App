/**
 * Domino's (US): the chain's own 21-page "Domino's Nutrition Guide" PDF (every page dated "April 2026"), served at
 * DOMINOS_PDF_URL from Domino's own CMS (s481 seat-chains8, 2026-12-05). Its nutrition page
 * https://www.dominos.com/en/pages/content/nutritional/nutrition builds its links in a script, so a plain GET of it names
 * no PDF (the Popeyes precedent). The PDF is read by `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's
 * only source body; its raw directory keeps the PDF, the TSV and a fetch.json whose sha256 is the TSV's (the PDF's own
 * sha256 is on the TSV's first line). Never run fetch-sources.ts for this chain: it would save the PDF's bytes under the
 * TSV's name (and the header check throws). Modelled on moes-us.ts (components) and popeyes-us.ts (rotated headers).
 *
 * Rules this adapter applies (s481 row CHAINS-8, 2026-12-05):
 *  D1 The TSV's first two lines are the pdf-text v1 header; the guide has PAGES pages. Runs whose text is page
 *     FURNITURE (the title "Domino's Nutrition Guide", the date, "Ingredient Nutrition Per Serving Size", the three
 *     footer lines, the drinks note, the page number) are dropped before anything is read; the date runs feed D9.
 *  D2 What is read: the 13 BUILD-YOUR-OWN pages (PIZZA_PAGES, one pizza size + crust each), the SPECIALTY page and the
 *     SIDES page ("Sandwiches, Pasta, Chicken & Sides"). What is left out, each checked by its printed title so a
 *     reshuffled guide throws: page 1 (cover), page 16 (Hand Tossed Breakfast Pizzas) and page 19 (Domino's Hoagies),
 *     both printed "*VARIANCE" and sold only in select markets, with build-your-own tables whose base differs by the
 *     named pizza (a later row), pages 20-21 (allergens, English and Spanish). Page 18 is a second, reflowed copy of
 *     the sides table: every number row on it must equal a row of page 17 (same 12 numbers), else throw; it adds none.
 *  D3 Columns: on every page read, the rotated runs in x order are exactly HEADER (pizza pages) or SERVING + HEADER
 *     (specialty and sides), else throw. A number run belongs to the column whose rotated label is nearest the run's
 *     CENTRE (x + w/2), within COL_TOL; each of the 12 number columns exactly once per row, else throw. Runs on one
 *     page within ROW_DY of the run above are one line.
 *  D4 Pizza pages: the lines above the column labels are the pie's title (one or two lines, a trailing "*" = "Only
 *     available in select markets", dropped) and "of <n/d> of Pizza"; the title must read <inches>" <size words>
 *     <crust> Pizza. Below them, a line whose runs all start right of CELL_MIN_X and hold no number is a heading,
 *     exactly PIZZA_SECTIONS in that order ("CHEESE ONLY PIZZAS" is the same heading); a line with a name left of
 *     CELL_MIN_X and 12 numbers is a row; anything else throws. Every printed row is one COMPONENT PORTION: the
 *     component is the printed name (a trailing "*" select-markets mark dropped; a crust's "(Serving Size is n/d of
 *     Pizza)" note dropped after it is checked to equal the page's own serving, else throw); the label is
 *     `<title in lowercase, without " pizza">, <n/d> of pizza`, and the two cheese sections add their own heading in
 *     lowercase (", cheese only pizza" / ", cheese pizza along with other toppings": the guide prints different
 *     cheese portions for a cheese-only pie). grams = the printed Weight (g). Key "dominos-" + slugify(name).
 *     Two rows on one component portion throw.
 *  D5 Specialty page: one heading, SPECIALTY_HEADING (the panels are for a Hand Tossed crust). A line with only a
 *     name is a pizza; a line with a serving run "S|M|L|XL (n/d pizza)" and 12 numbers is a size row and belongs to
 *     the pizza name whose line is nearest in y; each pizza must get exactly S, M, L, XL in that order, else throw.
 *     Each size row is one ITEM: key "dominos-" + slugify(name) + "-" + SIZE word, variant
 *     `crust=hand tossed;serving=<n/d> pizza;size=<small|medium|large|xl>`, servingG the printed weight.
 *  D6 Sides page: a heading is one of SIDES_SECTIONS in that order; a row is the name left of CELL_MIN_X, the serving
 *     (words right of CELL_MIN_X: "4 pieces", "1/2 Sandwich", "1.5 oz packet") and 12 numbers. Each row is one ITEM:
 *     key "dominos-" + slugify(name), name as printed ("Plain Wings (No sauce)", the dipping cups' bare "Ranch") and
 *     then D11, variant `serving=<serving in lowercase>` (the panel is for that serving, not for a whole order: a
 *     sandwich panel is half a sandwich), servingG the printed weight. Two rows on one key throw.
 *  D7 Numbers are plain numbers >= 0 ("0.0" reads 0); addedSugarG is the printed Added Sugars. A published 0 is 0.
 *  D8 Every row read passes the 4/4/9 gate (0 of 647 fail, MEASURED by the seat's own read), so nothing is left out
 *     for it and no row carries atwaterExempt; a refresh that prints a self-contradicting row fails the build's
 *     atwater gate, and a person decides. No availability (no row read is marked; the "*" rows are components, which
 *     carry none), no aliases, parts or removalKeys.
 *  D9 sourceDate: every page read prints the same "<Month> <YYYY>" date run ("April 2026" -> 2026-04-01), else throw.
 *  D10 Spot checks, FULL label, typed by hand from the prep seat's OWN read of the PDF (a standard-library Python read
 *     of its content streams, never pdf-text.ts or this parser): items, single component portions and one pepperoni
 *     slice built from four component rows (a sum Domino's does not print). They prove the PARSE, not the chain's
 *     numbers: there is no second Domino's source.
 *  D11 (s481 DOMINOS-PIECES) A sides row whose printed serving is PART of an order says so in its name, in the guide's
 *     own words (`sideName()`); the key stays the printed name's, so foodIds do not move. "1 piece" -> `<name> Piece`
 *     (`Stuffed Cheesy Bread Piece`: the singular names one piece, a typed count of 2 or more bills that many, a plural
 *     with no count falls through by the reader's count-unsaid rule). A count of pieces ("3 pieces", "4 pieces",
 *     "8 pieces") or a fraction ("1/2 Sandwich", "1/4 of Loaded Tots") -> `<name> (<serving in lowercase>)`, so the
 *     bare name of the dish is a subset and falls through: the guide never prints how many pieces an order holds, and
 *     half a sandwich is never billed as the sandwich. A serving of ONE named item ("1 brownie", "1 cake", "1 cup",
 *     "1 Dish", "1 container") or a measure ("1.5 cup", "1.5 oz packet") keeps the printed name.
 * D3 (attribution): nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainComponent, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Weight (g)', 'Calories', 'Total Fat (g)', 'Saturated Fat (g)', 'Trans Fat (g)', 'Cholesterol (mg)', 'Sodium (mg)',
  'Carbohydrates (g)', 'Fiber (g)', 'Total Sugars (g)', 'Added Sugars (g)', 'Protein (g)',
];
export const SERVING = 'Serving Size';
export const PIZZA_PAGES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
export const SPECIALTY_PAGE = 15;
export const SIDES_PAGE = 17;
export const SIDES_COPY_PAGE = 18;
/** D2: the pages left out, each by a title it must print. */
export const LEFT_OUT: [number, string][] = [
  [1, 'DOMINO’S NUTRITION GUIDE'], [16, 'Hand Tossed Breakfast Pizzas'], [19, 'Domino\'s Hoagies'], [20, 'PRODUCT ALLERGEN INFORMATION'],
  [21, 'INFORMACIÓN SOBRE LOS ALÉRGENOS DE LOS PRODUCTOS'],
];
export const PIZZA_SECTIONS = ['CRUST', 'SAUCE', 'CHEESE ONLY PIZZA', 'CHEESE PIZZA ALONG WITH OTHER TOPPINGS',
  '1 TOPPING PIZZA (additional toppings will change nutrition values)'];
const SECTION_ALIAS: Record<string, string> = { 'CHEESE ONLY PIZZAS': 'CHEESE ONLY PIZZA' };
const CHEESE_SECTIONS = new Set(['CHEESE ONLY PIZZA', 'CHEESE PIZZA ALONG WITH OTHER TOPPINGS']);
export const SPECIALTY_HEADING = 'SPECIALTY PIZZAS (info for Hand Tossed Crust)';
export const SIDES_SECTIONS = ['BREADS', 'CHICKEN', 'DESSERTS', 'DIPPING CUPS', 'LOADED TOTS', 'OVEN-BAKED SANDWICHES',
  'PENNE PASTA', 'SALADS', 'SALAD DRESSINGS'];
export const SIZES: Record<string, string> = { S: 'small', M: 'medium', L: 'large', XL: 'xl' };
const FURNITURE = new Set([
  'Domino\'s Nutrition Guide',
  'Ingredient Nutrition Per Serving Size',
  'The pizza products listed in this publication, when made with approved Domino’s Pizza ingredients, will provide the nutritional composition as indicated. Information may vary slightly depending on',
  'location and supplier. The nutrition information is generated by the industry standard Genesis R&D Nutritional software. The ingredient listings are provided by ingredient manufacturers.',
  '* Note: Only available in select markets. Check with your local store.',
  'Nutrition Information for Drinks are available on package label',
]);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DATE = new RegExp(`^(${MONTHS.join('|')}) (\\d{4})$`);
const PAGES = 21;
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const ROW_DY = 1.0;
const COL_TOL = 6.0;
const CELL_MIN_X = 150;
const NUM = /^\d+(\.\d+)?$/;
const TITLE = /^(\d+)" (Extra Small|Small|Medium|Large|Extra Large) (.+) Pizza$/;

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; section: string; name: string; serving: string; cells: number[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('dominos-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`dominos-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

const isFurniture = (r: Run): boolean => FURNITURE.has(r.text) || DATE.test(r.text) || (r.text === String(r.page) && r.y < 20);

function linesOf(runs: Run[]): Run[][] {
  const out: Run[][] = [];
  for (const r of [...runs].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[last.length - 1].y - r.y) <= ROW_DY) last.push(r);
    else out.push([r]);
  }
  return out.map((l) => l.sort((a, b) => a.x - b.x));
}

const textOf = (runs: Run[]): string => runs.map((r) => r.text).join(' ').replace(/\s+/g, ' ').trim();

type Page = { labels: Run[]; lines: Run[][] };

/** D1, D3: one page's rotated column labels (checked) and its content lines, furniture dropped. */
function pageOf(runs: Run[], page: number, header: string[]): Page {
  const onPage = runs.filter((r) => r.page === page);
  const labels = onPage.filter((r) => r.r === 1).sort((a, b) => a.x - b.x);
  if (labels.map((r) => r.text).join('|') !== header.join('|')) throw new Error(`dominos-us: page ${page} column labels are not the guide's`);
  return { labels, lines: linesOf(onPage.filter((r) => r.r === 0 && !isFurniture(r))) };
}

/** D3: the 12 number runs of a line, each placed by its centre under its own label; returns the values in HEADER order. */
function cellsOf(line: Run[], labels: Run[], where: string): number[] {
  const numbers = labels.slice(labels.length - HEADER.length);
  const nums = line.filter((r) => r.x >= CELL_MIN_X && NUM.test(r.text));
  if (nums.length !== HEADER.length) throw new Error(`dominos-us: ${where} has ${nums.length} numbers, not ${HEADER.length}`);
  const byColumn: number[] = [];
  for (const c of nums) {
    const centre = c.x + c.w / 2;
    const col = numbers.reduce((best, l, j) => (Math.abs(l.x - centre) < Math.abs(numbers[best].x - centre) ? j : best), 0);
    if (Math.abs(numbers[col].x - centre) > COL_TOL) throw new Error(`dominos-us: ${where} has a number "${c.text}" between columns`);
    if (byColumn[col] !== undefined) throw new Error(`dominos-us: ${where} has two numbers under "${HEADER[col]}"`);
    byColumn[col] = Number(c.text);
  }
  return byColumn;
}

const isHeading = (line: Run[]): boolean => line.every((r) => r.x >= CELL_MIN_X && !NUM.test(r.text));

/** D4: one build-your-own page: its pie, its serving and its rows (component portions). */
export function readPizzaPage(runs: Run[], page: number): { pie: string; serving: string; rows: GuideRow[] } {
  const { labels, lines } = pageOf(runs, page, HEADER);
  const headY = labels[0].y;
  const above = lines.filter((l) => l[0].y > headY);
  const servingLine = above.filter((l) => /^of \d+\/\d+ of Pizza$/.test(textOf(l)));
  if (servingLine.length !== 1) throw new Error(`dominos-us: page ${page} prints ${servingLine.length} "of n/d of Pizza" lines, not 1`);
  const serving = textOf(servingLine[0]).replace(/^of /, '').replace(/ of Pizza$/, '');
  const title = textOf(above.filter((l) => l !== servingLine[0]).flat()).replace(/\*$/, '');
  const m = TITLE.exec(title);
  if (!m) throw new Error(`dominos-us: page ${page} title "${title}" is not <inches>" <size> <crust> Pizza`);
  const pie = title.replace(/ Pizza$/, '').toLowerCase();
  const rows: GuideRow[] = [];
  let seen = 0;
  let section = '';
  for (const line of lines.filter((l) => l[0].y < headY)) {
    const text = textOf(line);
    if (isHeading(line)) {
      const name = SECTION_ALIAS[text] ?? text;
      if (PIZZA_SECTIONS[seen] !== name) throw new Error(`dominos-us: page ${page} heading "${text}" out of order`);
      seen += 1;
      section = name;
      continue;
    }
    const nameRuns = line.filter((r) => r.x < CELL_MIN_X);
    if (nameRuns.length === 0) throw new Error(`dominos-us: page ${page} has a line with no name: "${text}"`);
    if (!section) throw new Error(`dominos-us: page ${page} row "${text}" comes before any heading`);
    if (line.some((r) => r.x >= CELL_MIN_X && !NUM.test(r.text))) throw new Error(`dominos-us: page ${page} row "${text}" has words among its numbers`);
    let name = textOf(nameRuns);
    const where = `row "${name}" (page ${page})`;
    const note = / \(Serving Size is (\d+\/\d+) of Pizza\)$/.exec(name);
    if (note) {
      if (section !== 'CRUST') throw new Error(`dominos-us: ${where} carries a serving note outside CRUST`);
      if (note[1] !== serving) throw new Error(`dominos-us: ${where} says ${note[1]} of a pizza, the page says ${serving}`);
      name = name.slice(0, note.index);
    }
    rows.push({ page, section, name: name.replace(/\*$/, ''), serving, cells: cellsOf(line, labels, where) });
  }
  if (seen !== PIZZA_SECTIONS.length) throw new Error(`dominos-us: page ${page} has ${seen} headings, not ${PIZZA_SECTIONS.length}`);
  return { pie, serving, rows };
}

/** D5: the specialty pizzas, one row per pizza and size. */
export function readSpecialty(runs: Run[]): GuideRow[] {
  const page = SPECIALTY_PAGE;
  const { labels, lines } = pageOf(runs, page, [SERVING, ...HEADER]);
  const body = lines.filter((l) => l[0].y < labels[0].y);
  const headings = body.filter(isHeading).map(textOf);
  if (headings.join('|') !== SPECIALTY_HEADING) throw new Error(`dominos-us: page ${page} headings are "${headings.join('|')}", not the specialty heading`);
  const names = body.filter((l) => l.every((r) => r.x < CELL_MIN_X));
  const sized = body.filter((l) => !isHeading(l) && !names.includes(l));
  const groups = new Map<Run[], GuideRow[]>(names.map((n) => [n, []]));
  for (const line of sized) {
    const serving = textOf(line.filter((r) => r.x >= CELL_MIN_X && !NUM.test(r.text)));
    if (line.some((r) => r.x < CELL_MIN_X)) throw new Error(`dominos-us: page ${page} line "${textOf(line)}" mixes a name and a size row`);
    if (names.length === 0) throw new Error(`dominos-us: page ${page} has size rows and no pizza names`);
    const near = names.reduce((best, n) => (Math.abs(n[0].y - line[0].y) < Math.abs(best[0].y - line[0].y) ? n : best));
    const where = `size row "${serving}" of "${textOf(near)}" (page ${page})`;
    groups.get(near)?.push({ page, section: SPECIALTY_HEADING, name: textOf(near), serving, cells: cellsOf(line, labels, where) });
  }
  const rows: GuideRow[] = [];
  for (const [n, g] of groups) {
    const sizes = g.map((r) => /^(S|M|L|XL) \((\d+\/\d+) pizza\)$/.exec(r.serving)?.[1] ?? r.serving);
    if (sizes.join('|') !== 'S|M|L|XL') throw new Error(`dominos-us: page ${page} pizza "${textOf(n)}" has the sizes ${sizes.join(', ') || 'none'}, not S, M, L, XL`);
    rows.push(...g);
  }
  return rows;
}

/** D6: the sides table of page 17; D2: page 18's copy must hold only rows of it. */
export function readSides(runs: Run[]): GuideRow[] {
  const page = SIDES_PAGE;
  const { labels, lines } = pageOf(runs, page, [SERVING, ...HEADER]);
  const rows: GuideRow[] = [];
  let seen = 0;
  let section = '';
  for (const line of lines.filter((l) => l[0].y < labels[0].y)) {
    const text = textOf(line);
    if (isHeading(line)) {
      if (SIDES_SECTIONS[seen] !== text) throw new Error(`dominos-us: page ${page} heading "${text}" out of order`);
      seen += 1;
      section = text;
      continue;
    }
    const nameRuns = line.filter((r) => r.x < CELL_MIN_X);
    if (nameRuns.length === 0) throw new Error(`dominos-us: page ${page} has a line with no name: "${text}"`);
    if (!section) throw new Error(`dominos-us: page ${page} row "${text}" comes before any heading`);
    const name = textOf(nameRuns);
    const serving = textOf(line.filter((r) => r.x >= CELL_MIN_X && !NUM.test(r.text)));
    const where = `row "${name}" (page ${page})`;
    if (!serving) throw new Error(`dominos-us: ${where} prints no serving size`);
    rows.push({ page, section, name, serving, cells: cellsOf(line, labels, where) });
  }
  if (seen !== SIDES_SECTIONS.length) throw new Error(`dominos-us: page ${page} has ${seen} headings, not ${SIDES_SECTIONS.length}`);
  const known = new Set(rows.map((r) => r.cells.join(' ')));
  const copy = runs.filter((r) => r.page === SIDES_COPY_PAGE && r.r === 0 && r.x >= CELL_MIN_X && NUM.test(r.text) && !isFurniture(r));
  const byY = new Map<number, Run[]>();
  for (const r of copy) byY.set(r.y, [...(byY.get(r.y) ?? []), r]);
  if (byY.size === 0) throw new Error(`dominos-us: page ${SIDES_COPY_PAGE} holds no copy of the sides table`);
  for (const [y, rs] of byY) {
    const values = rs.sort((a, b) => a.x - b.x).map((r) => Number(r.text)).join(' ');
    if (!known.has(values)) throw new Error(`dominos-us: page ${SIDES_COPY_PAGE} has a row at y ${y} that page ${SIDES_COPY_PAGE - 1} does not print`);
  }
  return rows;
}

/** D1, D2, D9: the whole guide. */
export function readGuide(tsv: string): { pizza: { pie: string; serving: string; rows: GuideRow[] }[]; specialty: GuideRow[]; sides: GuideRow[]; dates: string[] } {
  const runs = readRuns(tsv);
  const pages = [...new Set(runs.map((r) => r.page))];
  if (pages.length !== PAGES) throw new Error(`dominos-us: ${pages.length} pages, not ${PAGES}`);
  for (const [page, title] of LEFT_OUT) {
    if (!runs.some((r) => r.page === page && r.text === title)) throw new Error(`dominos-us: page ${page} does not print "${title}"`);
  }
  const read = [...PIZZA_PAGES, SPECIALTY_PAGE, SIDES_PAGE];
  const dates = read.map((page) => {
    const d = [...new Set(runs.filter((r) => r.page === page && DATE.test(r.text)).map((r) => r.text))];
    if (d.length !== 1) throw new Error(`dominos-us: page ${page} prints ${d.length} dates, not 1`);
    return d[0];
  });
  return { pizza: PIZZA_PAGES.map((p) => readPizzaPage(runs, p)), specialty: readSpecialty(runs), sides: readSides(runs), dates };
}

export function panelOfRow(r: GuideRow): Panel {
  const [, kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, addedSugarG, proteinG] = r.cells;
  return panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, addedSugarG, proteinG });
}

/** D4: the component portion a build-your-own row lands on. */
export function placeOf(r: GuideRow, pie: string): { key: string; name: string; label: string } {
  const cheese = CHEESE_SECTIONS.has(r.section) ? `, ${r.section.toLowerCase()}` : '';
  return { key: `dominos-${slugify(r.name)}`, name: r.name, label: `${pie}, ${r.serving} of pizza${cheese}` };
}

/** D11: a sides row's name, saying the part of an order its printed serving is ("1 piece", "4 pieces", "1/2 Sandwich"). */
export function sideName(name: string, serving: string): string {
  const s = serving.toLowerCase();
  if (s === '1 piece') return `${name} Piece`;
  if (/^([2-9]|\d{2,}) pieces$/.test(s) || /^1\/\d+ /.test(s)) return `${name} (${s})`;
  return name;
}

/** D5, D6, D11: the item a specialty or sides row is. */
export function itemOf(r: GuideRow): ChainItem {
  const base = { aliases: [], servingG: r.cells[0], panel: panelOfRow(r), sourceId: 'nutrition', parts: [] };
  if (r.section === SPECIALTY_HEADING) {
    const m = /^(S|M|L|XL) \((\d+\/\d+) pizza\)$/.exec(r.serving);
    if (!m) throw new Error(`dominos-us: specialty "${r.name}" serving "${r.serving}"`);
    const size = SIZES[m[1]];
    return { key: `dominos-${slugify(r.name)}-${size}`, name: r.name, variant: `crust=hand tossed;serving=${m[2]} pizza;size=${size}`, ...base };
  }
  return { key: `dominos-${slugify(r.name)}`, name: sideName(r.name, r.serving), variant: `serving=${r.serving.toLowerCase()}`, ...base };
}

export const DOMINOS_PDF_URL = 'https://www.dominos.com/cms/assets/09a1b599-9d93-4f31-a74f-5dcbc86782eb';
const SEEN = `${DOMINOS_PDF_URL}, typed by hand from the prep seat's own read of the PDF (Python standard library, not pdf-text.ts) on 2026-12-05`;
const PARSE = 'a PARSE check, not a second source';
const LG = '14" large hand tossed and crunchy thin, 1/8 of pizza';

/** D10: [id, itemKey, parts, where, observed], every field named. */
const SPOT: [string, string | null, [string, string, number][], string, Partial<Panel>][] = [
  ['extravaganzza-large', 'dominos-extravaganzza-large', [], `${SEEN}, page 15, ExtravaganZZa "L (1/8 pizza)": ${PARSE}`,
    { kcal: 380, fatG: 19, satFatG: 8, transFatG: 0, cholesterolMg: 45, sodiumMg: 900, carbsG: 36, fiberG: 2, sugarG: 3, addedSugarG: 1, proteinG: 16 }],
  ['italian-sandwich', 'dominos-italian', [], `${SEEN}, page 17, OVEN-BAKED SANDWICHES "Italian", 1/2 Sandwich: ${PARSE}`,
    { kcal: 420, fatG: 20, satFatG: 9, transFatG: 0.5, cholesterolMg: 60, sodiumMg: 1530, carbsG: 37, fiberG: 0, sugarG: 1, addedSugarG: 0, proteinG: 21 }],
  ['plain-wings', 'dominos-plain-wings-no-sauce', [], `${SEEN}, page 17, CHICKEN "Plain Wings (No sauce)", 4 pieces: ${PARSE}`,
    { kcal: 250, fatG: 20, satFatG: 5, transFatG: 0, cholesterolMg: 110, sodiumMg: 720, carbsG: 8, fiberG: 0, sugarG: 0, addedSugarG: 0, proteinG: 14 }],
  ['kens-lite-balsamic', 'dominos-ken-s-lite-balsamic-with-olive-oil', [], `${SEEN}, page 17, the last SALAD DRESSINGS row (below the page footer) "Ken's Lite Balsamic with Olive Oil": ${PARSE}`,
    { kcal: 100, fatG: 8, satFatG: 1, transFatG: 0, cholesterolMg: 0, sodiumMg: 370, carbsG: 4, fiberG: 0, sugarG: 3, addedSugarG: 3, proteinG: 0 }],
  ['pan-pepperoni', null, [['dominos-pepperoni', '12" medium pan, 1/8 of pizza', 1]], `${SEEN}, page 9 (12" Medium Pan Pizza), the 1 TOPPING row "Pepperoni": ${PARSE}`,
    { kcal: 30, fatG: 2.5, satFatG: 1, transFatG: 0, cholesterolMg: 5, sodiumMg: 125, carbsG: 0, fiberG: 0, sugarG: 0, addedSugarG: 0, proteinG: 1 }],
  ['small-green-chile', null, [['dominos-green-chile-peppers', '10" small hand tossed, 1/3 of pizza', 1]], `${SEEN}, page 3 (10" Small Hand Tossed Pizza), "Green Chile Peppers*", whose name sits 0.8 pt above its numbers: ${PARSE}`,
    { kcal: 5, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 0, carbsG: 1, fiberG: 0, sugarG: 0, addedSugarG: 0, proteinG: 0 }],
  ['large-pepperoni-slice-sum', null, [['dominos-hand-tossed', LG, 1], ['dominos-pizza-sauce', LG, 1],
    ['dominos-regular-cheese', `${LG}, cheese pizza along with other toppings`, 1], ['dominos-pepperoni', LG, 1]],
  `${SEEN}, page 11 (14" Large Hand Tossed and Crunchy Thin Pizza): the rows "Hand Tossed", "Pizza Sauce", "Regular Cheese" (CHEESE PIZZA ALONG WITH OTHER TOPPINGS) and "Pepperoni" summed by hand (a slice Domino's does not print): ${PARSE}`,
    { kcal: 280, fatG: 10.5, satFatG: 4.5, transFatG: 0, cholesterolMg: 30, sodiumMg: 640, carbsG: 33, fiberG: 1, sugarG: 3, addedSugarG: 1, proteinG: 11 }],
];

const adapter: ChainAdapter = {
  chain: 'dominos-us',
  chainName: "Domino's",
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: DOMINOS_PDF_URL, landingUrl: 'https://www.dominos.com/en/pages/content/nutritional/nutrition', file: 'dominos-us.tsv' }],
  sourceDate(_id, body) {
    const dates = [...new Set(readGuide(body).dates)];
    if (dates.length !== 1) throw new Error(`dominos-us: the pages print the dates ${dates.join(', ')}, not one date`);
    const m = DATE.exec(dates[0]);
    if (!m) throw new Error(`dominos-us: date "${dates[0]}"`);
    return `${m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}-01`;
  },
  parse(bodies) {
    const guide = readGuide(bodies.nutrition ?? '');
    const components = new Map<string, ChainComponent>();
    for (const { pie, rows } of guide.pizza) {
      for (const r of rows) {
        const { key, name, label } = placeOf(r, pie);
        const c = components.get(key) ?? { key, name, removalKeys: [], portions: [] };
        if (c.name !== name) throw new Error(`dominos-us: component ${key} is named "${c.name}" and "${name}"`);
        if (c.portions.some((p) => p.label === label)) throw new Error(`dominos-us: component ${key} portion "${label}" comes from two rows`);
        c.portions.push({ label, grams: r.cells[0], panel: panelOfRow(r), sourceId: 'nutrition' });
        components.set(key, c);
      }
    }
    const items = new Map<string, ChainItem>();
    for (const r of [...guide.specialty, ...guide.sides]) {
      const it = itemOf(r);
      if (items.has(it.key)) throw new Error(`dominos-us: item ${it.key} comes from two rows`);
      items.set(it.key, it);
    }
    return { items: [...items.values()], components: [...components.values()] };
  },
  spotChecks: SPOT.map(([id, itemKey, parts, where, values]) => ({
    id, itemKey, removeComponentKeys: [],
    addParts: parts.map(([componentKey, portionLabel, quantity]) => ({ componentKey, portionLabel, quantity })),
    observed: panelOf(values), observedAt: '2026-12-05', where,
  })),
};

export default adapter;
