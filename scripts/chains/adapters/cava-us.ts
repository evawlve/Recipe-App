/**
 * CAVA (US), the curated bowls, pitas, sides and drinks as ITEMS and the builder (bases, mains, toppings, dips + spreads,
 * dressings) as COMPONENTS: the chain's own "NUTRITION AND ALLERGEN GUIDE" PDF at CAVA_PDF_URL (the restaurant guide,
 * file KT6_26_AN_ANGUIDE_RETAIL; never the October 2023 grocery CPG guide), linked from https://cava.com/nutrition (s481
 * seat-chains12, 2026-12-06). The PDF is read by `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's only
 * source body; its raw directory keeps the PDF, the TSV and a fetch.json whose sha256 is the TSV's (the PDF's own sha256
 * is on the TSV's first line). Never run fetch-sources.ts for this chain: it would save the PDF's bytes under the TSV's
 * name. Modelled on subway-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-12, 2026-12-06):
 *  C1 The TSV's first two lines are the pdf-text v1 header. The NUTRITION pages are the leading pages that print the
 *     three column-label lines HEADER_1, HEADER_2 (page 1 adds "Recipe" before it) and HEADER_3, exactly, in x order;
 *     the first page that does not must start with "Allergen Guide" (the allergen pages are never read). No rotated run.
 *  C2 Columns, 11, from that page's own labels: kcal ("Cal." of HEADER_2), kcal from fat ("from Fat" of HEADER_3),
 *     total fat, sat fat, trans fat ("Trans. fat"), cholesterol ("Chol. (mg)"), sodium, carbs, fiber, sugar, protein.
 *     A cell belongs to the column whose label centre is within COL_TOL of the cell's centre, else throw; each column
 *     is filled exactly once per row; a cell is a plain number (integer or one decimal), anything else throws.
 *  C3 Lines: runs on one page within ROW_DY of the line's first run are one line; runs left of CELL_MIN_X are the
 *     name. Below the labels a line is: a SECTION heading (SECTIONS; a page may repeat the section it continues), a
 *     mark alone ("®", the Crazy Feta mark) directly above a row (dropped: a mark is never part of a name), a ROW
 *     (name + 11 cells), or a WRAPPED row: a name line, the cells alone within WRAP_DY below it and the rest of the
 *     name within WRAP_DY below the cells, joined with a space ("Whisked! Salted Dark" + "Chocolate Oat Cookie").
 *     Above the labels page 1 prints only FURNITURE. Anything else throws.
 *  C4 Numbers. Stored: kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG;
 *     addedSugarG null (not printed); "Cal. from Fat" is read and dropped (the schema has no field). servingG and every
 *     portion's grams are null: the guide prints no weight. Sat or trans fat above total fat, or kcal from fat above
 *     kcal, throws.
 *  C5 Items. CURATED BOWLS as printed (each name ends "Bowl" or "Salad", else throw). CURATED PITAS: a name that does
 *     not end "Pita" gets " Pita" (the Subway dish-word rule: a typed "pita" names it). SIDES as printed. DRINKS: a
 *     trailing " - Kids (12 oz)" / " - Small (16 oz)" / " - Large (22 oz)" (the "oz" may print with no space) leaves the
 *     name and is the variant menu=kids / size=small / size=large (key suffix kids / small / large); a drink without it
 *     is printed once and has no variant. Key "cava-" + slugify(name) + suffix.
 *  C6 Availability: a name carrying "(CA)" or "(DMV)" is 'regional' (the guide's own region mark); the mark stays in
 *     the name and the key, so the California lemonade and the plain one never share a key.
 *  C7 Components: BASES, MAINS, TOPPINGS, DIPS + SPREADS and DRESSINGS rows, one component each, key "cava-" +
 *     slugify(name), removalKeys [the lowercase name without parentheses], ONE portion 'serving' (grams null). KIDS MEAL
 *     rows start "Kids "; the rest X names a component (X, else "Grilled X") of which the row is a second portion
 *     'kids'; a kids row naming no component ("Kids Pita Chips": Pita Chips is a side, not a builder row) is its own
 *     component with the one portion 'kids'. Two components with one key, or two portions with one label, throw.
 *  C8 One item key from two rows: equal panels fold into the first; different panels throw. LEFT_OUT: a row whose name
 *     has a catering / family / party / gallon / serves / feeds / build-your-own word is left out ONLY when it is named in
 *     LEFT_OUT (empty: the guide prints none), else it throws; a LEFT_OUT name the guide no longer prints throws.
 *     SOURCE_ERRORS: a row whose printed panel fails the build's 4/4/9 gate is left out by name, never fixed (the
 *     Portillo's P8 shape): "Pita Crisps" (TOPPINGS) prints 70 kcal and 70 kcal from fat beside 11 g fat (99 kcal of
 *     fat alone). A SOURCE_ERRORS name the guide no longer prints throws.
 *  C9 sourceDate: null. The nutrition pages print no date (the only date-like text is the job code
 *     "KT6_26_AN_ANGUIDE_RETAIL_T_MKTAN11724" on an allergen page, a code, not a printed date); freshness falls to fetchedAt.
 *  C10 Spot checks, FULL label, typed by hand from the prep seat's OWN read of the PDF (Apple PDFKit text, never
 *     pdf-text.ts or this parser). They prove the PARSE, not the chain's numbers.
 * D3 (attribution): nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainComponent, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER_1 = ['Cal.', 'Total', 'Sat.', 'Trans.', 'fat', 'Sodium', 'Carb.', 'Fiber', 'Sugar', 'Protein'];
export const HEADER_2 = ['Cal.', 'Chol.', '(mg)'];
export const HEADER_3 = ['from', 'Fat', 'Fat', '(g)', 'Fat', '(g)', '(g)', '(mg)', '(g)', '(g)', '(g)', '(g)'];
export const ITEM_SECTIONS = ['CURATED BOWLS', 'CURATED PITAS', 'SIDES', 'DRINKS*'];
export const COMPONENT_SECTIONS = ['BASES', 'MAINS', 'TOPPINGS', 'DIPS + SPREADS', 'DRESSINGS'];
export const KIDS = 'KIDS MEAL';
export const SECTIONS = new Set([...ITEM_SECTIONS, ...COMPONENT_SECTIONS, KIDS]);
export const FURNITURE = new Set([
  'NUTRITION AND ALLERGEN GUIDE',
  'Nutrition Guide',
  'While we take great care to identify allergens and avoid contamination, we encourage guests to review this guide routinely if you have any food allergies or',
  'intolerances or specific dietary restrictions. We cannot guarantee that our ingredients are 100% free of allergens or animal products, particularly given our reliance',
  'on supplier information, potential for allergen cross-contact with other foods, including salmon and shrimp, in shared preparation and cooking areas, and potential',
  'ingredient substitutions, which may occur due to variations in supplier practices. Self-service juice and fountain beverage information is calculated without ice.',
  'See page 4 for Allergen Guide.',
]);
const ALLERGEN_TITLE = 'Allergen Guide';
const MARKS = new Set(['®', '™']);
/** C8: rows left out by name (none in this guide); a stale entry throws. */
export const LEFT_OUT = new Set<string>([]);
/** C8: printed panels that fail 4/4/9, left out by name, never fixed; a stale entry throws. */
export const SOURCE_ERRORS = new Set<string>(['Pita Crisps']);
const LEFT_OUT_WORD = /\b(catering|family|party|gallon|serves|feeds|build your own|build-your-own)\b/i;
const REGIONAL = /\((CA|DMV)\)/;
const DRINK_SIZE = / - (Kids|Small|Large) \((\d+) ?oz\)$/;
const SIZE_VARIANT: Record<string, [string, string]> = { Kids: ['menu=kids', 'kids'], Small: ['size=small', 'small'], Large: ['size=large', 'large'] };
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const CELL_MIN_X = 150;
const COL_TOL = 3;
const ROW_DY = 1.0;
const WRAP_DY = 5;
const MARK_DY = 3;
const CELL = /^\d+(\.\d)?$/;

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; section: string; name: string; cells: number[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('cava-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`cava-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

const textOf = (line: Run[]): string => line.map((r) => r.text).join(' ');
const centre = (runs: Run[]): number => (Math.min(...runs.map((r) => r.x)) + Math.max(...runs.map((r) => r.x + r.w))) / 2;

function linesOf(runs: Run[]): Run[][] {
  const flat = [...runs].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Run[][] = [];
  for (const r of flat) {
    const cur = lines[lines.length - 1];
    if (cur && cur[0].y - r.y <= ROW_DY) cur.push(r);
    else lines.push([r]);
  }
  return lines.map((l) => [...l].sort((a, b) => a.x - b.x));
}

/** C1-C2: the three label lines of a nutrition page and its 11 column centres, or null when the page prints none. */
function columnsOf(lines: Run[][], page: number): { cols: number[]; below: number } | null {
  const i1 = lines.findIndex((l) => textOf(l) === HEADER_1.join(' '));
  if (i1 < 0) return null;
  const l2 = lines[i1 + 1];
  const l3 = lines[i1 + 2];
  const two = l2 && l2[0].text === 'Recipe' && page === 1 ? l2.slice(1) : l2;
  if (!two || two.map((r) => r.text).join(' ') !== HEADER_2.join(' ')) throw new Error(`cava-us: page ${page} label line 2 is not HEADER_2`);
  if (!l3 || textOf(l3) !== HEADER_3.join(' ')) throw new Error(`cava-us: page ${page} label line 3 is not HEADER_3`);
  const l1 = lines[i1];
  const cols = [
    centre([two[0]]), centre(l3.slice(0, 2)), centre([l1[1]]), centre([l1[2]]), centre(l1.slice(3, 5)), centre(two.slice(1, 3)),
    centre([l1[5]]), centre([l1[6]]), centre([l1[7]]), centre([l1[8]]), centre([l1[9]]),
  ];
  return { cols, below: i1 + 3 };
}

function cellsOf(cells: Run[], cols: number[], where: string): number[] {
  const filled: (number | undefined)[] = cols.map(() => undefined);
  for (const c of cells) {
    if (!CELL.test(c.text)) throw new Error(`cava-us: ${where}: cell "${c.text}" is not a number`);
    const mid = c.x + c.w / 2;
    const col = cols.findIndex((x) => Math.abs(x - mid) <= COL_TOL);
    if (col < 0) throw new Error(`cava-us: ${where}: cell "${c.text}" sits under no column`);
    if (filled[col] !== undefined) throw new Error(`cava-us: ${where}: two numbers in column ${col}`);
    filled[col] = Number(c.text);
  }
  const missing = filled.findIndex((v) => v === undefined);
  if (missing >= 0) throw new Error(`cava-us: ${where}: no number in column ${missing}`);
  return filled as number[];
}

/** C1-C3: every printed row under its section, in print order. */
export function readGuide(tsv: string): GuideRow[] {
  const runs = readRuns(tsv);
  if (runs.some((r) => r.r !== 0)) throw new Error('cava-us: a rotated run');
  const pages = [...new Set(runs.map((r) => r.page))].sort((a, b) => a - b);
  const rows: GuideRow[] = [];
  let section = '';
  let ended = false;
  for (const page of pages) {
    const lines = linesOf(runs.filter((r) => r.page === page));
    const head = columnsOf(lines, page);
    if (!head) {
      if (page === 1) throw new Error('cava-us: page 1 prints no column labels');
      if (textOf(lines[0]) !== ALLERGEN_TITLE) throw new Error(`cava-us: page ${page} is neither a nutrition page nor the allergen guide`);
      ended = true;
      break;
    }
    for (const l of lines.slice(0, head.below - 3)) {
      if (page !== 1 || !FURNITURE.has(textOf(l))) throw new Error(`cava-us: unknown line above the labels "${textOf(l)}" on page ${page}`);
    }
    const body = lines.slice(head.below);
    const nameOf = (l: Run[]) => l.filter((r) => r.x < CELL_MIN_X);
    const cellsIn = (l: Run[]) => l.filter((r) => r.x >= CELL_MIN_X);
    const push = (name: string, cells: Run[], y: number) => {
      const where = `row "${name}" (page ${page}, y ${y})`;
      if (!section) throw new Error(`cava-us: ${where} before any section`);
      rows.push({ page, section, name, cells: cellsOf(cells, head.cols, where) });
    };
    for (let i = 0; i < body.length; i++) {
      const l = body[i];
      const name = textOf(nameOf(l));
      const cells = cellsIn(l);
      const where = `"${textOf(l)}" on page ${page}`;
      if (cells.length === 0) {
        if (SECTIONS.has(name)) { section = name; continue; }
        if (MARKS.has(name)) {
          const next = body[i + 1];
          if (!next || l[0].y - next[0].y > MARK_DY || nameOf(next).length === 0 || cellsIn(next).length === 0) throw new Error(`cava-us: a mark alone ${where}`);
          continue;
        }
        const nums = body[i + 1];
        const rest = body[i + 2];
        if (nums && rest && nameOf(nums).length === 0 && cellsIn(rest).length === 0 && l[0].y - nums[0].y <= WRAP_DY && nums[0].y - rest[0].y <= WRAP_DY) {
          push(`${name} ${textOf(rest)}`, cellsIn(nums), nums[0].y);
          i += 2;
          continue;
        }
        throw new Error(`cava-us: unknown line ${where}`);
      }
      if (name === '') throw new Error(`cava-us: cells with no name ${where}`);
      push(name, cells, l[0].y);
    }
  }
  if (!ended) throw new Error('cava-us: the allergen guide never starts');
  return rows;
}

export function panelOfRow(r: GuideRow): Panel {
  const [kcal, fromFat, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG] = r.cells;
  if (satFatG > fatG || transFatG > fatG) throw new Error(`cava-us: row "${r.name}" prints more saturated or trans fat than total fat`);
  if (fromFat > kcal) throw new Error(`cava-us: row "${r.name}" prints more calories from fat than calories`);
  return panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, addedSugarG: null, proteinG });
}

/** The marks leave a printed name; spaces collapse. */
export function clean(name: string): string {
  return name.replace(/[®™*]/g, '').replace(/\s+/g, ' ').trim();
}

export function itemOf(r: GuideRow): ChainItem {
  let name = clean(r.name);
  let variant: string | null = null;
  let suffix = '';
  if (r.section === 'CURATED BOWLS' && !/ (Bowl|Salad)$/.test(name)) throw new Error(`cava-us: curated bowl "${name}" is not named a bowl or salad`);
  if (r.section === 'CURATED PITAS' && !/ Pita$/.test(name)) name = `${name} Pita`;
  if (r.section === 'DRINKS*') {
    const m = DRINK_SIZE.exec(name);
    if (m) { [variant, suffix] = SIZE_VARIANT[m[1]]; name = name.slice(0, m.index); }
  }
  const key = ['cava', slugify(name), ...(suffix ? [suffix] : [])].join('-');
  const it: ChainItem = { key, name, aliases: [], variant, servingG: null, panel: panelOfRow(r), sourceId: 'nutrition', parts: [] };
  if (REGIONAL.test(name)) it.availability = 'regional';
  return it;
}

const samePanel = (a: Panel, b: Panel): boolean => JSON.stringify(a) === JSON.stringify(b);
const removal = (name: string): string => name.replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();

/** C7: the builder rows, then each KIDS MEAL row as a 'kids' portion of the component it names. */
export function componentsOf(rows: GuideRow[]): ChainComponent[] {
  const byName = new Map<string, ChainComponent>();
  const add = (name: string, label: string, r: GuideRow) => {
    let c = byName.get(name);
    if (!c) {
      const key = `cava-${slugify(name)}`;
      if ([...byName.values()].some((o) => o.key === key)) throw new Error(`cava-us: component ${key} comes from two names`);
      c = { key, name, removalKeys: [removal(name)], portions: [] };
      byName.set(name, c);
    }
    if (c.portions.some((p) => p.label === label)) throw new Error(`cava-us: component ${c.key} has two "${label}" portions`);
    c.portions.push({ label, grams: null, panel: panelOfRow(r), sourceId: 'nutrition' });
  };
  for (const r of rows) if (COMPONENT_SECTIONS.includes(r.section)) add(clean(r.name), 'serving', r);
  for (const r of rows) {
    if (r.section !== KIDS) continue;
    const name = clean(r.name);
    if (!name.startsWith('Kids ')) throw new Error(`cava-us: kids row "${name}" does not start "Kids "`);
    const x = name.slice(5);
    const target = byName.has(x) ? x : byName.has(`Grilled ${x}`) ? `Grilled ${x}` : null;
    add(target ?? name, 'kids', r);
  }
  return [...byName.values()];
}

export function menuOf(rows: GuideRow[]): { items: ChainItem[]; components: ChainComponent[]; leftOut: string[] } {
  const seen = new Set<string>();
  const kept: GuideRow[] = [];
  for (const r of rows) {
    const n = clean(r.name);
    if (LEFT_OUT.has(n) || SOURCE_ERRORS.has(n)) { seen.add(n); continue; }
    if (LEFT_OUT_WORD.test(n)) throw new Error(`cava-us: row "${n}" names catering, a family or party size, a gallon or a build-your-own: decide it in LEFT_OUT`);
    kept.push(r);
  }
  for (const n of [...LEFT_OUT, ...SOURCE_ERRORS]) if (!seen.has(n)) throw new Error(`cava-us: LEFT_OUT or SOURCE_ERRORS row "${n}" is not in the guide`);
  const items = new Map<string, ChainItem>();
  for (const r of kept) {
    if (!ITEM_SECTIONS.includes(r.section)) continue;
    const it = itemOf(r);
    const prev = items.get(it.key);
    if (prev && !samePanel(prev.panel, it.panel)) throw new Error(`cava-us: item ${it.key} comes from two rows with different panels`);
    if (!prev) items.set(it.key, it);
  }
  return { items: [...items.values()], components: componentsOf(kept), leftOut: [...seen] };
}

/** Typed by hand from the prep seat's own PDFKit read of the PDF; see C10. */
const SPOT: [string, string | null, [string, string][], string, Partial<Panel>][] = [
  ['harissa-avocado-bowl', 'cava-harissa-avocado-bowl', [], 'Harissa Avocado Bowl, CURATED BOWLS, page 1',
    { kcal: 830, fatG: 49, satFatG: 12, transFatG: 0, cholesterolMg: 155, sodiumMg: 2010, carbsG: 62, fiberG: 12, sugarG: 12, proteinG: 41 }],
  ['greek-goddess-steak-salad', 'cava-greek-goddess-steak-salad', [], 'Greek Goddess Steak Salad, CURATED BOWLS, page 1',
    { kcal: 470, fatG: 29, satFatG: 9, transFatG: 0, cholesterolMg: 110, sodiumMg: 1250, carbsG: 22, fiberG: 4, sugarG: 4, proteinG: 34 }],
  ['spicy-chicken-avocado-pita', 'cava-spicy-chicken-avocado-pita', [], 'Spicy Chicken + Avocado, CURATED PITAS, page 1',
    { kcal: 930, fatG: 48, satFatG: 11, transFatG: 0, cholesterolMg: 155, sodiumMg: 2290, carbsG: 80, fiberG: 13, sugarG: 13, proteinG: 48 }],
  ['grilled-chicken', null, [['cava-grilled-chicken', 'serving']], 'Grilled Chicken, MAINS, page 1',
    { kcal: 250, fatG: 13, satFatG: 3, transFatG: 0, cholesterolMg: 150, sodiumMg: 670, carbsG: 3, fiberG: 1, sugarG: 0, proteinG: 28 }],
  ['kids-chicken', null, [['cava-grilled-chicken', 'kids']], 'Kids Chicken, KIDS MEAL, page 1',
    { kcal: 120, fatG: 7, satFatG: 1.5, transFatG: 0, cholesterolMg: 75, sodiumMg: 330, carbsG: 1, fiberG: 1, sugarG: 0, proteinG: 14 }],
  ['crazy-feta', null, [['cava-crazy-feta', 'serving']], 'Crazy Feta®, DIPS + SPREADS, page 2',
    { kcal: 70, fatG: 6, satFatG: 3, transFatG: 0, cholesterolMg: 15, sodiumMg: 230, carbsG: 1, fiberG: 0, sugarG: 0, proteinG: 4 }],
  ['whisked-salted-dark-chocolate-oat-cookie', 'cava-whisked-salted-dark-chocolate-oat-cookie', [], 'Whisked! Salted Dark Chocolate Oat Cookie (printed over two lines), SIDES, page 2',
    { kcal: 240, fatG: 13, satFatG: 7, transFatG: 0, cholesterolMg: 35, sodiumMg: 115, carbsG: 31, fiberG: 3, sugarG: 17, proteinG: 4 }],
  ['maine-root-diet-soda-fountain-small', 'cava-maine-root-diet-soda-fountain-small', [], 'Maine Root Diet Soda (Fountain) - Small (16 oz) (printed over two lines), DRINKS*, page 3',
    { kcal: 0, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 40, carbsG: 0, fiberG: 0, sugarG: 0, proteinG: 0 }],
];

const CAVA_PDF_URL = 'https://assets.ctfassets.net/kugm9fp9ib18/Ki4gri5pvT2rtPcjBQPjR/c78bed9be8448e2ab700f440f6faa83e/KT6_26_AN_ANGUIDE_RETAIL_T_MKTAN11724.pdf';

const adapter: ChainAdapter = {
  chain: 'cava-us',
  chainName: 'CAVA',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: CAVA_PDF_URL, landingUrl: 'https://cava.com/nutrition', file: 'cava-us.tsv' }],
  sourceDate() { return null; },
  parse(bodies) {
    const { items, components } = menuOf(readGuide(bodies.nutrition ?? ''));
    return { items, components };
  },
  spotChecks: SPOT.map(([id, itemKey, parts, row, values]) => ({
    id: `${id}-guide`, itemKey, removeComponentKeys: [],
    addParts: parts.map(([componentKey, portionLabel]) => ({ componentKey, portionLabel, quantity: 1 })),
    observed: panelOf(values), observedAt: '2026-12-06',
    where: `${CAVA_PDF_URL}, the row ${row}, typed by hand from the prep seat's own PDFKit read of the PDF on 2026-12-06: a PARSE check, not a second source`,
  })),
};

export default adapter;
