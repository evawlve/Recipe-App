/**
 * Popeyes (US), ITEMS with the full published panel: "Popeyes USA Nutrition Guide, November 2026", a 3-page PDF at
 * https://plk-use1-prod.sites.rbictg.com/nutrition/PLK_Nutrition.pdf, linked from https://www.popeyes.com/nutritional-information
 * (mobile repo s473 C4 survey). The PDF is read by `scripts/chains/pdf-text.ts` (the scripts-only pdfjs-dist
 * devDependency) into a text-layout TSV, and that TSV is this adapter's only source body: its raw directory keeps the
 * PDF, the TSV and a fetch.json whose sha256 is the TSV's (the PDF's own sha256 is on the TSV's first line). Never run
 * fetch-sources.ts for this chain: it would save the PDF's bytes under the TSV's name (and the header check throws).
 *
 * Rules this adapter applies (mobile repo s476 row CHAIN-PDF, 2026-12-01):
 *  R1 The TSV's first two lines are the pdf-text v1 header. On every page the rotated runs, in x order, are exactly
 *     HEADER (the 12 vertical column labels), else throw. Runs on one page with one y are one row, in x order.
 *  R2 A row whose first run starts left of NAME_MAX_X is an item row and must have 13 runs: the name, the portion and
 *     the 11 number columns; each number run's centre must sit nearest its own column label, else throw. A row whose
 *     first run is in SECTIONS is a heading (KIDS MEALS carries a note run after it). FURNITURE rows (the title, the
 *     page number, "Nutrition Facts", the footer date line) are skipped. From the LEGEND row on, the page is the footnote
 *     block and is skipped. Any other row throws, so a changed guide fails loudly.
 *  R3 The 11 number columns are plain numbers >= 0, else throw. CALORIES FROM FAT is read and checked but the schema
 *     has no field for it; addedSugarG is null (not published). A published 0 is 0.
 *  R4 A trailing "*" on a heading or a name is the guide's own footnote mark, legend "* Not available at all
 *     locations" (LEGEND, printed on the last page; a different legend throws): the item's availability is 'regional'
 *     (CHAIN-AVAIL). Today it is on the BREAKFAST heading only, so the 9 breakfast rows carry it; the rest have none.
 *  R5 Portion. "1" is one item as named (servingG null: the guide prints no weight). "<n> Pieces" joins the name as
 *     " (<n> pcs)" (the panel is for that many). "Reg" / "Lg" are sizes: variant size=regular|large, key + "-regular" |
 *     "-large"; drinks are "Reg" only and print no fluid ounces, so no size is invented. Any other portion throws.
 *  R6 Names: " (EACH)" leaves the name (the portion column already says 1); ® and ™ leave the name; title-cased from
 *     the guide's capitals, KEEP_CAPS stay capitals. KIDS MEALS rows are kids portions: variant menu=kids, key + "-kids".
 *  R7 Key "popeyes-" + slugify(name) + the size and kids suffixes; one key from two rows throws.
 *  R8 sourceDate is the guide's footer date ("Popeyes Nutrition Guide November 2026" -> 2026-11-01), which every page
 *     must print the same; no generatedAt.
 *  R9 Spot checks, FULL label: six rows typed by hand from the prep seat's reading of the PDF text (s476), never
 *     through this parser, with every field named. They prove the PARSE (column order, names, sizes, marks), not the
 *     chain's numbers: the guide is the only Popeyes source read.
 * Nothing imports the menu file.
 */
import type { ChainAvailability, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Portion Size', 'Calories', 'Calories from Fat', 'Total fat (g)', 'Saturated Fat (g)', 'Trans Fat (g)',
  'Cholesterol (mg)', 'Sodium (mg)', 'Total Carb (g)', 'Dietary Fiber (g)', 'Total Sugar (g)', 'Protein (g)',
];
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=\d+ pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const SECTIONS = new Set([
  'SIGNATURE CHICKEN - CLASSIC OR SPICY', 'TENDERS', 'WINGS', 'SEAFOOD', 'SANDWICHES', 'WRAPS', 'SIGNATURE SIDES',
  'SIGNATURE DIPPING SAUCES', 'BREAKFAST*', 'BEVERAGES', 'DESSERTS', 'KIDS MEALS',
]);
const KIDS = 'KIDS MEALS';
const FURNITURE = /^(\d+|Nutrition Facts|Popeyes® USA Nutrition Guide|(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}|Popeyes Nutrition Guide .*)$/;
const DATE_LINE = /^Popeyes Nutrition Guide (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const LEGEND = '* Not available at all locations';
/** R4: the guide's one footnote mark, by its own legend. */
export const MARK_AVAILABILITY: ChainAvailability = 'regional';
const NAME_MAX_X = 60;
const KEEP_CAPS = new Set(['BBQ', 'BOLDBQ']);

export type Run = { page: number; y: string; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; section: string; name: string; mark: boolean; portion: string; cells: string[] };

const NUM = /^\d*\.?\d+$/;

function numberOf(raw: string, where: string): number {
  if (!NUM.test(raw)) throw new Error(`popeyes-us: ${where} "${raw}" is not a plain number`);
  return Number(raw);
}

export function readRuns(tsv: string): Run[] {
  if (!TSV_HEAD.test(tsv)) throw new Error('popeyes-us: the body is not a pdf-text v1 TSV');
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`popeyes-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: f[1], x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

/** R1-R2: the guide's item rows, each under its heading. Also returns the footer dates it read (R8). */
export function readGuide(tsv: string): { rows: GuideRow[]; dates: string[] } {
  const runs = readRuns(tsv);
  const pages = [...new Set(runs.map((r) => r.page))];
  const rows: GuideRow[] = [];
  const dates: string[] = [];
  let legend = false;
  let section = '';
  for (const page of pages) {
    const onPage = runs.filter((r) => r.page === page);
    const labels = onPage.filter((r) => r.r === 1).sort((a, b) => a.x - b.x);
    if (labels.map((r) => r.text).join('|') !== HEADER.join('|')) throw new Error(`popeyes-us: page ${page} column labels are not HEADER`);
    const byY = new Map<string, Run[]>();
    for (const r of onPage) if (r.r === 0) byY.set(r.y, [...(byY.get(r.y) ?? []), r]);
    let footnotes = false;
    for (const line of byY.values()) {
      const cells = [...line].sort((a, b) => a.x - b.x);
      const first = cells[0].text;
      const date = first.match(DATE_LINE);
      if (date) dates.push(`${date[2]}-${String(MONTHS.indexOf(date[1]) + 1).padStart(2, '0')}-01`);
      if (first === LEGEND) { footnotes = true; legend = true; }
      if (footnotes) continue;
      if (cells[0].x < NAME_MAX_X && !FURNITURE.test(first)) {
        if (!section) throw new Error(`popeyes-us: row "${first}" before any heading`);
        if (cells.length !== 13) throw new Error(`popeyes-us: row "${first}" (page ${page}) has ${cells.length} runs, not 13`);
        cells.slice(1).forEach((c, i) => {
          const centre = c.x + c.w / 2;
          const nearest = labels.reduce((best, l, j) => (Math.abs(l.x - centre) < Math.abs(labels[best].x - centre) ? j : best), 0);
          if (nearest !== i) throw new Error(`popeyes-us: row "${first}" run "${c.text}" sits under "${labels[nearest].text}", not "${HEADER[i]}"`);
        });
        const m = first.match(/^(.*?)(\*?)$/);
        rows.push({ page, section, name: (m?.[1] ?? first).trim(), mark: m?.[2] === '*' || section.endsWith('*'), portion: cells[1].text, cells: cells.slice(2).map((c) => c.text) });
      } else if (SECTIONS.has(first)) {
        section = first;
      } else if (!FURNITURE.test(first)) {
        throw new Error(`popeyes-us: unknown row "${first}" on page ${page}`);
      }
    }
  }
  if (!legend) throw new Error(`popeyes-us: the legend "${LEGEND}" is missing`);
  if (dates.length !== pages.length) throw new Error(`popeyes-us: ${dates.length} footer dates on ${pages.length} pages`);
  return { rows, dates };
}

export function titleCase(upper: string): string {
  return upper
    .split(' ')
    .map((w) => (KEEP_CAPS.has(w) ? w : w.toLowerCase().replace(/(^|[-(/])([a-zà-þ])/g, (_m, p: string, c: string) => p + c.toUpperCase())))
    .join(' ');
}

function panelFrom(c: string[], where: string): Panel {
  const n = c.map((v, i) => numberOf(v, `${where} column ${i + 3}`));
  return panelOf({
    kcal: n[0], fatG: n[2], satFatG: n[3], transFatG: n[4], cholesterolMg: n[5], sodiumMg: n[6],
    carbsG: n[7], fiberG: n[8], sugarG: n[9], proteinG: n[10],
  });
}

function itemOf(r: GuideRow): ChainItem {
  const where = `row "${r.name}" (${r.section})`;
  const panel = panelFrom(r.cells, where);
  const name = r.name.replace(/ \(EACH\)$/, '').replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
  let pieces = '';
  const variant: string[] = [];
  const suffix: string[] = [];
  const count = r.portion.match(/^(\d+) Pieces$/);
  if (r.portion === 'Reg' || r.portion === 'Lg') {
    const size = r.portion === 'Reg' ? 'regular' : 'large';
    variant.push(`size=${size}`);
    suffix.push(size);
  } else if (count) pieces = ` (${count[1]} pcs)`;
  else if (r.portion !== '1') throw new Error(`popeyes-us: ${where} portion "${r.portion}"`);
  if (r.section === KIDS) {
    variant.unshift('menu=kids');
    suffix.push('kids');
  }
  const display = titleCase(name) + pieces;
  const key = ['popeyes', slugify(display), ...suffix].join('-');
  const it: ChainItem = { key, name: display, aliases: [], variant: variant.length > 0 ? variant.join(';') : null, servingG: null, panel, sourceId: 'nutrition', parts: [] };
  if (r.mark) it.availability = MARK_AVAILABILITY;
  return it;
}

/** Typed by hand from the prep seat's reading of the PDF text, every field named; see R9. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['wing', 'WING (EACH), page 1', { kcal: 220, fatG: 15, satFatG: 6, transFatG: 0.5, cholesterolMg: 60, sodiumMg: 630, carbsG: 11, fiberG: 1, sugarG: 0, proteinG: 14 }],
  ['tenders-classic-or-spicy-5-pcs', 'TENDERS - CLASSIC OR SPICY, 5 Pieces, page 1', { kcal: 650, fatG: 32, satFatG: 15, transFatG: 2, cholesterolMg: 170, sodiumMg: 2840, carbsG: 41, fiberG: 2, sugarG: 1, proteinG: 58 }],
  ['cajun-fries-large', 'CAJUN FRIES, Lg, page 1', { kcal: 740, fatG: 41, satFatG: 18, transFatG: 2, cholesterolMg: 35, sodiumMg: 1720, carbsG: 86, fiberG: 8, sugarG: 1, proteinG: 9 }],
  ['bayou-buffalo', 'BAYOU BUFFALO™, page 2', { kcal: 50, fatG: 5, satFatG: 1, transFatG: 0, cholesterolMg: 0, sodiumMg: 400, carbsG: 2, fiberG: 0, sugarG: 0, proteinG: 0 }],
  ['egg-and-sausage-biscuit', 'EGG & SAUSAGE BISCUIT, BREAKFAST*, page 2', { kcal: 690, fatG: 45, satFatG: 22, transFatG: 0, cholesterolMg: 160, sodiumMg: 1520, carbsG: 43, fiberG: 1, sugarG: 2, proteinG: 20 }],
  ['leg-classic-kids', 'LEG - CLASSIC, KIDS MEALS, page 3', { kcal: 190, fatG: 11, satFatG: 4, transFatG: 0.5, cholesterolMg: 55, sodiumMg: 350, carbsG: 9, fiberG: 0, sugarG: 0, proteinG: 12 }],
];

const PDF_URL = 'https://plk-use1-prod.sites.rbictg.com/nutrition/PLK_Nutrition.pdf';

const adapter: ChainAdapter = {
  chain: 'popeyes-us',
  chainName: 'Popeyes',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: PDF_URL, landingUrl: 'https://www.popeyes.com/nutritional-information', file: 'popeyes-us.tsv' }],
  sourceDate(_id, body) {
    const dates = [...new Set(readGuide(body).dates)];
    if (dates.length !== 1) throw new Error(`popeyes-us: the footer dates are ${dates.join(', ') || 'missing'}, not one date`);
    return dates[0];
  },
  parse(bodies) {
    const items = new Map<string, ChainItem>();
    for (const r of readGuide(bodies.nutrition ?? '').rows) {
      const it = itemOf(r);
      if (items.has(it.key)) throw new Error(`popeyes-us: item ${it.key} comes from two rows`);
      items.set(it.key, it);
    }
    return { items: [...items.values()], components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-guide`, itemKey: `popeyes-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-01',
    where: `${PDF_URL}, the row ${row}, typed by hand from the prep seat's reading of the PDF text on 2026-12-01: a PARSE check, not a second source`,
  })),
};

export default adapter;
