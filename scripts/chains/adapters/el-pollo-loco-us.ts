/**
 * El Pollo Loco (US), ITEMS with the full published panel: "El Pollo Loco Nutrition Guide", menu period M5 2026, ONE tall
 * PDF page at https://www.elpolloloco.com/content/pdfs/epl_web_nutrition_guide_mod_5_2026_hr-2.pdf, linked from
 * https://www.elpolloloco.com/nutrition/ (s481 seat-chains survey, 2026-12-05). The PDF is read by
 * `scripts/chains/pdf-text.ts` (the scripts-only pdfjs-dist devDependency) into a text-layout TSV, and that TSV is this
 * adapter's only source body: its raw directory keeps the PDF, the TSV and a fetch.json whose sha256 is the TSV's (the
 * PDF's own sha256 is on the TSV's first line). Never run fetch-sources.ts for this chain: it would save the PDF's bytes
 * under the TSV's name (and the header check throws). Modelled on popeyes-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-3, 2026-12-05):
 *  R1 The TSV's first two lines are the pdf-text v1 header. The page carries two header blocks; in each, the rotated
 *     runs (r = 1) at the block's y, left of the allergen columns, are exactly the 12 labels of HEADER (a stray ")" run
 *     is not a label), else throw. A row belongs to the block whose label line is the nearest one above it. Rows above
 *     the first label line, and the title band above each later label line, are furniture. Runs on one block with a y within 1.0 of a row's first run are one row.
 *  R2 A row with a run in NUMBER_MIN_X..NUMBER_MAX_X is an item row: each run there goes to the label whose x is nearest
 *     the run's CENTRE (x + w / 2), each of the 12 columns exactly once, plain numbers, else throw. Runs right of
 *     NUMBER_MAX_X are the allergen "X" cells and are ignored (anything else there throws). Calories from Fat is read
 *     and checked (not above Calories), not stored.
 *  R3 Name runs are x < NAME_MAX_X, in x order. A size run at x 200-240 is Regular|Large|Original (variant size=regular|
 *     large|original, the name + ", Regular" etc.) or Bottle (no variant, name unchanged); anything else there throws.
 *     A size printed in a name ("Red Enchilada Sauce, Small") stays, variant null.
 *  R4 A number row with NO name run continues the item group above (same name, same mark). A words-only row whose first
 *     run is INDENTED (x > SECTION_MAX_X) continues the group's NAME ("Minute Maid Aguas Frescas" + "Mango Lime"), applied
 *     to every row of the group. A row with a name starts a new group.
 *  R5 A words-only row starting at x < SECTION_MAX_X is a SECTION heading. A row of marks only (the registered / trade
 *     marks, "TM", asterisks) is skipped. From the LEGEND row on, the page is the footnote block and is skipped.
 *  R6 Marks at the END of a name (attached "Horchata***" or a separate run) are the guide's own legend, "*Dressing not
 *     included. See SIDES & SAUCES for options. **Texas and Louisiana Locations Only. ***Limited Locations." (a different
 *     legend throws): REGIONAL_MARKS "**" and "***" give availability 'regional'; "*" gives no field. The marks, the
 *     registered / trade marks and "TM" leave the name.
 *  R7 Rows under the KIDS MEALS section are kids portions: variant menu=kids (joined with a size by ";", sorted), key +
 *     "-kids". Duplicates across sections with identical panel and mark keep the first; any difference throws.
 *  R8 servingG is null on every row: the guide prints OUNCES, and a gram figure would be our conversion, not the chain's.
 *  R9 SOURCE_ERRORS are left out, never fixed (a panel whose kcal contradicts its own macros). ATWATER_EXEMPT names a row
 *     whose kcal is a fiber-adjusted Atwater figure.
 *  R10 Key "el-pollo-loco-" + slugify(the name without its size suffix) + "-<size>" + "-kids"; guide order; sourceId
 *      "nutrition"; no components, parts or aliases. A printed misspelling stays as printed ("Cinammon Churro (1)").
 *  R11 sourceDate is the footer sentence "This information is valid as of September 2026, unless stated otherwise.",
 *      read as the first of the month; the corner "M5 2026" is a menu period, not read; other text throws.
 *  R12 Spot checks, FULL label: six rows typed by hand from the prep seat's reading of the TSV rows, never through this
 *      parser. They prove the PARSE (column order, names, sizes, marks), not the chain's numbers.
 * Nothing imports the menu file.
 */
import type { ChainAvailability, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Serving Size (oz.', 'Total Calories (Cal.)', 'Calories from Fat', 'Total Fat (g)', 'Saturated Fat (g)', 'Trans Fat (g)',
  'Cholesterol (mg)', 'Sodium (mg)', 'Total Carbohydrates (g)', 'Dietary Fiber (g)', 'Sugars (g)', 'Protein (g)',
];
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const NAME_MAX_X = 200;
const NUMBER_MIN_X = 240;
const NUMBER_MAX_X = 570;
const SECTION_MAX_X = 60;
/** The block title sits this far above the label block's stray ")" run; rows in that band are furniture. */
const BAND_ABOVE_STRAY = 45;
const KIDS_SECTION = 'KIDS MEALS (Entrée Only)';
const REGIONAL_MARKS = ['**', '***'];
export const MARK_AVAILABILITY: ChainAvailability = 'regional';
const LEGEND = '*Dressing not included. See SIDES & SAUCES for options. **Texas and Louisiana Locations Only. ***Limited Locations.';
const SIZES: Record<string, string> = { Regular: 'regular', Large: 'large', Original: 'original' };
const SIZE_NAMES: Record<string, string> = { regular: 'Regular', large: 'Large', original: 'Original' };
const NUM = /^\d+(\.\d+)?$/;
const MARK_RUN = /^(®|™|TM|\*+)$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const VALID = /This information is valid as of (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4}), unless stated otherwise\./;
/** R9: rows whose panel contradicts itself, left out and never fixed. Keys, as built by R10. */
export const SOURCE_ERRORS = ['el-pollo-loco-dr-pepper-regular', 'el-pollo-loco-dr-pepper-large'];
/** R9: fiber-adjusted Atwater figure (4P + 4(C - fiber) + 9F = 116 against the guide's 120). */
export const ATWATER_EXEMPT: Record<string, string> = {
  'el-pollo-loco-bbq-black-beans': 'fiber: 4P + 4(C - fiber) + 9F = 116, the guide\'s 120 (34 g carbohydrate, 13 g fiber)',
};

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { section: string; name: string; size: string | null; mark: string; cells: number[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('el-pollo-loco-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`el-pollo-loco-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

type Group = { section: string; parts: string[]; rows: { size: string | null; cells: number[] }[] };

function finish(g: Group): GuideRow[] {
  const joined = g.parts.join(' ').replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
  const m = joined.match(/^(.*?)\s*(\*+)$/);
  const name = (m ? m[1] : joined).trim();
  const mark = m ? m[2] : '';
  return g.rows.map((r) => ({ section: g.section, name, size: r.size, mark, cells: r.cells }));
}

/** R1-R6, R11: the guide's item rows (one per size), plus the validity sentences it printed. */
export function readGuide(tsv: string): { rows: GuideRow[]; dates: string[] } {
  const runs = readRuns(tsv).filter((r) => r.page === 1);
  const labelRuns = runs.filter((r) => r.r === 1 && r.text !== ')' && r.x <= NUMBER_MAX_X);
  const ys = [...new Set(labelRuns.map((r) => r.y))].sort((a, b) => b - a);
  if (ys.length === 0) throw new Error('el-pollo-loco-us: no column labels');
  const blocks = ys.map((y) => {
    const labels = labelRuns.filter((r) => r.y === y).sort((a, b) => a.x - b.x);
    if (labels.map((l) => l.text).join('|') !== HEADER.join('|')) throw new Error(`el-pollo-loco-us: the labels at y ${y} are not HEADER`);
    const stray = runs.filter((r) => r.r === 1 && r.text === ')' && r.y > y && r.y < y + 100).map((r) => r.y);
    return { y, labels, top: (stray.length > 0 ? Math.max(...stray) : y) + BAND_ABOVE_STRAY };
  });
  const body = runs.filter((r) => r.r === 0 && r.y < blocks[0].y).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Run[][] = [];
  for (const r of body) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last[0].y - r.y) <= 1.0) last.push(r);
    else lines.push([r]);
  }
  const groups: Group[] = [];
  const dates: string[] = [];
  let section = '';
  let legend = false;
  for (const line of lines) {
    const cells = [...line].sort((a, b) => a.x - b.x);
    const text = cells.map((c) => c.text).join(' ');
    const date = text.match(VALID);
    if (date) dates.push(`${date[2]}-${String(MONTHS.indexOf(date[1]) + 1).padStart(2, '0')}-01`);
    if (text.startsWith('*Dressing not included')) {
      if (text !== LEGEND) throw new Error(`el-pollo-loco-us: the legend is "${text}"`);
      legend = true;
    }
    if (legend) continue;
    const y = cells[0].y;
    if (blocks.some((b) => y > b.y && y <= b.top)) continue;
    const block = blocks.filter((b) => b.y > y).pop();
    if (!block) continue;
    const nums = cells.filter((c) => c.x >= NUMBER_MIN_X && c.x <= NUMBER_MAX_X);
    const words = cells.filter((c) => c.x < NUMBER_MIN_X && !MARK_RUN.test(c.text));
    const names = cells.filter((c) => c.x < NAME_MAX_X);
    if (nums.length === 0) {
      if (cells.some((c) => c.x > NUMBER_MAX_X && c.text !== 'X') || cells.some((c) => c.x >= NAME_MAX_X && c.x < NUMBER_MIN_X && !MARK_RUN.test(c.text))) {
        throw new Error(`el-pollo-loco-us: unknown row "${text}"`);
      }
      if (words.length === 0) continue;
      if (words[0].x < SECTION_MAX_X) { section = words.map((c) => c.text).join(' '); continue; }
      const g = groups[groups.length - 1];
      if (!g) throw new Error(`el-pollo-loco-us: an indented row "${text}" before any item`);
      g.parts.push(...words.map((c) => c.text));
      continue;
    }
    if (!section) throw new Error(`el-pollo-loco-us: an item row "${text}" before any section`);
    if (cells.some((c) => c.x > NUMBER_MAX_X && c.text !== 'X')) throw new Error(`el-pollo-loco-us: row "${text}" has a run past the numbers`);
    const sizeRuns = cells.filter((c) => c.x >= NAME_MAX_X && c.x < NUMBER_MIN_X && !MARK_RUN.test(c.text));
    if (sizeRuns.length > 1) throw new Error(`el-pollo-loco-us: row "${text}" has two size runs`);
    let size: string | null = null;
    if (sizeRuns.length === 1) {
      const s = sizeRuns[0].text;
      if (SIZES[s]) size = SIZES[s];
      else if (s !== 'Bottle') throw new Error(`el-pollo-loco-us: row "${text}" size "${s}"`);
    }
    const cols = new Map<number, string>();
    for (const c of nums) {
      const centre = c.x + c.w / 2;
      const nearest = block.labels.reduce((best, l, j) => (Math.abs(l.x - centre) < Math.abs(block.labels[best].x - centre) ? j : best), 0);
      if (cols.has(nearest)) throw new Error(`el-pollo-loco-us: row "${text}" has two runs under "${HEADER[nearest]}"`);
      cols.set(nearest, c.text);
    }
    const values = HEADER.map((h, i) => {
      const v = cols.get(i);
      if (v === undefined || !NUM.test(v)) throw new Error(`el-pollo-loco-us: row "${text}" "${h}" is "${v}", not a plain number`);
      return Number(v);
    });
    if (values[2] > values[1]) throw new Error(`el-pollo-loco-us: row "${text}" calories from fat ${values[2]} above calories ${values[1]}`);
    const nameTexts = names.map((c) => c.text);
    if (nameTexts.some((t) => !MARK_RUN.test(t))) {
      groups.push({ section, parts: nameTexts, rows: [{ size, cells: values }] });
    } else {
      const g = groups[groups.length - 1];
      if (!g) throw new Error(`el-pollo-loco-us: a nameless row "${text}" before any item`);
      g.parts.push(...nameTexts);
      g.rows.push({ size, cells: values });
    }
  }
  if (!legend) throw new Error(`el-pollo-loco-us: the legend is missing`);
  return { rows: groups.flatMap(finish), dates };
}

function itemOf(r: GuideRow): ChainItem {
  const c = r.cells;
  const panel: Panel = panelOf({
    kcal: c[1], fatG: c[3], satFatG: c[4], transFatG: c[5], cholesterolMg: c[6], sodiumMg: c[7],
    carbsG: c[8], fiberG: c[9], sugarG: c[10], proteinG: c[11],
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
  const key = ['el-pollo-loco', slugify(r.name), ...suffix].join('-');
  const it: ChainItem = { key, name: display, aliases: [], variant: variant.length > 0 ? variant.join(';') : null, servingG: null, panel, sourceId: 'nutrition', parts: [] };
  if (REGIONAL_MARKS.includes(r.mark)) it.availability = MARK_AVAILABILITY;
  if (ATWATER_EXEMPT[key]) it.atwaterExempt = ATWATER_EXEMPT[key];
  return it;
}

/** Typed by hand from the prep seat's reading of the TSV rows, every field named; see R12. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['original-pollo-bowl', 'Original Pollo Bowl, PROTEIN-PACKED', { kcal: 580, proteinG: 41, carbsG: 83, fatG: 10, satFatG: 2.5, transFatG: 0, cholesterolMg: 105, sodiumMg: 2030, fiberG: 9, sugarG: 3 }],
  ['chicken-breast', 'Chicken Breast, FIRE-GRILLED CHICKEN', { kcal: 200, proteinG: 34, carbsG: 0, fatG: 8, satFatG: 2.5, transFatG: 0, cholesterolMg: 120, sodiumMg: 820, fiberG: 0, sugarG: 0 }],
  ['double-chicken-bowl', 'Double Chicken Bowl, PROTEIN-PACKED', { kcal: 930, proteinG: 74, carbsG: 87, fatG: 33, satFatG: 13, transFatG: 0.5, cholesterolMg: 250, sodiumMg: 2670, fiberG: 11, sugarG: 5 }],
  ['horchata-large', 'Horchata*** Large, DRINKS (without ice) (regional)', { kcal: 530, proteinG: 0, carbsG: 88, fatG: 19, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 90, fiberG: 0, sugarG: 68 }],
  ['pinto-beans', 'Pinto Beans, SIDES', { kcal: 140, proteinG: 9, carbsG: 25, fatG: 0.5, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 460, fiberG: 6, sugarG: 1 }],
  ['minute-maid-aguas-frescas-mango-lime-large', 'Minute Maid Aguas Frescas / Mango Lime, Large, DRINKS (without ice)', { kcal: 230, proteinG: 0, carbsG: 62, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 40, fiberG: 0, sugarG: 59 }],
];

const PDF_URL = 'https://www.elpolloloco.com/content/pdfs/epl_web_nutrition_guide_mod_5_2026_hr-2.pdf';

const adapter: ChainAdapter = {
  chain: 'el-pollo-loco-us',
  chainName: 'El Pollo Loco',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: PDF_URL, landingUrl: 'https://www.elpolloloco.com/nutrition/', file: 'el-pollo-loco-us.tsv' }],
  sourceDate(_id, body) {
    const dates = [...new Set(readGuide(body).dates)];
    if (dates.length !== 1) throw new Error(`el-pollo-loco-us: the validity dates are ${dates.join(', ') || 'missing'}, not one date`);
    return dates[0];
  },
  parse(bodies) {
    const items = new Map<string, ChainItem>();
    for (const r of readGuide(bodies.nutrition ?? '').rows) {
      const it = itemOf(r);
      if (SOURCE_ERRORS.includes(it.key)) continue;
      const seen = items.get(it.key);
      if (seen) {
        if (JSON.stringify([seen.panel, seen.availability]) !== JSON.stringify([it.panel, it.availability])) {
          throw new Error(`el-pollo-loco-us: item ${it.key} comes from two different rows`);
        }
        continue;
      }
      items.set(it.key, it);
    }
    return { items: [...items.values()], components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-guide`, itemKey: `el-pollo-loco-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-05',
    where: `${PDF_URL}, the row ${row}, typed by hand from the prep seat's reading of the PDF text on 2026-12-05: a PARSE check, not a second source`,
  })),
};

export default adapter;
