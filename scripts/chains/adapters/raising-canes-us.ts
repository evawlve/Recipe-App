/**
 * Raising Cane's (US), ITEMS with the published panel: the chain's own 3-page "ALLERGEN & NUTRITIONAL INFORMATION" PDF at
 * CANES_PDF_URL (file name "..._ALL_DIGITAL_8.26.pdf", footer "AUGUST 2026 | Nutritional & Allergen Information (WEB)"),
 * linked from https://www.raisingcanes.com/allergens/ (s481 seat-chains12, 2026-12-06). The PDF is read by
 * `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's only source body; its raw directory keeps the PDF, the
 * TSV and a fetch.json whose sha256 is the TSV's (the PDF's own sha256 is on the TSV's first line). Never run
 * fetch-sources.ts for this chain: it would save the PDF's bytes under the TSV's name. Modelled on subway-us.ts.
 *
 * Rules this adapter applies (s481 row CHAINS-12, 2026-12-06):
 *  R1 The TSV's first two lines are the pdf-text v1 header. EVERY page carries one ROTATED header line, exactly HEADER (12
 *     labels, x order), and no other rotated run. A cell belongs to the label of ITS page whose x is nearest the cell's
 *     centre, within COL_TOL (the column pitch is about 33.6 pt; a page's labels sit 2-6 pt left of the centres); each of
 *     the 10 number columns is filled exactly once per row; the Allergen column is text, read and not stored.
 *  R2 Lines. Runs on one page within ROW_DY of the line's first run are one line. Runs left of SERVING_MIN_X are the NAME,
 *     runs from SERVING_MIN_X up to the first number column are the printed SERVING (joined by a space: "1 Packet (12.4
 *     g)" prints as four runs). A line with cells right of that is a ROW. Any other line is a SECTION heading (SECTIONS,
 *     alone or with its printed note "[excluding ice]"), page 1's TITLE, a page FOOTER (the month and "| Nutritional &
 *     Allergen Information (WEB)"), or page 3's allergen key and disclaimer (FURNITURE). Anything else throws.
 *  R3 Numbers. Stored: kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG.
 *     "< 1 g", "<1 g", "<1" and "< 5 mg" are null (less than N is not a number the chain stated; Five Guys R4).
 *     addedSugarG is null (not printed). A row whose saturated or trans fat exceeds its total fat throws.
 *  R4 servingG = the printed grams "(N g)" of the serving, else null ("1 Combo", "22 fl oz", "1/6 Wedge" print none; a
 *     fluid ounce is never a gram).
 *  R5 DRINKS print one row per cup size: "<drink> - Kid's | Regular | Large | Jug" (a space before the dash is optional,
 *     "Kid’s" may be curly). The name is the drink; Kid's -> variant menu=kids (key suffix kids), Regular -> size=regular,
 *     Large -> size=large. A Jug ("1 gallon") is LEFT OUT (JUG_ROWS, the s481 CFA-gallon #824 precedent: a group order, not
 *     one person's drink), by a list that throws when stale. A drink without a size suffix (Apple Juice Drink Pouch, Milk
 *     1% Box) is printed as one serving and kept as printed.
 *  R6 Every other row is an item named as printed (INDIVIDUAL ITEMS, COMBINATION MEALS, CONDIMENTS). "Chicken Finger" is
 *     ONE finger (55 g) and is already named for the piece in the singular (s481 PIECES: a typed "chicken fingers" with no
 *     count falls through, "3 ... chicken fingers" bills three); "3 Finger Combo" prints its count, so it is the combo,
 *     never three fingers. The guide prints each combo's panel whole and never which parts build it: items have no parts.
 *  R7 Availability: the two combos printed for one place ("Kid’s Combo (Louisville, KY)", "(Maryland)") are 'regional'
 *     (REGIONAL_ROWS, throw-if-unread); every other row has none (the guide marks nothing else).
 *  R8 Key "raising-canes-" + slugify(name) + the size suffix (kids / regular / large) for a sized drink. One key from two
 *     rows throws (the guide prints no reprint). Nothing else is left out: the guide prints no catering, party, family or
 *     build-your-own row (CATERING_WORDS, checked on every name), and every printed row passes the build's 4/4/9 gate.
 *  R9 sourceDate: every page's footer prints the month, "AUGUST 2026" (page 1 letter-spaced "AUGUST 2 0 2 6"); all must agree
 *     -> 2026-08-01 (the first of the printed month); no generatedAt.
 *  R10 Spot checks, FULL label, typed by hand from the prep seat's OWN read of the PDF (Apple PDFKit cells, never
 *     pdf-text.ts or this parser). They prove the PARSE, not the chain's numbers.
 * D3 (attribution): nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Serving Size', 'Total Calories', 'Total Fat (g)', 'Sat Fat (g)', 'Trans Fat (g)', 'Cholesterol (mg)', 'Sodium (mg)',
  'Carbs (g)', 'Dietary Fiber (g)', 'Sugar (g)', 'Protein (g)', 'Allergen',
];
export const SECTIONS = new Set(['INDIVIDUAL ITEMS', 'COMBINATION MEALS', 'DRINKS', 'CONDIMENTS']);
const SECTION_NOTES = new Set(['[excluding ice]']);
const TITLE = 'ALLERGEN & NUTRITIONAL INFORMATION';
const FOOTER_TAIL = ' | Nutritional & Allergen Information (WEB)';
export const FURNITURE = new Set([
  'Allergen Key: E=Eggs, S=Soy, F=Fish (Anchovies), M=Milk, N=Nuts, W=Wheat, SS=Sesame',
  '*May contain Eggs, Milk, and Wheat from shared fry oil. Our Cane’s Sauce®, Coleslaw and Beverages are gluten-free. Products containing gluten are prepared in our kitchens.',
  'The nutritional information for our chicken finger meals was derived from lab analysis, nutrient databases, and information provided by our various suppliers. It’s based on average nutritional values',
  'for our standard product sizes and formulations. While we take care to prepare every chicken finger meal to our exacting standards, there may be differences in the actual nutritional value of your',
  'food due to variation in serving sizes, preparation techniques, source of supply, and regional product differences. We make every attempt to identify ingredients that may cause allergic reactions',
  'for those with food allergies; however, there is always a risk of cross-contact in our kitchens. There is also a possibility that manufacturers of the products we use could change the formulation at',
  'any time, without notice. Customers concerned with food allergies need to be aware of this risk. We will not assume any liability for adverse reactions to food consumed, or items one may come',
  'in contact with, while eating at this establishment. Raising Cane’s cooks all of our fried foods in an all-vegetable, trans fat free blend of soybean and canola oil. According to the FDA, highly refined',
  'soybean oil is not considered allergenic, and therefore Chicken Fingers and Crinkle-Cut Fries are not labeled as such.',
]);
/** R5: the gallon jugs, left out by name (a group order). */
export const JUG_ROWS = new Set(['Sweet Tea - Jug', 'Unsweet Tea - Jug', 'Lemonade - Jug']);
/** R7: the combos the guide prints for one place only. */
export const REGIONAL_ROWS = new Set(['Kid’s Combo (Louisville, KY)', 'Kid’s Combo (Maryland)']);
/** R8: words that would mark a group order; none is printed in the August 2026 guide (a printed one throws). */
const CATERING_WORDS = /\b(catering|tray|party|family|serves|feeds|gallon|build your own)\b/i;
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const SERVING_MIN_X = 150;
const COL_TOL = 10;
const ROW_DY = 1.0;
const NUMBER = /^(\d+(\.\d+)?|< ?1( g)?|< 5 mg)$/;
const SIZED = /^(.*?)\s*-\s*(Kid['’]s|Regular|Large|Jug)$/;
const SIZE_VARIANT: Record<string, { variant: string; suffix: string }> = {
  "Kid's": { variant: 'menu=kids', suffix: 'kids' },
  'Kid’s': { variant: 'menu=kids', suffix: 'kids' },
  Regular: { variant: 'size=regular', suffix: 'regular' },
  Large: { variant: 'size=large', suffix: 'large' },
};

export type Run = { page: number; y: number; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; section: string; name: string; serving: string; cells: (number | null)[] };

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('raising-canes-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`raising-canes-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: Number(f[1]), x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

/** R1-R3, R9: every printed row under its section, and the footer month of each page. */
export function readGuide(tsv: string): { rows: GuideRow[]; dates: string[] } {
  const runs = readRuns(tsv);
  const pages = [...new Set(runs.map((r) => r.page))].sort((a, b) => a - b);
  const rows: GuideRow[] = [];
  const dates: string[] = [];
  let section = '';
  for (const page of pages) {
    const labels = runs.filter((r) => r.page === page && r.r === 1).sort((a, b) => a.x - b.x);
    if (labels.map((r) => r.text).join('|') !== HEADER.join('|')) throw new Error(`raising-canes-us: page ${page} header is not HEADER`);
    const firstCellX = labels[1].x - COL_TOL;
    const flat = runs.filter((r) => r.page === page && r.r === 0).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Run[][] = [];
    for (const r of flat) {
      const cur = lines[lines.length - 1];
      if (cur && cur[0].y - r.y <= ROW_DY) cur.push(r);
      else lines.push([r]);
    }
    for (const line of lines) {
      const cells = [...line].sort((a, b) => a.x - b.x);
      const text = cells.map((c) => c.text).join(' ');
      const where = `"${text}" on page ${page}`;
      const name = cells.filter((c) => c.x < SERVING_MIN_X).map((c) => c.text).join(' ');
      const serving = cells.filter((c) => c.x >= SERVING_MIN_X && c.x < firstCellX).map((c) => c.text).join(' ');
      const right = cells.filter((c) => c.x >= firstCellX);
      if ((page === 1 && text === TITLE) || FURNITURE.has(text)) continue;
      if (text.endsWith(FOOTER_TAIL)) { dates.push(text.slice(0, -FOOTER_TAIL.length).replace(/\s+/g, '')); continue; }
      if (right.length === 0) {
        const head = [...SECTIONS].find((s) => text === s || (text.startsWith(`${s} `) && SECTION_NOTES.has(text.slice(s.length + 1))));
        if (!head) throw new Error(`raising-canes-us: unknown line ${where}`);
        section = head;
        continue;
      }
      if (!section) throw new Error(`raising-canes-us: row ${where} before any section heading`);
      if (name === '' || serving === '') throw new Error(`raising-canes-us: row without a name or a serving: ${where}`);
      const filled: (number | null | undefined)[] = HEADER.slice(1, 11).map(() => undefined);
      let allergen: string | undefined;
      for (const c of right) {
        const centre = c.x + c.w / 2;
        let col = -1;
        let best = COL_TOL;
        labels.forEach((l, i) => { const d = Math.abs(l.x - centre); if (d < best) { best = d; col = i; } });
        if (col < 1) throw new Error(`raising-canes-us: row "${name}" (page ${page}) cell "${c.text}" sits under no column`);
        if (col === 11) {
          if (allergen !== undefined) throw new Error(`raising-canes-us: row "${name}" (page ${page}) has two allergen cells`);
          allergen = c.text;
          continue;
        }
        if (!NUMBER.test(c.text)) throw new Error(`raising-canes-us: row "${name}" (page ${page}) cell "${c.text}" is not a number`);
        if (filled[col - 1] !== undefined) throw new Error(`raising-canes-us: row "${name}" (page ${page}) has two numbers under "${HEADER[col]}"`);
        filled[col - 1] = c.text.startsWith('<') ? null : Number(c.text);
      }
      const missing = filled.findIndex((v) => v === undefined);
      if (missing >= 0) throw new Error(`raising-canes-us: row "${name}" (page ${page}) has no number under "${HEADER[missing + 1]}"`);
      if (allergen === undefined) throw new Error(`raising-canes-us: row "${name}" (page ${page}) has no allergen cell`);
      rows.push({ page, section, name, serving, cells: filled as (number | null)[] });
    }
  }
  return { rows, dates };
}

export function panelOfRow(r: GuideRow): Panel {
  const [kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG] = r.cells;
  const over = (part: number | null, whole: number | null) => part !== null && whole !== null && part > whole;
  if (over(satFatG, fatG) || over(transFatG, fatG)) throw new Error(`raising-canes-us: row "${r.name}" prints more saturated or trans fat than total fat`);
  return panelOf({ kcal, fatG, satFatG, transFatG, cholesterolMg, sodiumMg, carbsG, fiberG, sugarG, proteinG, addedSugarG: null });
}

/** R4: the printed grams "(55 g)" / "(12.4 g)", else null. */
export function servingGrams(serving: string): number | null {
  const m = /\((\d+(?:\.\d+)?) g\)$/.exec(serving);
  return m ? Number(m[1]) : null;
}

export function itemOf(r: GuideRow): ChainItem | null {
  if (CATERING_WORDS.test(r.name)) throw new Error(`raising-canes-us: row "${r.name}" names a group order: a rule is needed`);
  let name = r.name;
  let variant: string | null = null;
  let suffix: string | null = null;
  if (r.section === 'DRINKS') {
    const m = SIZED.exec(r.name);
    if (m) {
      if (m[2] === 'Jug') {
        if (!JUG_ROWS.has(r.name)) throw new Error(`raising-canes-us: jug row "${r.name}" is not in JUG_ROWS`);
        return null;
      }
      name = m[1];
      ({ variant, suffix } = SIZE_VARIANT[m[2]]);
    }
  }
  const key = ['raising-canes', slugify(name), ...(suffix ? [suffix] : [])].join('-');
  const it: ChainItem = { key, name, aliases: [], variant, servingG: servingGrams(r.serving), panel: panelOfRow(r), sourceId: 'nutrition', parts: [] };
  if (REGIONAL_ROWS.has(r.name)) {
    if (r.section !== 'COMBINATION MEALS') throw new Error(`raising-canes-us: regional row "${r.name}" is not a combo`);
    it.availability = 'regional';
  }
  return it;
}

/** Typed by hand from the prep seat's own PDFKit read of the PDF; see R10. A "<" cell is null (not compared). */
const SPOT: [string, string, Partial<Panel>][] = [
  ['chicken-finger', 'Chicken Finger, INDIVIDUAL ITEMS, page 1', { kcal: 130, fatG: 6, satFatG: 1, transFatG: 0, cholesterolMg: 35, sodiumMg: 230, carbsG: 5, fiberG: null, sugarG: 0, proteinG: 12 }],
  ['texas-toast', 'Texas Toast, INDIVIDUAL ITEMS, page 1', { kcal: 150, fatG: 4.5, satFatG: 2, transFatG: 0, cholesterolMg: null, sodiumMg: 300, carbsG: 23, fiberG: 2, sugarG: 4, proteinG: 4 }],
  ['3-finger-combo', '3 Finger Combo, COMBINATION MEALS, page 1', { kcal: 1050, fatG: 58, satFatG: 9, transFatG: 0, cholesterolMg: 125, sodiumMg: 1820, carbsG: 84, fiberG: 9, sugarG: 8, proteinG: 46 }],
  ['box-combo', 'Box Combo, COMBINATION MEALS, page 1', { kcal: 1270, fatG: 70, satFatG: 10, transFatG: 0, cholesterolMg: 165, sodiumMg: 2360, carbsG: 99, fiberG: 11, sugarG: 16, proteinG: 60 }],
  ['caniac-combo', 'Caniac Combo, COMBINATION MEALS, page 1', { kcal: 1810, fatG: 106, satFatG: 15, transFatG: 0, cholesterolMg: 250, sodiumMg: 3480, carbsG: 126, fiberG: 15, sugarG: 20, proteinG: 87 }],
  ['lemonade-regular', 'Lemonade - Regular, DRINKS, page 1', { kcal: 290, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 20, carbsG: 76, fiberG: 0, sugarG: 73, proteinG: 0 }],
  ['barq-s-root-beer-large', 'Barq’s Root Beer - Large, DRINKS, page 2', { kcal: 410, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 190, carbsG: 112, fiberG: 0, sugarG: 112, proteinG: 0 }],
  ['honey-mustard', 'Honey Mustard, CONDIMENTS, page 3', { kcal: 140, fatG: 8, satFatG: 2, transFatG: 0, cholesterolMg: 10, sodiumMg: 240, carbsG: 16, fiberG: null, sugarG: 13, proteinG: null }],
];

const CANES_PDF_URL = 'https://raisingcanes.cdn.prismic.io/raisingcanes/IxTKraMRo_HyNWx2_Allergen&NutritionalInformation_ALL_DIGITAL_8.26.pdf';

const adapter: ChainAdapter = {
  chain: 'raising-canes-us',
  chainName: "Raising Cane's",
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: CANES_PDF_URL, landingUrl: 'https://www.raisingcanes.com/allergens/', file: 'raising-canes-us.tsv' }],
  sourceDate(_id, body) {
    const set = [...new Set(readGuide(body).dates)];
    if (set.length !== 1) throw new Error(`raising-canes-us: the page footers print ${set.length} different dates`);
    const m = /^([A-Z]+)(20\d\d)$/.exec(set[0]);
    if (!m || !MONTHS.includes(m[1])) throw new Error(`raising-canes-us: footer date "${set[0]}" is not MONTHYYYY`);
    return `${m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}-01`;
  },
  parse(bodies) {
    const { rows } = readGuide(bodies.nutrition ?? '');
    const items = new Map<string, ChainItem>();
    const seen = new Set<string>();
    for (const r of rows) {
      if (JUG_ROWS.has(r.name) || REGIONAL_ROWS.has(r.name)) seen.add(r.name);
      const it = itemOf(r);
      if (!it) continue;
      if (items.has(it.key)) throw new Error(`raising-canes-us: item ${it.key} comes from two rows`);
      items.set(it.key, it);
    }
    for (const n of [...JUG_ROWS, ...REGIONAL_ROWS]) if (!seen.has(n)) throw new Error(`raising-canes-us: listed row "${n}" is not in the guide`);
    return { items: [...items.values()], components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-guide`, itemKey: `raising-canes-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-06',
    where: `${CANES_PDF_URL}, the row ${row}, typed by hand from the prep seat's own PDFKit read of the PDF on 2026-12-06: a PARSE check, not a second source`,
  })),
};

export default adapter;
