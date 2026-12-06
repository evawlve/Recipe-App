/**
 * Panera (US), ITEMS with the published panel: the chain's own 36-page "Panera Bread® Nutrition Guide" PDF at PANERA_PDF_URL
 * ("Effective: 11/4/2026 Edition: 1" on every page), linked from LANDING (s481 seat-chains11, 2026-12-06). The PDF is read by
 * `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's only source body; its raw directory keeps the PDF, the
 * TSV and a fetch.json whose sha256 is the TSV's (the PDF's own sha256 is on the TSV's first line). Never run
 * fetch-sources.ts for this chain: it would save the PDF's bytes under the TSV's name (and the header check throws); and
 * panerabread.com answers the harness User-Agent with an Akamai 403 (a plain curl got the 200). Modelled on portillos-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-11, 2026-12-06):
 *  N1 The TSV's first two lines are the pdf-text v1 header; every page 1..PAGES carries runs, and no run sits outside them.
 *  N2 Every page opens its one table with a ROTATED header line whose texts in x order are exactly HEADER (21 runs, one y),
 *     else throw. The 13 columns (serving size, then 12 numbers) are anchored at the first run of each label (COLUMNS).
 *  N3 Lines. Unrotated runs within ROW_DY of the line's first run are one line. FURNITURE runs (the copyright, the title,
 *     the "Effective" line, "Page N") are skipped. A line whose runs all start left of NAME_MAX_X is a HEADING (one run in
 *     SECTIONS) or a NAME line (names wrap over up to four lines); a line whose runs all start at or right of NAME_MAX_X is a
 *     NUMBER line: runs left of NUM_MIN_X are the serving-size text, each run right of it is a cell of the column whose
 *     anchor is nearest the run's centre, within COL_TOL; two cells in one column throw. A line with both kinds throws.
 *  N4 Pairing. The guide prints a row's numbers NAME_LIFT pt above the CENTRE of its name block. Lines are read top to
 *     bottom: a number line takes the next k (1-4) unclaimed name lines, none of them a heading, whose mean y + NAME_LIFT
 *     is within PAIR_TOL of its y (the smallest such k), else throw; a name line no number line takes throws.
 *  N5 Cells: kcal, fat kcal, fat, saturated fat, trans fat, cholesterol, sodium, carbs, fiber, sugars, protein, caffeine.
 *     Plain numbers >= 0; "<1" is null (less than one is not a number the chain stated: the Five Guys rule); a blank cell
 *     is null only where BLANK_CELLS names it (else throw); "N/A" only in the caffeine column. Fat kcal and caffeine are
 *     read and checked but the schema has no field for them; addedSugarG is null (not printed). A row whose saturated or
 *     trans fat exceeds its total fat throws.
 *  N6 servingG: the serving text's printed grams ("2 oz (about 2/3 inch slice / 57g)" -> 57), else null (most rows print a
 *     count or millilitres, never grams).
 *  N7 Names. The name lines joined by one space, "®"/"™" dropped, spaces collapsed. SIZE: a dash-separated segment (" - ",
 *     "- " or " -"; a hyphen inside a word never splits) that is one of SIZES, optionally followed by a parenthesis, leaves
 *     the name and becomes the variant size=<cup|bowl|half|whole> ("Broccoli Cheddar - Cup", "Asian Sesame
 *     Chicken- Half (no nuts)", "Dressing - Caesar - Half", "... Vinaigrette - Whole Portion"); the other segments are
 *     re-joined with " - " (a parenthesis stays on the name). Every other size (drink ounces, "12 Count", the "8 oz" tub,
 *     "Sandwich Portion") stays in the name as printed (the Del Taco / Portillo's rule). "Bread Bowl" is NOT a size: it is the
 *     soup plus a loaf (930 kcal against the bowl's 420), and four soups print it under a name no Bowl or Cup row shares
 *     ("Broccoli Cheddar Soup - Bread Bowl" beside "Broccoli Cheddar - Bowl"), where a lone size variant would answer the bare
 *     "panera broccoli cheddar soup" with the bread bowl (probed 2026-12-06). It stays on the name, so only a line that types
 *     "bread bowl" reaches it. Key "panera-" + slugify(name) + "-" + slugify(size) + the suffix of N9.
 *  N8 LEFT OUT, by rule (each must still fire, else throw): (a) the CATERING section, every row (salads "serves 5" /
 *     "serves 10", catering halves and wholes, the catering baguette, butter pat, aioli and icing portions: the Applebee's
 *     Catering / Chili's Party Platters #823 / Chick-fil-A Trays precedent); (b) GROUP rows anywhere else: a name segment
 *     "Group", "Serves N - Group" or "Serves N" (soups by the container, coffee, tea, juice and lemonade boxes: the
 *     Chick-fil-A gallon precedent, #824). No kept row prints a "Serves a-b" share (#822) and none is a guest-pick placeholder.
 *  N9 KIDS rows are kids portions: variant menu=kids, key + "-kids" (Portillo's P6).
 *  N10 One key from two rows: equal name, variant, grams and panel fold into the first (the guide prints Broccoli Cheddar's
 *     Bowl, Cup and Group twice under SOUPS & MAC); anything else throws.
 *  N11 No row is marked limited, regional or alcoholic (no availability, no atwaterExempt); every kept panel passes 4/4/9.
 *  N12 sourceDate: every page prints the same "Effective: M/D/YYYY" line -> YYYY-MM-DD, else throw; no generatedAt.
 *  N13 Spot checks, FULL label, typed by hand from the prep seat's OWN read of the PDF (Apple PDFKit, never pdf-text.ts or
 *     this parser). They prove the PARSE, not the chain's numbers.
 *  N14 PIECES (s481 PIECES): (a) a row whose serving text prints a SLICE ("2.2 oz (about 3/4 inch slice / 62g)") under
 *     a name that names neither a slice nor a portion is ONE SLICE of that loaf: the name gets " Slice" ("Classic White
 *     Loaf Slice"), so the chain lane's reader never bills a slice for "panera classic white loaf"; the guide prints no
 *     slices per loaf, so none is invented. The key stays the printed name's. (b) A row whose serving is in Tbsp under an
 *     "N oz" name segment is a spoonful of a retail tub that prints no servings per tub ("Plain Cream Cheese Spread - 8 oz",
 *     2 Tbsp): left out, the Chick-fil-A gallon precedent (#824); the 1.5 oz container rows stay.
 * D3 (attribution): nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Serving Size', 'Calories (kcal)', 'Calories from', 'Fat (kcal)', 'Fat (g)', 'Saturated Fat', '(g)', 'Trans Fatty Acid', '(g)',
  'Cholesterol', '(mg)', 'Sodium (mg)', 'Carbohydrates', '(g)', 'Total Dietary', 'Fiber (g)', 'Total Sugars (g)', 'Protein (g)',
  'Caffeine (mg)', 'Approx.', 'Beverages only',
];
/** N2: the HEADER index of each column's first label run: serving size, then the 12 cells of N5. */
export const COLUMNS = [0, 1, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 18];
export const FIELDS = ['kcal', 'fat kcal', 'fat', 'saturated fat', 'trans fat', 'cholesterol', 'sodium', 'carbs', 'fiber', 'sugars', 'protein', 'caffeine'];
export const PAGES = 36;
export const SECTIONS = new Set([
  'BAGELS & SPREADS', 'BREADS', 'BREAKFAST', 'DRESSINGS/SAUCES/SPREADS', 'DRINKS', 'KIDS', 'PASTRIES & SWEETS',
  'SALADS & STUFFERS', 'MARKET BOWLS', 'SANDWICHES', 'SIDES', 'SOUPS & MAC', 'CATERING', 'GRAB N GO',
]);
const CATERING = 'CATERING';
const KIDS = 'KIDS';
const FURNITURE = /^(© 2026 Panera Bread\. All Rights Reserved\.|Panera Bread® Nutrition Guide|Effective: \d{1,2}\/\d{1,2}\/\d{4} Edition: \d+|Page \d+)$/;
const EFFECTIVE = /^Effective: (\d{1,2})\/(\d{1,2})\/(\d{4}) Edition: \d+$/;
/** N7: a dash segment that is a size, and the variant value it becomes. */
export const SIZES: Record<string, string> = {
  cup: 'cup', bowl: 'bowl', half: 'half', whole: 'whole', 'half portion': 'half', 'whole portion': 'whole',
};
/** N8b: a name segment that marks a group (multi-person) row. */
export const GROUP_SEGMENT = /^(serves \d+\s*-?\s*)?group$|^serves \d+$/i;
/** N5: printed cells left blank, by name and field: null, never 0. */
export const BLANK_CELLS: Record<string, string> = {
  'Bottled Passionfruit Papaya Naturally Flavored Iced Green Tea': 'fiber',
  'Premium OJ 11.5 fl oz': 'fiber',
  'Kettle Cooked Potato Chips': 'fiber',
};
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const NAME_MAX_X = 200;
const NUM_MIN_X = 320;
const COL_TOL = 10;
const ROW_DY = 1.0;
const NAME_LIFT = 1.55;
const PAIR_TOL = 0.5;
const NUM = /^\d*\.?\d+$/;

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; section: string; name: string; serving: string; cells: (number | null)[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('panera-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`panera-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

/** N12: the one "Effective" date every page prints, as YYYY-MM-DD. */
export function effectiveDate(tsv: string): string {
  const runs = readRuns(tsv);
  const dates = new Set(runs.filter((r) => EFFECTIVE.test(r.text)).map((r) => {
    const [, m, d, y] = EFFECTIVE.exec(r.text) as RegExpExecArray;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }));
  const pages = new Set(runs.filter((r) => EFFECTIVE.test(r.text)).map((r) => r.page));
  if (dates.size !== 1 || pages.size !== PAGES) throw new Error(`panera-us: ${pages.size} pages print ${dates.size} different Effective dates`);
  return [...dates][0];
}

function cellValue(name: string, field: string, text: string | undefined): number | null {
  if (text === undefined) {
    if (BLANK_CELLS[name] === field) return null;
    throw new Error(`panera-us: row "${name}" has no ${field}`);
  }
  if (NUM.test(text)) return Number(text);
  if (/^<\s?1$/.test(text) && field !== 'kcal') return null;
  if (text === 'N/A' && field === 'caffeine') return null;
  throw new Error(`panera-us: row "${name}" ${field} "${text}" is not a plain number`);
}

type NameLine = { y: number; text: string; heading: boolean; taken: boolean };

/** N1-N5: every printed row under its heading, top to bottom. */
export function readGuide(tsv: string): GuideRow[] {
  const runs = readRuns(tsv);
  for (const r of runs) if (!(r.page >= 1 && r.page <= PAGES)) throw new Error(`panera-us: a run on page ${r.page}, outside the guide's pages`);
  const rows: GuideRow[] = [];
  let section = '';
  for (let page = 1; page <= PAGES; page++) {
    const onPage = runs.filter((r) => r.page === page);
    if (onPage.length === 0) throw new Error(`panera-us: page ${page} has no text`);
    const labels = onPage.filter((r) => r.r === 1).sort((a, b) => a.x - b.x);
    if (labels.map((r) => r.text).join('|') !== HEADER.join('|') || new Set(labels.map((r) => r.y)).size !== 1) {
      throw new Error(`panera-us: page ${page} header is not HEADER`);
    }
    const anchors = COLUMNS.map((i) => labels[i].x);
    const flat = onPage.filter((r) => r.r === 0 && !FURNITURE.test(r.text)).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Run[][] = [];
    for (const r of flat) {
      const cur = lines[lines.length - 1];
      if (cur && cur[0].y - r.y <= ROW_DY) cur.push(r);
      else lines.push([r]);
    }
    const names: NameLine[] = [];
    const numbers: Run[][] = [];
    for (const line of lines) {
      const left = line.filter((c) => c.x < NAME_MAX_X);
      if (left.length > 0 && left.length < line.length) throw new Error(`panera-us: page ${page} line "${line.map((c) => c.text).join(' ')}" mixes a name and numbers`);
      if (left.length > 0) {
        const text = [...line].sort((a, b) => a.x - b.x).map((c) => c.text).join(' ');
        names.push({ y: line[0].y, text, heading: line.length === 1 && SECTIONS.has(text), taken: false });
      } else numbers.push(line);
    }
    let next = 0;
    const headings = (): void => {
      while (next < names.length && names[next].heading) { section = names[next].text; names[next].taken = true; next++; }
    };
    for (const line of numbers) {
      const y = line[0].y;
      headings();
      let k = 0;
      for (let n = 1; n <= 4 && next + n <= names.length; n++) {
        const block = names.slice(next, next + n);
        if (block.some((b) => b.heading)) break;
        const mean = block.reduce((s, b) => s + b.y, 0) / n;
        if (Math.abs(mean + NAME_LIFT - y) <= PAIR_TOL) { k = n; break; }
      }
      if (k === 0) throw new Error(`panera-us: page ${page} numbers at y ${y} have no name block`);
      const block = names.slice(next, next + k);
      for (const b of block) b.taken = true;
      next += k;
      const name = block.map((b) => b.text).join(' ').replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
      if (!section) throw new Error(`panera-us: row "${name}" before any heading`);
      const serving = line.filter((c) => c.x < NUM_MIN_X).sort((a, b) => a.x - b.x).map((c) => c.text).join(' ');
      const texts: (string | undefined)[] = FIELDS.map(() => undefined);
      for (const c of line) {
        if (c.x < NUM_MIN_X) continue;
        const centre = c.x + c.w / 2;
        let col = 1;
        for (let j = 2; j < anchors.length; j++) if (Math.abs(anchors[j] - centre) < Math.abs(anchors[col] - centre)) col = j;
        if (Math.abs(anchors[col] - centre) > COL_TOL) throw new Error(`panera-us: row "${name}" cell "${c.text}" is under no column`);
        if (texts[col - 1] !== undefined) throw new Error(`panera-us: row "${name}" has two cells under "${FIELDS[col - 1]}"`);
        texts[col - 1] = c.text;
      }
      rows.push({ page, section, name, serving, cells: FIELDS.map((f, i) => cellValue(name, f, texts[i])) });
    }
    headings();
    const orphan = names.find((n) => !n.taken);
    if (orphan) throw new Error(`panera-us: page ${page} name line "${orphan.text}" has no numbers`);
  }
  return rows;
}

export function panelOfRow(r: GuideRow): Panel {
  const [kcal, , fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG] = r.cells;
  if ((satFatG ?? 0) > (fatG ?? 0) || (transFatG ?? 0) > (fatG ?? 0)) throw new Error(`panera-us: row "${r.name}" prints more saturated or trans fat than total fat`);
  return panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG });
}

/** N7: dash segments; a hyphen inside a word ("All-In", "Drive-Thru") never splits. */
export const segments = (name: string): string[] => name.split(/\s+-\s*|\s*-\s+/).map((s) => s.trim()).filter((s) => s.length > 0);

/** N8 / N14b: why the row is left out, or null. */
export function leftOut(r: GuideRow): 'catering' | 'group' | 'tub' | null {
  if (r.section === CATERING) return 'catering';
  if (segments(r.name).some((s) => GROUP_SEGMENT.test(s))) return 'group';
  if (/\btbsp\b/i.test(r.serving) && segments(r.name).some((s) => /^\d+(?:\.\d+)? oz$/i.test(s))) return 'tub';
  return null;
}

/** N14a: a loaf printed per slice is named for the slice; any other name is kept. */
export function sliceName(name: string, serving: string): string {
  return /\bslice\b/i.test(serving) && !/\b(?:slice|portion)\b/i.test(name) ? `${name} Slice` : name;
}

export function itemOf(r: GuideRow): ChainItem {
  let size: string | null = null;
  const kept: string[] = [];
  for (const seg of segments(r.name)) {
    const m = /^(.*?)\s*(\([^)]*\))?$/.exec(seg) as RegExpExecArray;
    const s = SIZES[m[1].toLowerCase()];
    if (s === undefined) { kept.push(seg); continue; }
    if (size !== null) throw new Error(`panera-us: row "${r.name}" names two sizes`);
    size = s;
    if (m[2]) kept[kept.length - 1] = `${kept[kept.length - 1]} ${m[2]}`;
  }
  if (kept.length === 0) throw new Error(`panera-us: row "${r.name}" is only a size`);
  const name = kept.join(' - ');
  const variant: string[] = [];
  const suffix: string[] = [];
  if (r.section === KIDS) variant.push('menu=kids');
  if (size) { variant.push(`size=${size}`); suffix.push(slugify(size)); }
  if (r.section === KIDS) suffix.push('kids');
  const grams = /(\d+(?:\.\d+)?)\s?g\)$/.exec(r.serving);
  return {
    key: ['panera', slugify(name), ...suffix].join('-'),
    name: sliceName(name, r.serving),
    aliases: [],
    variant: variant.length > 0 ? variant.join(';') : null,
    servingG: grams ? Number(grams[1]) : null,
    panel: panelOfRow(r),
    sourceId: 'nutrition',
    parts: [],
  };
}

const same = (a: ChainItem, b: ChainItem): boolean => JSON.stringify([a.name, a.variant, a.servingG, a.panel]) === JSON.stringify([b.name, b.variant, b.servingG, b.panel]);

/** Typed by hand from the prep seat's own PDFKit read of the PDF; see N13. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['asiago-cheese-bagel', 'Asiago Cheese Bagel, BAGELS & SPREADS, page 1', { kcal: 350, fatG: 9, satFatG: 4, transFatG: 0, cholesterolMg: 15, sodiumMg: 660, carbsG: 55, fiberG: 3, sugarG: 5, proteinG: 14 }],
  ['artisan-ciabatta', 'Artisan Ciabatta, BREADS, page 1', { kcal: 150, fatG: 1.5, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 260, carbsG: 30, fiberG: 1, sugarG: 1, proteinG: 5 }],
  ['caffe-latte-16-fl-oz', 'Caffe Latte - 16 fl oz, DRINKS, page 8', { kcal: 130, fatG: 5, satFatG: 3, transFatG: 0, cholesterolMg: 20, sodiumMg: 110, carbsG: 12, fiberG: 0, sugarG: 11, proteinG: 8 }],
  ['mac-and-cheese-cup-kids', 'Mac & Cheese- Cup, KIDS, page 21', { kcal: 490, fatG: 32, satFatG: 16, transFatG: 1, cholesterolMg: 85, sodiumMg: 1150, carbsG: 34, fiberG: 0, sugarG: 7, proteinG: 16 }],
  ['asian-sesame-chicken-no-nuts-half', 'Asian Sesame Chicken- Half (no nuts), SALADS & STUFFERS, page 23', { kcal: 220, fatG: 12, satFatG: 1.5, transFatG: 0, cholesterolMg: 35, sodiumMg: 950, carbsG: 16, fiberG: 2, sugarG: 4, proteinG: 13 }],
  ['bacon-turkey-bravo-sandwich-on-tomato-basil-whole', 'Bacon Turkey Bravo® Sandwich on Tomato Basil - Whole, SANDWICHES, page 27', { kcal: 860, fatG: 39, satFatG: 13, transFatG: 0.5, cholesterolMg: 140, sodiumMg: 2430, carbsG: 80, fiberG: 6, sugarG: 14, proteinG: 47 }],
  ['broccoli-cheddar-bowl', 'Broccoli Cheddar - Bowl, SOUPS & MAC, page 30', { kcal: 420, fatG: 31, satFatG: 19, transFatG: 2.5, cholesterolMg: 90, sodiumMg: 1520, carbsG: 25, fiberG: 1, sugarG: 9, proteinG: 12 }],
  ['chicken-caesar-wrap', 'Chicken Caesar Wrap, GRAB N GO, page 36', { kcal: 480, fatG: 22, satFatG: 6, transFatG: 0, cholesterolMg: 55, sodiumMg: 1510, carbsG: 41, fiberG: 14, sugarG: 6, proteinG: 32 }],
];

const PANERA_PDF_URL = 'https://www.panerabread.com/content/dam/panerabread/documents/c10-26-nutrition-guide.pdf';
const LANDING = 'https://www.panerabread.com/en-us/menu/nutritious-eating/allergen-and-nutrition-information.html';

const adapter: ChainAdapter = {
  chain: 'panera-us',
  chainName: 'Panera',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: PANERA_PDF_URL, landingUrl: LANDING, file: 'panera-us.tsv' }],
  sourceDate(_id, body) {
    return effectiveDate(body);
  },
  parse(bodies) {
    const rows = readGuide(bodies.nutrition ?? '');
    let catering = 0;
    let group = 0;
    const items = new Map<string, ChainItem>();
    for (const r of rows) {
      const why = leftOut(r);
      if (why === 'catering') { catering++; continue; }
      if (why === 'group') { group++; continue; }
      if (why === 'tub') continue;
      const it = itemOf(r);
      const prev = items.get(it.key);
      if (prev && !same(prev, it)) throw new Error(`panera-us: item ${it.key} comes from two rows with different panels`);
      if (!prev) items.set(it.key, it);
    }
    if (catering === 0) throw new Error('panera-us: no CATERING rows: the catering rule (N8a) is stale');
    if (group === 0) throw new Error('panera-us: no group rows: the group rule (N8b) is stale');
    for (const n of Object.keys(BLANK_CELLS)) if (!rows.some((r) => r.name === n)) throw new Error(`panera-us: BLANK_CELLS row "${n}" is not in the guide`);
    return { items: [...items.values()], components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-guide`, itemKey: `panera-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-06',
    where: `${PANERA_PDF_URL}, the row ${row}, typed by hand from the prep seat's own Apple PDFKit read of the PDF on 2026-12-06: a PARSE check, not a second source`,
  })),
};

export default adapter;
