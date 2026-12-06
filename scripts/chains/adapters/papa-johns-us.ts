/**
 * Papa John's (US), SPECIALTY PIZZAS: the chain's own server-rendered page "US – Nutritional Information for Papa Johns
 * Specialty Pizzas" at PAGE_URL, linked from https://papajohns.com/company/nutrition-allergen-information.html
 * (s481 seat-chains12, 2026-12-06). The page is this adapter's only source body (an html-table route, the Slim Chickens /
 * First Watch shape). The harness User-Agent was answered with an Akamai failover page; ONE plain curl got the page, so
 * never run fetch-sources.ts for this chain. Its sibling pages (sides, wings, desserts, extras, drinks, papadias,
 * sandwiches, papa bowls, dipping sauces, and the crust / cheese / sauce / toppings ingredient pages) are not read here.
 *
 * Rules this adapter applies (s481 row CHAINS-12, 2026-12-06):
 *  P1 Sections. The page is cut at each `<h5 class="h3">` heading: the heading is the pizza's name, the first `<p>` after
 *     it its description, and the section must hold exactly one "Serving Size Information" table and one "Nutritional
 *     Facts Information" table. The page title heading (TITLE) is the one heading with no table; anything else throws.
 *  P2 Rows. A table is split at each `<tr` (the page leaves some `</tr>` out); a row is its `<th>`/`<td>` cells in order,
 *     tags removed and entities decoded, `<br>` read as " | ". The first cell is the row label. Serving table labels:
 *     Crust Type, Pizza Size or Crust Size, Serving Size. Nutrition table labels: Crust Type, Pizza Size or Crust Size, then
 *     LABELS (Calories from Fat is read and dropped). Any other label throws.
 *  P3 Columns. The Crust Type row lists the crusts; a header cell spans `colspan` columns when the row has more than one
 *     header (Original Crust spans its five sizes; a lone header never spans). The Pizza Size or Crust Size row gives one
 *     size per column; with neither, a column has no size. The serving table's columns (when it prints a Crust Type row)
 *     must equal the nutrition table's; every Serving Size and every value row has one cell per column, else throw.
 *  P4 Numbers. A cell is blank (not published: null) or a number with the row's unit (UNIT: "g", "mg", none for
 *     calories). A bare number with no unit is read in its row's unit (three cells print "4.5" / "45" in "g" rows). A
 *     number in ANOTHER unit is a SOURCE_ERRORS column, left out by name and never corrected; anything else throws.
 *     addedSugarG is null (not printed). A column whose every value is blank is left out by name (BLANK_COLUMNS).
 *  P5 Serving. Each column prints "1 slice | N slices per pizza" or "1 serving (Gg) | N servings per pizza": the panel is
 *     ONE N-th of a whole pizza, so the variant carries `serving=1/N pizza` (the Domino's shape of s481 SLICE-VS-PIE: a
 *     line that names the pizza bills N x the row, a line that names a slice falls through). servingG is the printed
 *     grams, else null. A serving with no "per pizza" count is left out by name (LEFT_OUT, never a guessed count).
 *  P6 Names, variants, keys. The name is the printed heading, marks removed. Variant keys, alphabetical: `crust=` from
 *     CRUSTS (absent when the Crust Type header is the pizza's own name: the Epic Stuffed specials), `serving=1/N pizza`,
 *     `size=` from SIZES (absent for "N/A"; Extra Large is `xl`, the Domino's word). Key "papa-johns-" + slugify(name)
 *     + "-" + slugify(crust) + "-" + slugify(size), each part only when present. Two columns with one key throw.
 *  P7 Left out, by the page's own words, each checked so a stale entry throws: a heading ending "(No longer available)"
 *     (any case; 7 on 2026-12-06), and LEFT_OUT by name: the two Canadian pizzas (a "(Canada)" heading or a description
 *     saying "Canada only": any other pizza that says so throws), the Heart Shaped Pizza (its serving is "1 Slice" with no
 *     per-pizza count and it "Comes unsliced"), and the Pan Crust Pizza (its two tables print different sizes, 14" and
 *     Large, and its description says "Only available in medium"). No catering, family or party pizza is printed.
 *  P8 No printed date anywhere on the page: sourceDate and generatedAt are null; freshness reads the fetch date.
 *  P9 Spot checks, FULL slice panel, typed by hand from the prep seat's OWN read of the page (Python's html.parser and
 *     its own rules, never this parser). They prove the PARSE, not the chain's numbers.
 * D3 (attribution): nothing here is a source mark; chain rows carry none. No availability is set: the page marks no
 * current pizza limited or regional. Nothing imports the menu file.
 */
import type { ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { cellText, panelOf, slugify } from '../lib/text';

const PAGE_URL = 'https://www.papajohns.com/company/nutritional-details/index.html';
const TITLE = 'Nutritional Details';
const SERVING_TABLE = 'Serving Size Information';
const FACTS_TABLE = 'Nutritional Facts Information';
export const LABELS: Record<string, keyof Panel | null> = {
  'Total Calories': 'kcal', 'Calories from Fat': null, 'Total Fat': 'fatG', 'Saturated Fat': 'satFatG', 'Saturated Fat (g)': 'satFatG',
  'Trans Fat': 'transFatG', Cholesterol: 'cholesterolMg', Sodium: 'sodiumMg', 'Total Carbohydrate': 'carbsG',
  'Dietary Fiber': 'fiberG', Sugars: 'sugarG', Protein: 'proteinG',
};
const UNIT: Record<keyof Panel, string> = {
  kcal: '', proteinG: 'g', carbsG: 'g', fatG: 'g', satFatG: 'g', transFatG: 'g', cholesterolMg: 'mg', sodiumMg: 'mg',
  fiberG: 'g', sugarG: 'g', addedSugarG: 'g',
};
export const CRUSTS: Record<string, string> = {
  'Original Crust': 'original', 'Epic Stuffed Crust': 'epic stuffed', 'Thin Crust': 'thin', 'Thin Crust Pizza': 'thin',
  'Gluten Free': 'gluten free', 'Pan Crust': 'pan',
};
export const SIZES: Record<string, string | null> = {
  'Pizza for One': 'pizza for one', Small: 'small', Medium: 'medium', Large: 'large', 'Extra Large': 'xl', 'N/A': null,
};
const SIZE_ROWS = new Set(['Pizza Size', 'Crust Size']);
/** P7: left out by name, with the reason the page prints. */
export const LEFT_OUT: Record<string, 'canada' | 'no-per-pizza' | 'size-conflict'> = {
  'Butter Chicken': 'canada',
  'Pizza My Heart (Canada)': 'canada',
  'Heart Shaped Pizza': 'no-per-pizza',
  'Pan Crust Pizza': 'size-conflict',
};
const DISCONTINUED = /\(no longer available\)$/i;
/** P4: a column with a number printed in another unit, left out (never corrected). "<pizza>|<crust header>". */
export const SOURCE_ERRORS: Record<string, string> = {
  'Fiery Buffalo Chicken|Epic Stuffed Crust': 'its Total Carbohydrate is printed "40mg"',
};
/** P4: a column whose every value is blank. */
export const BLANK_COLUMNS = new Set(['Pepperoni, Sausage & Six Cheese|Gluten Free']);

type Cell = { text: string; span: number };
type Table = { label: string; rows: Cell[][] };
export type Section = { name: string; desc: string; tables: Table[] };
export type Column = { crust: string; size: string | null; serving: string; values: Record<string, string> };

const clean = (s: string): string => s.replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();

/** P1-P2: every heading's name, description and tables, as printed. */
export function readSections(html: string): Section[] {
  const parts = html.split('<h5 class="h3">').slice(1);
  if (parts.length === 0) throw new Error('papa-johns-us: no <h5 class="h3"> heading');
  return parts.map((part) => {
    const end = part.indexOf('</h5>');
    if (end < 0) throw new Error('papa-johns-us: a heading is not closed');
    const name = cellText(part.slice(0, end));
    const desc = cellText(/<p[^>]*>([\s\S]*?)<\/p>/.exec(part.slice(end))?.[1] ?? '');
    const tables = [...part.matchAll(/<table aria-label="([^"]+)">([\s\S]*?)<\/table>/g)].map((m) => ({
      label: m[1],
      rows: m[2].split(/<tr[^>]*>/).slice(1).map((tr) => [...tr.matchAll(/<(th|td)([^>]*)>([\s\S]*?)<\/\1>/g)].map((c) => ({
        text: cellText(c[3].replace(/<br\s*\/?>/gi, ' | ')).replace(/\s*\|\s*/g, ' | '),
        span: Number(/colspan="(\d+)"/.exec(c[2])?.[1] ?? 1),
      }))).filter((r) => r.length > 0),
    }));
    return { name, desc, tables };
  });
}

/** P3: the columns a table's header rows print: crusts expanded by colspan, one size per column (or none). */
function headerOf(t: Table, where: string): { crusts: string[]; sizes: (string | null)[] } {
  const crustRow = t.rows.find((r) => r[0].text === 'Crust Type');
  const sizeRow = t.rows.find((r) => SIZE_ROWS.has(r[0].text));
  const crusts = crustRow ? crustRow.slice(1).flatMap((c) => Array<string>(crustRow.length > 2 ? c.span : 1).fill(c.text)) : [];
  const sizes = sizeRow ? sizeRow.slice(1).map((c) => c.text) : crusts.map(() => null);
  if (sizes.length !== crusts.length) throw new Error(`papa-johns-us: ${where} prints ${crusts.length} crusts and ${sizes.length} sizes`);
  return { crusts, sizes };
}

/** P2-P4: one pizza's columns, or the reason the page itself gives for leaving it out. */
export function columnsOf(s: Section): Column[] | 'canada' | 'no-per-pizza' | 'size-conflict' {
  const serv = s.tables.filter((t) => t.label === SERVING_TABLE);
  const facts = s.tables.filter((t) => t.label === FACTS_TABLE);
  if (serv.length !== 1 || facts.length !== 1 || s.tables.length !== 2) throw new Error(`papa-johns-us: ${s.name} has ${s.tables.length} tables`);
  if (/\(Canada\)|Canada only/.test(`${s.name} ${s.desc}`)) return 'canada';
  for (const r of serv[0].rows) if (!['Crust Type', 'Serving Size', ...SIZE_ROWS].includes(r[0].text)) throw new Error(`papa-johns-us: ${s.name} serving row "${r[0].text}"`);
  const servings = serv[0].rows.find((r) => r[0].text === 'Serving Size')?.slice(1).map((c) => c.text) ?? [];
  if (servings.length === 0) throw new Error(`papa-johns-us: ${s.name} prints no serving`);
  if (servings.some((v) => !/ per pizza$/.test(v))) return 'no-per-pizza';
  const f = headerOf(facts[0], `${s.name} nutrition`);
  const sv = serv[0].rows.some((r) => r[0].text === 'Crust Type') ? headerOf(serv[0], `${s.name} serving`) : f;
  if (sv.sizes.length === 1 && f.sizes.length === 1 && sv.sizes[0] !== f.sizes[0]) return 'size-conflict';
  if (sv.crusts.join('|') !== f.crusts.join('|') || sv.sizes.join('|') !== f.sizes.join('|')) throw new Error(`papa-johns-us: ${s.name}: the two tables print different columns`);
  if (servings.length !== f.crusts.length) throw new Error(`papa-johns-us: ${s.name} prints ${servings.length} servings for ${f.crusts.length} columns`);
  const cols: Column[] = f.crusts.map((crust, i) => ({ crust, size: f.sizes[i], serving: servings[i], values: {} }));
  for (const r of facts[0].rows) {
    const label = r[0].text;
    if (label === 'Crust Type' || SIZE_ROWS.has(label)) continue;
    if (!(label in LABELS)) throw new Error(`papa-johns-us: ${s.name} row label "${label}"`);
    if (r.length - 1 !== cols.length) throw new Error(`papa-johns-us: ${s.name} "${label}" has ${r.length - 1} cells for ${cols.length} columns`);
    r.slice(1).forEach((c, i) => { cols[i].values[label] = c.text; });
  }
  return cols;
}

/** P4: a printed cell in its row's unit -> a number; blank -> null; another unit -> 'unit'. */
export function cellNumber(raw: string, unit: string): number | null | 'unit' {
  if (raw === '') return null;
  const m = /^(\d+(?:\.\d+)?)([a-z]*)$/.exec(raw);
  if (!m) throw new Error(`papa-johns-us: cell "${raw}" is not a number`);
  if (m[2] !== '' && m[2] !== unit) return 'unit';
  return Number(m[1]);
}

/** P5: "1 slice | 8 slices per pizza" -> { n: 8, grams: null }; "1 serving (93g) | 8 servings per pizza" -> { n: 8, grams: 93 }. */
export function servingOf(s: string): { n: number; grams: number | null } {
  const m = /^1 (?:slice|serving(?: \((\d+(?:\.\d+)?)g\))?) \| (\d+) (?:slices|servings) per pizza$/i.exec(s);
  if (!m) throw new Error(`papa-johns-us: serving "${s}"`);
  return { n: Number(m[2]), grams: m[1] ? Number(m[1]) : null };
}

export function parsePage(html: string): { items: ChainItem[]; left: Record<string, string[]> } {
  const sections = readSections(html);
  const left: Record<string, string[]> = { discontinued: [], canada: [], 'no-per-pizza': [], 'size-conflict': [], 'blank-column': [], 'unit-error': [] };
  const items = new Map<string, ChainItem>();
  for (const s of sections) {
    if (s.tables.length === 0) {
      if (s.name !== TITLE) throw new Error(`papa-johns-us: heading "${s.name}" has no table`);
      continue;
    }
    if (DISCONTINUED.test(s.name)) { left.discontinued.push(s.name); continue; }
    const cols = columnsOf(s);
    if (typeof cols === 'string') {
      if (LEFT_OUT[s.name] !== cols) throw new Error(`papa-johns-us: ${s.name} reads "${cols}" but LEFT_OUT says "${LEFT_OUT[s.name] ?? 'keep'}"`);
      left[cols].push(s.name);
      continue;
    }
    if (s.name in LEFT_OUT) throw new Error(`papa-johns-us: LEFT_OUT "${s.name}" no longer reads ${LEFT_OUT[s.name]}`);
    const name = clean(s.name);
    for (const col of cols) {
      const id = `${s.name}|${col.crust}`;
      const values: Partial<Panel> = {};
      let unitError = false;
      for (const [label, raw] of Object.entries(col.values)) {
        const field = LABELS[label];
        if (!field) continue;
        const v = cellNumber(raw, UNIT[field]);
        if (v === 'unit') unitError = true;
        else values[field] = v;
      }
      if (unitError) {
        if (!(id in SOURCE_ERRORS)) throw new Error(`papa-johns-us: ${id} prints a number in another unit`);
        left['unit-error'].push(id);
        continue;
      }
      if (id in SOURCE_ERRORS) throw new Error(`papa-johns-us: SOURCE_ERRORS ${id} no longer prints another unit`);
      if (Object.values(values).every((v) => v == null)) {
        if (!BLANK_COLUMNS.has(id)) throw new Error(`papa-johns-us: ${id} is blank`);
        left['blank-column'].push(id);
        continue;
      }
      if (BLANK_COLUMNS.has(id)) throw new Error(`papa-johns-us: BLANK_COLUMNS ${id} is no longer blank`);
      if (values.kcal == null) throw new Error(`papa-johns-us: ${id} prints no calories`);
      const crust = col.crust === s.name ? null : CRUSTS[col.crust];
      if (crust === undefined) throw new Error(`papa-johns-us: ${id}: unknown crust "${col.crust}"`);
      if (col.size !== null && !(col.size in SIZES)) throw new Error(`papa-johns-us: ${id}: unknown size "${col.size}"`);
      const size = col.size === null ? null : SIZES[col.size];
      const { n, grams } = servingOf(col.serving);
      const variant = [crust ? `crust=${crust}` : null, `serving=1/${n} pizza`, size ? `size=${size}` : null].filter(Boolean).join(';');
      const key = ['papa-johns', slugify(name), ...(crust ? [slugify(crust)] : []), ...(size ? [slugify(size)] : [])].join('-');
      if (items.has(key)) throw new Error(`papa-johns-us: two columns make ${key}`);
      items.set(key, { key, name, aliases: [], variant, servingG: grams, panel: panelOf(values), sourceId: 'nutrition', parts: [] });
    }
  }
  for (const [n, why] of Object.entries(LEFT_OUT)) if (!left[why].includes(n)) throw new Error(`papa-johns-us: LEFT_OUT "${n}" is not on the page`);
  for (const id of Object.keys(SOURCE_ERRORS)) if (!left['unit-error'].includes(id)) throw new Error(`papa-johns-us: SOURCE_ERRORS ${id} is not on the page`);
  for (const id of BLANK_COLUMNS) if (!left['blank-column'].includes(id)) throw new Error(`papa-johns-us: BLANK_COLUMNS ${id} is not on the page`);
  return { items: [...items.values()], left };
}

/** Typed by hand from the prep seat's own html.parser read of the page; see P9. A blank (not published) cell is null. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['cheese-pizza-original-medium', 'Cheese Pizza, Original Crust, Medium (1 slice of 8)', { kcal: 210, fatG: 7, satFatG: 3.5, transFatG: 0, cholesterolMg: 20, sodiumMg: 520, carbsG: 27, fiberG: 1, sugarG: 3, proteinG: 8 }],
  ['pepperoni-pizza-original-large', 'Pepperoni Pizza, Original Crust, Large (1 slice of 8)', { kcal: 320, fatG: 13, satFatG: 6, transFatG: 0, cholesterolMg: 30, sodiumMg: 810, carbsG: 38, fiberG: 2, sugarG: 5, proteinG: 12 }],
  ['ultimate-pepperoni-original-small', 'Ultimate Pepperoni, Original Crust, Small (1 slice of 6; its saturated fat printed "4.5" with no unit)', { kcal: 240, fatG: 10, satFatG: 4.5, transFatG: 0, cholesterolMg: 25, sodiumMg: 600, carbsG: 26, fiberG: 1, sugarG: 3, proteinG: 9 }],
  ['the-works-pan', 'The Works, Pan Crust (1 slice of 8)', { kcal: 290, fatG: 16, satFatG: 6, transFatG: 0, cholesterolMg: 30, sodiumMg: 780, carbsG: 25, fiberG: 0, sugarG: 2, proteinG: 14 }],
  ['super-hawaiian-gluten-free', 'Super Hawaiian, Gluten Free (1 slice of 8)', { kcal: 170, fatG: 8, satFatG: 4, transFatG: 0, cholesterolMg: 25, sodiumMg: 450, carbsG: 17, fiberG: 1, sugarG: 3, proteinG: 8 }],
  ['shaq-a-roni-original-large', 'Shaq-a-Roni, Original Crust, Large (1 slice of 8)', { kcal: 390, fatG: 18, satFatG: 8, transFatG: 0, cholesterolMg: 5, sodiumMg: 1010, carbsG: 39, fiberG: 2, sugarG: 5, proteinG: 15 }],
  ['jack-o-lantern-pizza-thin', "Jack O' Lantern Pizza, Thin Crust Pizza (1 serving of 93 g, 8 per pizza)", { kcal: 240, fatG: 14, satFatG: 5, transFatG: 0, cholesterolMg: 30, sodiumMg: 580, carbsG: 20, fiberG: 1, sugarG: 2, proteinG: 9 }],
  ['fresh-spinach-and-tomato-alfredo-thin', 'Fresh Spinach & Tomato Alfredo, Thin Crust (1 slice of 8; its sodium cell is blank)', { kcal: 210, fatG: 11, satFatG: 4, transFatG: 0, cholesterolMg: 25, carbsG: 21, fiberG: 1, sugarG: 3, proteinG: 8 }],
];

const adapter: ChainAdapter = {
  chain: 'papa-johns-us',
  chainName: "Papa John's",
  country: 'US',
  route: 'html-table',
  sources: [{ id: 'nutrition', kind: 'html-table', url: PAGE_URL, landingUrl: 'https://papajohns.com/company/nutrition-allergen-information.html', file: 'papa-johns-us.html' }],
  parse(bodies) {
    return { items: parsePage(bodies.nutrition ?? '').items, components: [] };
  },
  spotChecks: SPOT.map(([k, row, values]) => ({
    id: `${k}-page`, itemKey: `papa-johns-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf(values), observedAt: '2026-12-06',
    where: `${PAGE_URL}, ${row}, typed by hand from the prep seat's own html.parser read of the page on 2026-12-06: a PARSE check, not a second source`,
  })),
};

export default adapter;
