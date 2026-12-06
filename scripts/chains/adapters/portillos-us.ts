/**
 * Portillo's (US), ITEMS with the published panel: the chain's own 13-page "Nutrition and Allergen Information" PDF at
 * PORTILLOS_PDF_URL, linked from https://www.portillos.com/nutrition/ (s481 seat-chains9, 2026-12-06). The PDF is read by
 * `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's only source body; its raw directory keeps the PDF,
 * the TSV and a fetch.json whose sha256 is the TSV's (the PDF's own sha256 is on the TSV's first line). Never run
 * fetch-sources.ts for this chain: it would save the PDF's bytes under the TSV's name (and the header check throws).
 * Modelled on popeyes-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-9, 2026-12-06):
 *  P1 The TSV's first two lines are the pdf-text v1 header. Pages 1-2 print no text (the cover images): a run on a page
 *     outside PAGES throws, and every page of PAGES must carry runs.
 *  P2 Blocks. A page holds one or more tables; each opens with a ROTATED header line (the rotated runs sharing one y), whose
 *     texts in x order are exactly HEADER (31 runs: 15 nutrient labels, some printed on two lines, then 16 allergen labels),
 *     else throw. A number run belongs to the block whose header is the nearest one above it; its column is the nutrient
 *     label (NUTRIENTS, the first run of each label) whose x is nearest the run's centre, and each of the 15 columns must be
 *     filled exactly once per row, else throw.
 *  P3 Lines. Unrotated runs on one page within ROW_DY of the line's first run are one line (a name prints 0.7 pt above its
 *     numbers). A line is: a ROW (runs left of NAME_MAX_X = the name, 15 plain numbers between NAME_MAX_X and
 *     ALLERGEN_MIN_X, and only "•" allergen marks right of it); a block TITLE ("MENU ITEMS", "NUTRITION", "ALLERGENS"); a
 *     HEADING (one run in SECTIONS); FURNITURE only (the dessert serving note, the "*Contains pea protein" footnote, the
 *     2,000-calorie statement, which can share a line); or one of NAME_ONLY (a printed name with no numbers, left out). Anything else throws.
 *  P4 Numbers are plain numbers >= 0. Stored: kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG,
 *     sugarG, proteinG. The guide labels SATURATED FAT and TRANS FAT "(MG)", but the numbers are grams (Beef N Cheddar
 *     Croissant: 41 total fat, 19 saturated), so they are stored as grams and a row whose saturated or trans fat exceeds
 *     its total fat throws. Fat calories, vitamin A, vitamin C, calcium and iron are read and checked as numbers but the
 *     schema has no field for them; addedSugarG is null (not printed); servingG is null (no weight is printed).
 *  P5 Names as printed, sizes included ("French Fries (Large)": the reader reads the size word from the name). A trailing
 *     "*" is the footnote "*Contains pea protein", an ingredient note, not availability: it leaves the name. Key
 *     "portillos-" + slugify(name) + the suffixes of P6.
 *  P6 Menus. KIDS MEALS rows are kids portions: variant menu=kids, key + "-kids" (Popeyes R6). NUDIES rows are the
 *     bunless proteins: variant style=nudie and " Nudie" joins the name (so the key ends "-nudie"), so a typed "hot dog"
 *     is never the bare sausage. LIMITED TIME OFFERINGS rows carry availability 'limited'.
 *  P7 One key from two rows: equal panels fold into the first (the guide reprints "Slice of American Cheese" under
 *     BURGERS and ADD-ONS & CONDIMENTS); different panels throw.
 *  P8 SOURCE_ERRORS: rows whose printed panel fails the build's 4/4/9 gate are left out by name, never fixed (each name
 *     must be read, else throw); the build's atwater gate catches any new one.
 *  P9 sourceDate null: no page prints a date (the file name's "9.29.26" is not printed on the guide), so the freshness
 *     gate falls back to the read date (Moe's M8 precedent); no generatedAt.
 *  P10 Spot checks, FULL label, typed by hand from the prep seat's OWN read of the PDF (a standard-library Python read of
 *     its content streams, never pdf-text.ts or this parser). They prove the PARSE, not the chain's numbers.
 * D3 (attribution): nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'TOTAL CALORIES', '(KCAL)', 'FAT CALORIES', '(KCAL)', 'TOTAL FAT (G)', 'SATURATED FAT', '(MG)', 'TRANS FAT (MG)',
  'CHOLESTEROL', '(MG)', 'SODIUM (MG)', 'TOTAL CARBS (G)', 'FIBER (G)', 'SUGARS (G)', 'PROTEIN (G)', 'VIT A (IU)',
  'VIT C (MG)', 'CALCIUM (MG)', 'IRON (MG)', 'EGG', 'FISH', 'MILK', 'MSG', 'OTHER GLUTEN', 'PEANUTS', 'SHELLFISH', 'SOY',
  'SULFITES', 'TREE NUTS', 'WHEAT', 'SESAME SEEDS',
];
/** P2: the HEADER index of each of the 15 number columns, in print order. */
export const NUTRIENTS = [0, 2, 4, 5, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18];
export const PAGES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
export const SECTIONS = new Set([
  'BEEF & SAUSAGE SANDWICHES', "PORTILLO'S BOWLS", 'HOT DOGS', 'BURGERS', 'CHICKEN & FISH', 'SALADS',
  'SALAD DRESSINGS & SAUCE', 'SIDE ORDERS', 'ADD-ONS & CONDIMENTS', "BARNELLI'S ENTREES & RIBS", 'NUDIES', 'BREADS',
  'HOMEMADE DESSERTS', 'BREAKFAST', 'BREAKFAST DRINKS', 'KIDS MEALS', 'DRINKS', 'DRINKS continued', 'LIMITED TIME OFFERINGS',
]);
const KIDS = 'KIDS MEALS';
const NUDIES = 'NUDIES';
const LIMITED = 'LIMITED TIME OFFERINGS';
const TITLE = 'MENU ITEMS|NUTRITION|ALLERGENS';
export const FURNITURE = new Set([
  '(1 Serving)', '*Contains pea protein', '2,000 calories a day is used for general nutrition advice, but calorie needs vary.',
]);
/** P3: printed names with no numbers on their line, left out. */
export const NAME_ONLY = new Set(['Regular Spaghetti']);
/** P8: printed panels that fail 4/4/9 (kcal vs 4P + 4C + 9F), left out. */
export const SOURCE_ERRORS = new Set([
  'Sugar Free Vanilla Iced Coffee, Large', 'Sugar Free Vanilla Hot Coffee, Large', 'Fanta Orange Soda (Regular)',
  'Fanta Orange Soda (Large)',
]);
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const NAME_MAX_X = 235;
const ALLERGEN_MIN_X = 600;
const ROW_DY = 1.0;
const NUM = /^\d*\.?\d+$/;

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; section: string; name: string; cells: number[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('portillos-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`portillos-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

/** P1-P3: every printed row under its heading, plus the names printed with no numbers. */
export function readGuide(tsv: string): { rows: GuideRow[]; nameOnly: string[] } {
  const runs = readRuns(tsv);
  for (const r of runs) if (!PAGES.includes(r.page)) throw new Error(`portillos-us: a run on page ${r.page}, outside the guide's pages`);
  const rows: GuideRow[] = [];
  const nameOnly: string[] = [];
  let section = '';
  for (const page of PAGES) {
    const onPage = runs.filter((r) => r.page === page);
    if (onPage.length === 0) throw new Error(`portillos-us: page ${page} has no text`);
    const headerYs = [...new Set(onPage.filter((r) => r.r === 1).map((r) => r.y))].sort((a, b) => b - a);
    const blocks = headerYs.map((y) => {
      const labels = onPage.filter((r) => r.r === 1 && r.y === y).sort((a, b) => a.x - b.x);
      if (labels.map((r) => r.text).join('|') !== HEADER.join('|')) throw new Error(`portillos-us: page ${page} header at y ${y} is not HEADER`);
      return { y, cols: NUTRIENTS.map((i) => labels[i].x) };
    });
    const flat = onPage.filter((r) => r.r === 0).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Run[][] = [];
    for (const r of flat) {
      const cur = lines[lines.length - 1];
      if (cur && cur[0].y - r.y <= ROW_DY) cur.push(r);
      else lines.push([r]);
    }
    for (const line of lines) {
      const cells = [...line].sort((a, b) => a.x - b.x);
      const texts = cells.map((c) => c.text);
      const names = cells.filter((c) => c.x < NAME_MAX_X);
      const nums = cells.filter((c) => c.x >= NAME_MAX_X && c.x < ALLERGEN_MIN_X);
      const marks = cells.filter((c) => c.x >= ALLERGEN_MIN_X);
      if (texts.join('|') === TITLE) continue;
      if (texts.every((t) => FURNITURE.has(t))) continue;
      if (cells.length === 1 && SECTIONS.has(texts[0])) { section = texts[0]; continue; }
      if (cells.length === 1 && NAME_ONLY.has(texts[0])) { nameOnly.push(texts[0]); continue; }
      const name = names.map((c) => c.text).join(' ');
      if (names.length === 0 || nums.length === 0) throw new Error(`portillos-us: unknown line "${texts.join(' ')}" on page ${page}`);
      if (!section) throw new Error(`portillos-us: row "${name}" before any heading`);
      if (marks.some((m) => m.text !== '•')) throw new Error(`portillos-us: row "${name}" has an allergen cell that is not "•"`);
      const block = blocks.find((b) => b.y > nums[0].y);
      if (!block) throw new Error(`portillos-us: row "${name}" (page ${page}) sits above every header`);
      const filled: (number | null)[] = NUTRIENTS.map(() => null);
      for (const c of nums) {
        if (!NUM.test(c.text)) throw new Error(`portillos-us: row "${name}" cell "${c.text}" is not a plain number`);
        const centre = c.x + c.w / 2;
        const col = block.cols.reduce((best, x, j) => (Math.abs(x - centre) < Math.abs(block.cols[best] - centre) ? j : best), 0);
        if (filled[col] !== null) throw new Error(`portillos-us: row "${name}" (page ${page}) has two numbers under "${HEADER[NUTRIENTS[col]]}"`);
        filled[col] = Number(c.text);
      }
      const missing = filled.findIndex((v) => v === null);
      if (missing >= 0) throw new Error(`portillos-us: row "${name}" (page ${page}) has no number under "${HEADER[NUTRIENTS[missing]]}"`);
      rows.push({ page, section, name, cells: filled as number[] });
    }
  }
  return { rows, nameOnly };
}

export function panelOfRow(r: GuideRow): Panel {
  const [kcal, , fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG] = r.cells;
  if (satFatG > fatG || transFatG > fatG) throw new Error(`portillos-us: row "${r.name}" prints more saturated or trans fat than total fat`);
  return panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG });
}

export function itemOf(r: GuideRow): ChainItem {
  let name = r.name.replace(/\*$/, '').replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
  const variant: string[] = [];
  const suffix: string[] = [];
  if (r.section === NUDIES) { name = `${name} Nudie`; variant.push('style=nudie'); }
  if (r.section === KIDS) { variant.push('menu=kids'); suffix.push('kids'); }
  const key = ['portillos', slugify(name), ...suffix].join('-');
  const it: ChainItem = { key, name, aliases: [], variant: variant.length > 0 ? variant.join(';') : null, servingG: null, panel: panelOfRow(r), sourceId: 'nutrition', parts: [] };
  if (r.section === LIMITED) it.availability = 'limited';
  return it;
}

const samePanel = (a: Panel, b: Panel): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Typed by hand from the prep seat's own standard-library read of the PDF; see P10. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['italian-beef-regular-sandwich', 'Italian Beef (Regular Sandwich), BEEF & SAUSAGE SANDWICHES, page 3', { kcal: 693, fatG: 34, satFatG: 14, transFatG: 0, cholesterolMg: 81, sodiumMg: 1237, carbsG: 59, fiberG: 0, sugarG: 2, proteinG: 33 }],
  ['hot-dog-with-everything-regular', 'Hot Dog with Everything (Regular), HOT DOGS, page 3', { kcal: 352, fatG: 16, satFatG: 5, transFatG: 0, cholesterolMg: 30, sodiumMg: 1572, carbsG: 39, fiberG: 2, sugarG: 13, proteinG: 13 }],
  ['chopped-salad-with-dressing', 'Chopped Salad (with dressing), SALADS, page 5', { kcal: 846, fatG: 54, satFatG: 16, transFatG: 0, cholesterolMg: 135, sodiumMg: 1962, carbsG: 45, fiberG: 6, sugarG: 14, proteinG: 42 }],
  ['hot-dog-nudie', 'Hot Dog, NUDIES, page 8', { kcal: 150, fatG: 12, satFatG: 5, transFatG: 0, cholesterolMg: 30, sodiumMg: 480, carbsG: 2, fiberG: 0, sugarG: 1, proteinG: 7 }],
  ['kids-fries-kids', 'Kids Fries, KIDS MEALS, page 11', { kcal: 120, fatG: 7, satFatG: 2, transFatG: 0, cholesterolMg: 3, sodiumMg: 19, carbsG: 15, fiberG: 1, sugarG: 1, proteinG: 1 }],
  ['chocolate-cake-shake-large', 'Chocolate Cake Shake (Large), DRINKS, page 12', { kcal: 1494, fatG: 47, satFatG: 18, transFatG: 0, cholesterolMg: 161, sodiumMg: 1325, carbsG: 240, fiberG: 4, sugarG: 197, proteinG: 21 }],
  ['hot-and-saucy-beef-sandwich', 'Hot and Saucy Beef Sandwich, LIMITED TIME OFFERINGS, page 13', { kcal: 835, fatG: 48, satFatG: 17, transFatG: 0, cholesterolMg: 94, sodiumMg: 1563, carbsG: 62, fiberG: 0, sugarG: 4, proteinG: 33 }],
];

const PORTILLOS_PDF_URL = 'https://www.portillos.com/assets/1/6/Nutrition_and_Allergen_Information_9.29.26.pdf';

const adapter: ChainAdapter = {
  chain: 'portillos-us',
  chainName: "Portillo's",
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: PORTILLOS_PDF_URL, landingUrl: 'https://www.portillos.com/nutrition/', file: 'portillos-us.tsv' }],
  sourceDate() {
    return null;
  },
  parse(bodies) {
    const { rows } = readGuide(bodies.nutrition ?? '');
    const seenErrors = new Set<string>();
    const items = new Map<string, ChainItem>();
    for (const r of rows) {
      if (SOURCE_ERRORS.has(r.name)) { seenErrors.add(r.name); continue; }
      const it = itemOf(r);
      const prev = items.get(it.key);
      if (prev && !samePanel(prev.panel, it.panel)) throw new Error(`portillos-us: item ${it.key} comes from two rows with different panels`);
      if (!prev) items.set(it.key, it);
    }
    for (const n of SOURCE_ERRORS) if (!seenErrors.has(n)) throw new Error(`portillos-us: SOURCE_ERRORS row "${n}" is not in the guide`);
    return { items: [...items.values()], components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-guide`, itemKey: `portillos-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-06',
    where: `${PORTILLOS_PDF_URL}, the row ${row}, typed by hand from the prep seat's own standard-library read of the PDF on 2026-12-06: a PARSE check, not a second source`,
  })),
};

export default adapter;
