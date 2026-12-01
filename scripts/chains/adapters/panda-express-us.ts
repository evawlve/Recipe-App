/**
 * Panda Express (US), ITEMS with the full published panel: the one nutrition table on
 * https://www.pandaexpress.com/nutritioninformation. DataDome walls curl (403 in the 2026-11-15 survey), so the table was
 * read ONCE in Claude in Chrome (mobile repo s473 C4, 2026-11-30) from the page's DOM and saved as a TSV whose sha256 is
 * the one the page computed over its own DOM text. That TSV is this adapter's only source; never run fetch-sources.ts for
 * this chain. Its raw directory's fetch.json was written by the prep seat for the Chrome read: status 200 there means
 * "the page rendered the table", which a DOM read cannot see as an HTTP status.
 *
 * Rules this adapter applies (mobile repo s474 row CHAIN-PANDA, 2026-11-30):
 *  R1 The first line must be exactly HEADER (13 columns; the reader dropped the allergen columns). A one-field line is a
 *     section heading from SECTIONS or a "<entree> CUB MEAL" heading; a 13-field line is a row under the last heading;
 *     anything else throws, so a changed table fails loudly.
 *  R2 A trailing "**" or "*" on a name is the page's availability footnote (the Chrome reader's note: "*" regional or
 *     limited time, "**" regional beverage; the saved TSV carries no legend). The row is KEPT, the mark leaves the name,
 *     and MARKS maps it to the item's `availability` (CHAIN-AVAIL, s475): "*" 'regional-or-limited', "**" 'regional'.
 *     An unmarked row has none. ® and ™ leave the name (as Taco Bell). Names are title-cased from the page's capitals;
 *     KEEP_CAPS stay capitals.
 *  R3 The 11 number columns are plain numbers >= 0 (".34" reads 0.34), else throw. CALORIES FROM FAT is read and checked
 *     but the schema has no field for it; addedSugarG is null (not published). A published 0 is 0. The one row the page
 *     prints as ranges, PANDA CRAFTED BEVERAGES ("140-240" kcal), is dropped by name (RANGE_ROWS); any other range throws.
 *  R4 Portion to servingG. A bare number is ounces by weight (the column is "PORTION (OZ)"): grams = oz x 28.349523125
 *     (the avoirdupois ounce), rounded to one decimal. "<w> OZ / <n> <unit>" is w ounces and "<w> G / <n> <unit>" is
 *     w grams, and " (<n> <unit>)" joins the name (the panel is for that many pieces). "1 PACKET (<g>G)" is g grams.
 *     Any other portion throws.
 *  R5 Drinks. A FOUNTAIN & PANDA CRAFTED BEVERAGES row's portion is FLUID ounces: one item per size, variant
 *     size=<n>oz from DRINK_SIZES (else throw), key + "-<n>oz", servingG null (a volume; no density is invented).
 *  R6 A trailing "(CUP)" or "(BOWL)" is a size: it leaves the name, variant size=cup|bowl, key + "-cup"|"-bowl".
 *  R7 Cub meals (kids). A row whose name, mark and twelve cells equal a row already read is that row, so the cub meals' Tree
 *     Top Apple Crisps is the a-la-carte item and the side, juice and water each cub meal repeats are one item. Every
 *     other cub row is a kids portion: variant menu=kids, key + "-kids". CUB_DRINKS are fluid ounces: variant
 *     menu=kids;size=<n>oz, servingG null.
 *  R8 Key "panda-express-" + slugify(name) + the size and kids suffixes; one key from two different rows throws.
 *  R9 No sourceDate and no generatedAt: the table prints no date, so freshness falls back to the read date.
 *  R10 Spot checks, FULL label: six rows typed by hand from the saved table text (prep seat, s474), never through this
 *     parser, with every field named. They are the items' own source, so they prove the PARSE (column order, units,
 *     names, sizes), not the chain's numbers; no second Panda source is reachable without a browser.
 * Nothing imports the menu file.
 */
import type { ChainAvailability, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Dish Name', 'PORTION (OZ)', 'CALORIES', 'CALORIES FROM FAT (G)', 'TOTAL FAT (G)', 'SATURATED FAT (G)', 'TRANS FAT (G)',
  'CHOLESTEROL (MG)', 'SODIUM (MG)', 'TOTAL CARB (G)', 'DIETARY FIBER (G)', 'SUGARS (G)', 'PROTEIN (G)',
].join('\t');
const DRINKS = 'FOUNTAIN & PANDA CRAFTED BEVERAGES';
const SECTIONS = new Set(['BASE', 'VEGETABLES', 'CHICKEN', 'CHICKEN BREAST', 'BEEF', 'SEAFOOD', 'APPETIZERS', 'SOUP', 'SAUCES & MORE', DRINKS]);
const CUB = / CUB MEAL$/;
const RANGE_ROWS = new Set(['PANDA CRAFTED BEVERAGES']);
const DRINK_SIZES = new Set([12, 22, 30, 42]);
const CUB_DRINKS = new Set(['HONEST KID’S APPLEY EVER AFTER JUICE', 'WATER']);
const KEEP_CAPS = new Set(['TX', 'XXX']);
export const GRAMS_PER_OZ = 28.349523125;
/** R2: the page's footnote marks, by the Chrome reader's legend. */
export const MARKS: Record<'*' | '**', ChainAvailability> = { '*': 'regional-or-limited', '**': 'regional' };

export type TableRow = { section: string; name: string; mark: '' | '*' | '**'; portion: string; cells: string[] };

const NUM = /^\d*\.?\d+$/;

function numberOf(raw: string, where: string): number {
  if (!NUM.test(raw)) throw new Error(`panda-express-us: ${where} "${raw}" is not a plain number`);
  return Number(raw);
}

export function readTable(tsv: string): TableRow[] {
  const lines = tsv.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines[0] !== HEADER) throw new Error('panda-express-us: the header is not the 13-column table header');
  const rows: TableRow[] = [];
  let section = '';
  for (const line of lines.slice(1)) {
    const f = line.split('\t');
    if (f.length === 1) {
      if (!SECTIONS.has(f[0]) && !CUB.test(f[0])) throw new Error(`panda-express-us: unknown section "${f[0]}"`);
      section = f[0];
    } else if (f.length === 13) {
      if (!section) throw new Error(`panda-express-us: row "${f[0]}" before any section`);
      const m = f[0].match(/^(.*?)(\*{0,2})$/);
      rows.push({ section, name: (m?.[1] ?? f[0]).trim(), mark: (m?.[2] ?? '') as TableRow['mark'], portion: f[1], cells: f.slice(2) });
    } else {
      throw new Error(`panda-express-us: a line with ${f.length} fields: "${line}"`);
    }
  }
  return rows;
}

export function titleCase(upper: string): string {
  return upper
    .split(' ')
    .map((w) => (KEEP_CAPS.has(w.replace(/[()]/g, '')) ? w : w.toLowerCase().replace(/(^|[-(/])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase())))
    .join(' ');
}

function panelFrom(c: string[], where: string): Panel {
  const n = c.map((v, i) => numberOf(v, `${where} column ${i + 3}`));
  return panelOf({
    kcal: n[0], fatG: n[2], satFatG: n[3], transFatG: n[4], cholesterolMg: n[5], sodiumMg: n[6],
    carbsG: n[7], fiberG: n[8], sugarG: n[9], proteinG: n[10],
  });
}

function gramsOf(oz: number): number {
  return Math.round(oz * GRAMS_PER_OZ * 10) / 10;
}

const sizeLabel = (n: number): string => `${n}oz`;

function itemOf(r: TableRow): ChainItem {
  const where = `row "${r.name}" (${r.section})`;
  const panel = panelFrom(r.cells, where);
  let name = r.name.replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
  let pieces = '';
  const variant: string[] = [];
  const suffix: string[] = [];
  let servingG: number | null;
  const cubDrink = CUB.test(r.section) && CUB_DRINKS.has(name);
  if (r.section === DRINKS || cubDrink) {
    const floz = numberOf(r.portion, `${where} portion`);
    if (r.section === DRINKS && !DRINK_SIZES.has(floz)) throw new Error(`panda-express-us: ${where} drink size ${floz} oz`);
    variant.push(`size=${sizeLabel(floz)}`);
    suffix.push(sizeLabel(floz));
    servingG = null;
  } else {
    const piece = r.portion.match(/^(\d*\.?\d+) (OZ|G) \/ (\d+) ([A-Z]+)$/);
    const packet = r.portion.match(/^1 PACKET \((\d*\.?\d+)G\)$/);
    if (NUM.test(r.portion)) servingG = gramsOf(Number(r.portion));
    else if (piece) {
      servingG = piece[2] === 'OZ' ? gramsOf(Number(piece[1])) : Number(piece[1]);
      pieces = ` (${piece[3]} ${piece[4].toLowerCase()})`;
    } else if (packet) servingG = Number(packet[1]);
    else throw new Error(`panda-express-us: ${where} portion "${r.portion}"`);
    const soup = name.match(/^(.*) \((CUP|BOWL)\)$/);
    if (soup) {
      name = soup[1];
      variant.push(`size=${soup[2].toLowerCase()}`);
      suffix.push(soup[2].toLowerCase());
    }
  }
  if (CUB.test(r.section)) {
    variant.unshift('menu=kids');
    suffix.push('kids');
  }
  const display = titleCase(name) + pieces;
  const key = ['panda-express', slugify(display), ...suffix].join('-');
  const it: ChainItem = { key, name: display, aliases: [], variant: variant.length > 0 ? variant.join(';') : null, servingG, panel, sourceId: 'nutrition', parts: [] };
  if (r.mark !== '') it.availability = MARKS[r.mark];
  return it;
}

const sigOf = (r: TableRow): string => JSON.stringify([r.name, r.mark, r.portion, ...r.cells]);

/** Typed by hand from the saved table text, every field named; see R10. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['the-original-orange-chicken', 'THE ORIGINAL ORANGE CHICKEN®', { kcal: 560, fatG: 25, satFatG: 5, transFatG: 0, cholesterolMg: 65, sodiumMg: 1000, carbsG: 63, fiberG: 1, sugarG: 24, proteinG: 19 }],
  ['chicken-potsticker-3-pcs', 'CHICKEN POTSTICKER*', { kcal: 160, fatG: 6, satFatG: 1.5, transFatG: 0, cholesterolMg: 20, sodiumMg: 250, carbsG: 20, fiberG: 1, sugarG: 2, proteinG: 6 }],
  ['hot-and-sour-soup-bowl', 'HOT & SOUR SOUP (BOWL)*', { kcal: 170, fatG: 6, satFatG: 1, transFatG: 0, cholesterolMg: 90, sodiumMg: 1260, carbsG: 20, fiberG: 1, sugarG: 6, proteinG: 10 }],
  ['coca-cola-22oz', 'COCA-COLA, 22 oz', { kcal: 260, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 75, carbsG: 71, fiberG: 1, sugarG: 71, proteinG: 0 }],
  ['white-steamed-rice-kids', 'WHITE STEAMED RICE, Orange Chicken Cub Meal', { kcal: 120, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 0, carbsG: 27, fiberG: 0, sugarG: 0, proteinG: 2 }],
  ['soy-sauce', 'SOY SAUCE', { kcal: 5, fatG: 0, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 380, carbsG: 0, fiberG: 0, sugarG: 0, proteinG: 0 }],
];

const adapter: ChainAdapter = {
  chain: 'panda-express-us',
  chainName: 'Panda Express',
  country: 'US',
  route: 'chrome',
  sources: [{
    id: 'nutrition', kind: 'chrome', url: 'https://www.pandaexpress.com/nutritioninformation',
    landingUrl: 'https://www.pandaexpress.com/nutritioninformation', file: 'panda-express-us.tsv',
  }],
  parse(bodies) {
    const items = new Map<string, ChainItem>();
    const seen = new Set<string>();
    for (const r of readTable(bodies.nutrition ?? '')) {
      if (RANGE_ROWS.has(r.name)) continue;
      const sig = sigOf(r);
      if (seen.has(sig)) continue;
      seen.add(sig);
      const it = itemOf(r);
      if (items.has(it.key)) throw new Error(`panda-express-us: item ${it.key} comes from two different rows`);
      items.set(it.key, it);
    }
    return { items: [...items.values()], components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-table`, itemKey: `panda-express-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-11-30',
    where: `https://www.pandaexpress.com/nutritioninformation, the table row ${row}, typed by hand from the same Chrome read of 2026-11-30: a PARSE check, not a second source`,
  })),
};

export default adapter;
