/**
 * The Cheesecake Factory (US), ITEMS with the published panel plus five small component catalogues: the chain's own
 * 10-page "Nutritional Guide" PDF (PDF title "TCF Nutritional Guide Summer 2026", printed edition "Nutritional Guide 8.26"),
 * served at CHEESECAKE_PDF_URL, the target of the 302 that https://www.thecheesecakefactory.com/nutrition answers (s481
 * seat-chains9, 2026-12-06). The PDF is read by `scripts/chains/pdf-text.ts` into a text-layout TSV, this adapter's only
 * source body; its raw directory keeps the PDF, the TSV and a fetch.json whose sha256 is the TSV's (the PDF's own sha256 is
 * on the TSV's first line). Never run fetch-sources.ts for this chain: it would save the PDF's bytes under the TSV's name
 * (and the header check throws). Modelled on popeyes-us.ts (rotated headers, items) and dominos-us.ts (components).
 *
 * Rules this adapter applies (s481 row CHAINS-9, 2026-12-06):
 *  C1 The TSV's first two lines are the pdf-text v1 header, PAGES pages. Every run sits on TABLE_PAGES (pages 1 and 10,
 *     the covers, carry no text). On every table page the rotated runs, in x order, are exactly HEADER, else throw.
 *  C2 FURNITURE is dropped before anything is read: the unrotated runs above the column labels (page 2's title and its
 *     eight-line disclaimer, INTRO, and nothing else), the footer runs below FOOTER_MAX_Y (FOOTER), the page number (the
 *     run "1" at y PAGE_NO_Y, exactly one per table page), runs that are only a ® or ™ mark (they sit 1-5 pt off their
 *     row), and the edition run "Nutritional Guide M.YY" (C13).
 *  C3 Runs within ROW_DY of a line's first run are one line. Runs left of NAME_MAX_X are the name (joined by spaces, ® and
 *     ™ dropped); runs right of it are values. A line with no values is a heading, which must be the next of HEADINGS (the
 *     guide's 74 headings in printed order, so a reshuffled guide throws), or one of SUBHEADINGS (a combo's or a specials
 *     card's caption, which changes nothing), else throw. A line whose one value is a range ("310-390") and whose name is
 *     in RANGE_ROWS is left out (no number was published). Any other line has 11 or 12 plain numbers, each sitting
 *     nearest (by centre) the label of its own column, else throw: Calories .. Protein, then "Cals (Per Srv.)".
 *  C4 Fat Calories is read (a plain number) but the schema has no field for it; addedSugarG is null (not published);
 *     servingG null (no weights printed). A published 0 is 0.
 *  C5 Names: a trailing " - Serves a[-b]" leaves the name and then the 12th column must be kcal / b within PER_SERVING_TOL
 *     (it is the panel per guest, rounded; the item keeps the whole dish as printed, and the printed count as variant
 *     serves=a[-b], kept out of the key, so the reader can tell a shareable from a plate, s481 SHARE-PLATTER). A 12th column with no "Serves" (the
 *     two "Small Thai Lettuce Wraps" rows) is read and not checked; "Serves" without a 12th column throws. "*" (the guide's
 *     raw-fish mark; its legend is not in the text) leaves the name.
 *  C6 REGIONAL: a row whose name holds a region code in parentheses (REGION: "(HI)", "(PR)", "(UT)", "(NC)", "(TX & OK)",
 *     "(ABQ)", "(SUB)", "(MDR)", "(Queens/Philly)") and every row of REGIONAL_SECTIONS is a state- or city-only version
 *     and is left out; the national row beside it is kept.
 *  C7 SOURCE_ERRORS: printed rows that fail 4/4/9 outside the alcohol rows are left out, never fixed; a listed row that
 *     no longer fails throws, so a person re-includes it.
 *  C8 Menus. Every heading from the first "GLUTEN FREE " heading to the end is the gluten-free menu: variant
 *     diet=gluten free (the heading read without that prefix decides the rest). LUNCH* headings: menu=lunch; KIDS' MENU:
 *     menu=kids; HAPPY HOUR MENU and SELECTED WELL DRINKS: menu=happy hour; APPETIZER SALADS: portion=appetizer (the GF
 *     menu prints a smaller Caesar beside the full one). The main menu (incl. SKINNYLICIOUS and SPECIALS CARD) has no
 *     variant.
 *  C9 Components (one portion per printed row; key "cheesecake-factory-" + slugify(name); label below, + ", gluten free"
 *     in the gluten-free menu; grams null): ADDITIONS "salad addition"; SALAD DRESSINGS & CONDIMENTS (Per Tbl.) "1 tbsp";
 *     in FACTORY CREATE AN OMELETTE the OMELETTE_FILLINGS, which must follow "Plain Omelette" in that order (the omelettes
 *     after them are items) "omelette filling"; in GLAMBURGERS the BURGER_SIDES (the burger panels exclude them) "burger
 *     side"; in the two cheesecake headings the CHEESECAKE_ADD_ONS "cheesecake add-on". Two rows on one portion: equal
 *     panels fold, different ones throw.
 *  C10 In CHEESECAKES and CHEESECAKES AND DESSERTS an item whose name lacks "Cheesecake" gets " Cheesecake" (the heading
 *     names it: "Original" is the Original Cheesecake). A cheesecake panel is ONE SLICE as served: the guide prints no
 *     fraction of a cake, so no `serving=` is invented (#819's `serving=1/N pizza` is for a printed fraction only); the
 *     flatbread pizzas are printed whole and carry none either.
 *  C11 Alcohol: rows under ALCOHOL_SECTIONS, the "Well " spirits under SELECTED WELL DRINKS and HAPPY_HOUR_COCKTAILS under
 *     HAPPY HOUR MENU carry atwaterExempt 'alcohol' (ethanol is 7 kcal/g, outside P/C/F; the First Watch rule).
 *  C12 Items: key "cheesecake-factory-" + slugify(name) + "-" + slugify(each variant value), variant the canonical
 *     `diet=..;menu=..;portion=..`. A dish printed twice on one key (a combo's half sandwich, a SkinnyLicious repeat of an
 *     appetizer) folds when the 10 numbers agree, else throws.
 *  C13 sourceDate: the edition run "Nutritional Guide M.YY" printed exactly once ("8.26" -> 2026-08-01), else throw.
 *  C14 Spot checks, FULL label, typed from the prep seat's OWN read of the PDF (a standard-library Python read of its
 *     content streams, never pdf-text.ts or this parser): seven rows and one build (a slice of Original plus the Hot
 *     Fudge add-on, a sum the guide does not print). They prove the PARSE, not the chain's numbers.
 * D3 (attribution): nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainComponent, ChainItem, Panel } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'Calories (kcal)', 'Fat Calories (kcal)', 'Total Fat (g)', 'Saturated Fat (g)', 'Trans Fat (g)', 'Cholesterol (mg)', 'Sodium (mg)',
  'Total Carbs (g)', 'Fiber (g)', 'Sugars (g)', 'Protein (g)', 'Cals (Per Srv.)',
];
export const PAGES = 10;
export const TABLE_PAGES = [2, 3, 4, 5, 6, 7, 8, 9];
const TSV_HEAD = /^# pdf-text v1 sha256=[0-9a-f]{64} pages=(\d+) pdfjs=\S+\npage\ty\tx\tw\tr\ttext\n/;
const INTRO = new Set([
  'Nutritional Guide', 'While we’re committed to providing accurate nutritional',
  'information, because our recipes are prepared to order, there', 'may be differences between the actual nutritional content of',
  'your order and the nutritional values provided.', 'The values are derived from standardized recipes and serving sizes.',
  'We will do our best to accommodate special requests to', 'prepare your meal just the way you like it.',
  'Modifications may alter the nutritional values.',
]);
const FOOTER = new Set(['©2026 TCF Co. LLC', 'The Cheesecake Factory', 'is a registered trademark of TCF Co. LLC']);
const FOOTER_MAX_Y = 15;
const PAGE_NO_Y = '29.1';
const EDITION = /^Nutritional Guide (\d{1,2})\.(\d{2})$/;
const MARKS = /^[®™]+$/;
const ROW_DY = 0.5;
const NAME_MAX_X = 190;
const PER_SERVING_TOL = 5;
const NUM = /^\d+(\.\d+)?$/;
export const HEADINGS = [
  'ALL DAY BRUNCH COCKTAILS', 'SPECIALTY DRINKS', 'ISLAND FAVORITES (HI)', 'ZERO PROOF COCKTAILS', 'NON-ALCOHOLIC SPECIALTY SODAS',
  'MARGARITAS & MOJITOS', 'WHISKEY COCKTAILS', 'BEERS', 'SPARKLING WINE', 'WHITE WINE', 'RED WINE', 'SMALL PLATES & SNACKS', 'APPETIZERS',
  'SOUPS', 'FLATBREAD PIZZAS', 'GLAMBURGERS', 'SALADS', 'ADDITIONS', 'SALAD DRESSINGS & CONDIMENTS (Per Tbl.)', 'LUNCH SPECIALS',
  'LUNCH SOUP AND SALAD', 'LUNCH SALADS', 'LUNCH FLATBREAD PIZZA AND SALAD', 'LUNCH PASTA', 'LUNCH CHICKEN SPECIALS', 'LUNCH FAVORITES',
  'LUNCH SALMON', 'SANDWICHES', 'SPECIALTIES', 'PASTA', 'FISH & SEAFOOD', 'STEAKS & CHOPS', 'SIDE DISHES', 'EGGS & OMELETTES',
  'FACTORY CREATE AN OMELETTE', 'BREAKFAST ACCOMPANIMENTS', 'SATURDAY & SUNDAY BRUNCH', 'CHEESECAKES', 'CHEESECAKES AND DESSERTS',
  'SPECIALTY DESSERTS', 'ICE CREAM DELIGHTS', 'CREAMY MILKSHAKES', 'ICED & FROZEN DRINKS', 'HOT DRINKS & ESPRESSOS', 'BEVERAGES',
  'SPECIALS CARD', 'SKINNYLICIOUS COCKTAILS', 'SKINNYLICIOUS SMALL PLATES & APPETIZERS', 'SKINNYLICIOUS SALADS',
  'SKINNYLICIOUS BURGERS & SANDWICHES', 'SKINNYLICIOUS TACOS', 'SKINNYLICIOUS SPECIALTIES', 'KIDS’ MENU', 'HAPPY HOUR MENU',
  'SELECTED WELL DRINKS', 'GLUTEN FREE SMALL PLATES & SNACKS', 'GLUTEN FREE APPETIZERS', 'GLUTEN FREE APPETIZER SALADS',
  'GLUTEN FREE LUNCH SPECIALS', 'GLUTEN FREE GLAMBURGERS', 'GLUTEN FREE SPECIALTIES', 'GLUTEN FREE PASTA', 'GLUTEN FREE FISH & SEAFOOD',
  'GLUTEN FREE STEAKS & CHOPS', 'GLUTEN FREE SIDE DISHES', 'GLUTEN FREE SALADS', 'GLUTEN FREE EGGS & OMELETTES',
  'FACTORY CREATE AN OMELETTE', 'GLUTEN FREE SATURDAY & SUNDAY BRUNCH', 'GLUTEN FREE DESSERTS',
  'GLUTEN FREE SKINNYLICIOUS SMALL PLATES & APPETIZERS', 'GLUTEN FREE SKINNYLICIOUS SPECIALTIES', 'GLUTEN FREE KIDS’ MENU',
  'GLUTEN FREE HAPPY HOUR MENU',
];
const GF = 'GLUTEN FREE ';
export const SUBHEADINGS = new Set(['Renee’s Special', 'Lunch Soup and Salad', 'Bites', 'Bowls']);
export const RANGE_ROWS = new Set(['Cup of Soup']);
export const REGION = /\((HI|PR|UT|NC|TX & OK|ABQ|SUB|MDR|Queens\/ ?Philly)\)/;
export const REGIONAL_SECTIONS = new Set(['ISLAND FAVORITES (HI)']);
export const SOURCE_ERRORS = new Set(['Cherry-Licious Soda']);
export const ALCOHOL_SECTIONS = new Set(['ALL DAY BRUNCH COCKTAILS', 'SPECIALTY DRINKS', 'MARGARITAS & MOJITOS', 'WHISKEY COCKTAILS', 'BEERS',
  'SPARKLING WINE', 'WHITE WINE', 'RED WINE', 'SKINNYLICIOUS COCKTAILS']);
export const HAPPY_HOUR_COCKTAILS = new Set(['Margarita', 'Long Island Iced Tea', 'SkinnyLicious Long Island Iced Tea']);
export const OMELETTE_FILLINGS = ['Bacon', 'Ham', 'Cheddar Cheese', 'Jack Cheese', 'Swiss Cheese', 'Fontina Cheese', 'Avocado',
  'Roasted Peppers', 'Fresh Mushrooms', 'Asparagus', 'Spinach', 'Bell Peppers', 'Fresh Tomato', 'Red Onions', 'Green Onions'];
export const BURGER_SIDES = new Set(['French Fries', 'Green Salad', 'Sweet Potato Fries']);
export const CHEESECAKE_ADD_ONS = new Set(['A La Mode', 'Hot Fudge']);
const CHEESECAKE_SECTIONS = new Set(['CHEESECAKES', 'CHEESECAKES AND DESSERTS']);

export type Run = { page: number; y: string; x: number; w: number; r: number; text: string };
export type GuideRow = { page: number; section: string; name: string; cells: number[] };
export type Guide = { rows: GuideRow[]; dates: string[]; ranges: string[] };

const clean = (s: string): string => s.replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();

export function readRuns(tsv: string): Run[] {
  const head = TSV_HEAD.exec(tsv);
  if (!head) throw new Error('cheesecake-factory-us: the body is not a pdf-text v1 TSV');
  if (Number(head[1]) !== PAGES) throw new Error(`cheesecake-factory-us: the guide has ${head[1]} pages, not ${PAGES}`);
  const lines = tsv.split('\n').slice(2);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    const f = line.split('\t');
    if (f.length !== 6) throw new Error(`cheesecake-factory-us: a TSV line with ${f.length} fields: "${line}"`);
    return { page: Number(f[0]), y: f[1], x: Number(f[2]), w: Number(f[3]), r: Number(f[4]), text: f[5] };
  });
}

/** C1-C3: every row with its heading, the edition dates (C13) and the range rows left out. */
export function readGuide(tsv: string): Guide {
  const runs = readRuns(tsv);
  const rows: GuideRow[] = [];
  const dates: string[] = [];
  const ranges: string[] = [];
  let heading = 0;
  let section = '';
  for (const r of runs) if (!TABLE_PAGES.includes(r.page)) throw new Error(`cheesecake-factory-us: text on page ${r.page}, not a table page`);
  for (const page of TABLE_PAGES) {
    const onPage = runs.filter((r) => r.page === page);
    const labels = onPage.filter((r) => r.r === 1).sort((a, b) => a.x - b.x);
    if (labels.map((r) => r.text).join('|') !== HEADER.join('|')) throw new Error(`cheesecake-factory-us: page ${page} column labels are not HEADER`);
    const top = Math.min(...labels.map((r) => Number(r.y)));
    const body: Run[] = [];
    let pageNo = 0;
    for (const r of onPage) {
      if (r.r === 1 || MARKS.test(r.text)) continue;
      const y = Number(r.y);
      if (y > top) {
        if (!INTRO.has(r.text)) throw new Error(`cheesecake-factory-us: "${r.text}" above the column labels on page ${page}`);
        continue;
      }
      if (y < FOOTER_MAX_Y) {
        if (!FOOTER.has(r.text)) throw new Error(`cheesecake-factory-us: footer run "${r.text}" on page ${page}`);
        continue;
      }
      if (r.text === '1' && r.y === PAGE_NO_Y) { pageNo += 1; continue; }
      const ed = EDITION.exec(r.text);
      if (ed) { dates.push(`20${ed[2]}-${ed[1].padStart(2, '0')}-01`); continue; }
      body.push(r);
    }
    if (pageNo !== 1) throw new Error(`cheesecake-factory-us: page ${page} has ${pageNo} page-number runs, not 1`);
    const lines: Run[][] = [];
    for (const r of body) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(Number(last[0].y) - Number(r.y)) <= ROW_DY) last.push(r);
      else lines.push([r]);
    }
    for (const line of lines) {
      const cells = [...line].sort((a, b) => a.x - b.x);
      const name = clean(cells.filter((c) => c.x < NAME_MAX_X).map((c) => c.text).join(' '));
      const values = cells.filter((c) => c.x >= NAME_MAX_X);
      if (values.length === 0) {
        if (name === HEADINGS[heading]) {
          section = name;
          heading += 1;
        } else if (!SUBHEADINGS.has(name)) {
          throw new Error(`cheesecake-factory-us: "${name}" on page ${page} is neither the next heading "${HEADINGS[heading]}" nor a sub-heading`);
        }
        continue;
      }
      if (values.length === 1 && /^\d+-\d+$/.test(values[0].text) && RANGE_ROWS.has(name)) { ranges.push(name); continue; }
      if (!section) throw new Error(`cheesecake-factory-us: row "${name}" before any heading`);
      if (!name || (values.length !== 11 && values.length !== 12)) throw new Error(`cheesecake-factory-us: row "${name}" (page ${page}) has ${values.length} values`);
      const nums = values.map((c, i) => {
        if (!NUM.test(c.text)) throw new Error(`cheesecake-factory-us: row "${name}" value "${c.text}" is not a plain number`);
        const centre = c.x + c.w / 2;
        const nearest = labels.reduce((best, l, j) => (Math.abs(l.x - centre) < Math.abs(labels[best].x - centre) ? j : best), 0);
        if (nearest !== i) throw new Error(`cheesecake-factory-us: row "${name}" value "${c.text}" sits under "${HEADER[nearest]}", not "${HEADER[i]}"`);
        return Number(c.text);
      });
      rows.push({ page, section, name, cells: nums });
    }
  }
  if (heading !== HEADINGS.length) throw new Error(`cheesecake-factory-us: read ${heading} of ${HEADINGS.length} headings`);
  return { rows, dates, ranges };
}

/** C4: the 10 published fields; Fat Calories (cells[1]) and the per-serving column are not stored. */
function panelOfRow(c: number[]): Panel {
  return panelOf({
    kcal: c[0], fatG: c[2], satFatG: c[3], transFatG: c[4], cholesterolMg: c[5], sodiumMg: c[6], carbsG: c[7], fiberG: c[8], sugarG: c[9], proteinG: c[10],
  });
}

const atwaterFails = (p: Panel): boolean => {
  const kcal = p.kcal ?? 0;
  return kcal >= 20 && Math.abs(kcal - (4 * (p.proteinG ?? 0) + 4 * (p.carbsG ?? 0) + 9 * (p.fatG ?? 0))) > Math.max(20, 0.15 * kcal);
};
const samePanel = (a: Panel, b: Panel): boolean => JSON.stringify(a) === JSON.stringify(b);

export type Disposition = { items: ChainItem[]; components: ChainComponent[]; left: Record<string, string[]>; folded: number };

/** C5-C12 over the rows. */
export function dispose(guide: Guide): Disposition {
  const items = new Map<string, ChainItem>();
  const components = new Map<string, ChainComponent>();
  const left: Record<string, string[]> = { range: [...guide.ranges] };
  const leave = (why: string, name: string) => {
    left[why] = [...(left[why] ?? []), name];
  };
  let folded = 0;
  let prev = '';
  let lastSection = '';
  let gf = false;
  for (const r of guide.rows) {
    if (r.section !== lastSection) {
      lastSection = r.section;
      prev = '';
      if (r.section.startsWith(GF)) gf = true;
    }
    let name = r.name;
    const serves = / - Serves (\d+)(?:-(\d+))?$/.exec(name);
    if (serves) {
      if (r.cells.length !== 12) throw new Error(`cheesecake-factory-us: "${name}" prints Serves but no per-serving column`);
      const n = Number(serves[2] ?? serves[1]);
      if (Math.abs(r.cells[11] - r.cells[0] / n) > PER_SERVING_TOL) throw new Error(`cheesecake-factory-us: "${name}" per serving ${r.cells[11]} is not ${r.cells[0]} / ${n}`);
      name = name.slice(0, serves.index);
    }
    const servesVariant = serves ? `serves=${serves[1]}${serves[2] ? `-${serves[2]}` : ''}` : null;
    name = name.replace(/\*/g, '').trim();
    const base = r.section.startsWith(GF) ? r.section.slice(GF.length) : r.section;
    if (REGIONAL_SECTIONS.has(r.section)) { leave('regional-section', name); continue; }
    if (REGION.test(name)) { leave('regional', name); continue; }
    const panel = panelOfRow(r.cells);
    if (SOURCE_ERRORS.has(name)) {
      if (!atwaterFails(panel)) throw new Error(`cheesecake-factory-us: source error "${name}" now passes 4/4/9: re-include it`);
      leave('source-error', name);
      continue;
    }
    const variant: string[] = [];
    if (gf) variant.push('diet=gluten free');
    if (base.startsWith('LUNCH')) variant.push('menu=lunch');
    else if (base === 'KIDS’ MENU') variant.push('menu=kids');
    else if (base === 'HAPPY HOUR MENU' || base === 'SELECTED WELL DRINKS') variant.push('menu=happy hour');
    if (base === 'APPETIZER SALADS') variant.push('portion=appetizer');
    const keyVariant = [...variant];
    if (servesVariant) variant.push(servesVariant);
    let label: string | null = null;
    if (base === 'ADDITIONS') label = 'salad addition';
    else if (base === 'SALAD DRESSINGS & CONDIMENTS (Per Tbl.)') label = '1 tbsp';
    else if (base === 'FACTORY CREATE AN OMELETTE' && OMELETTE_FILLINGS.includes(name)) {
      const before = ['Plain Omelette', ...OMELETTE_FILLINGS][OMELETTE_FILLINGS.indexOf(name)];
      if (prev !== before) throw new Error(`cheesecake-factory-us: omelette filling "${name}" follows "${prev}", not "${before}"`);
      label = 'omelette filling';
    } else if (base === 'GLAMBURGERS' && BURGER_SIDES.has(name)) label = 'burger side';
    else if (CHEESECAKE_SECTIONS.has(base) && CHEESECAKE_ADD_ONS.has(name)) label = 'cheesecake add-on';
    prev = name;
    if (CHEESECAKE_SECTIONS.has(base) && label === null && !/cheesecake/i.test(name)) name = `${name} Cheesecake`;
    const alcohol = ALCOHOL_SECTIONS.has(base) || (base === 'SELECTED WELL DRINKS' && name.startsWith('Well '))
      || (base === 'HAPPY HOUR MENU' && HAPPY_HOUR_COCKTAILS.has(name));
    if (label !== null) {
      if (gf) label += ', gluten free';
      const key = `cheesecake-factory-${slugify(name)}`;
      const c = components.get(key) ?? { key, name, removalKeys: [], portions: [] };
      components.set(key, c);
      const twin = c.portions.find((p) => p.label === label);
      if (twin) {
        if (!samePanel(twin.panel, panel)) throw new Error(`cheesecake-factory-us: component ${key} portion "${label}" comes from two different rows`);
        folded += 1;
        continue;
      }
      c.portions.push({ label, grams: null, panel, sourceId: 'nutrition' });
      continue;
    }
    const key = ['cheesecake-factory', slugify(name), ...keyVariant.map((v) => slugify(v.split('=')[1]))].join('-');
    const it: ChainItem = { key, name, aliases: [], variant: variant.length > 0 ? variant.join(';') : null, servingG: null, panel, sourceId: 'nutrition', parts: [] };
    if (alcohol) it.atwaterExempt = 'alcohol';
    const twin = items.get(key);
    if (twin) {
      if (!samePanel(twin.panel, panel) || twin.name !== name || twin.atwaterExempt !== it.atwaterExempt) {
        throw new Error(`cheesecake-factory-us: item ${key} comes from two different rows`);
      }
      folded += 1;
      continue;
    }
    items.set(key, it);
  }
  return { items: [...items.values()], components: [...components.values()], left, folded };
}

/** Typed by hand from the prep seat's OWN read of the PDF (C14), every field named. */
const SPOT: [string, string, Partial<Panel>][] = [
  ['chicken-madeira', 'Chicken Madeira, SPECIALTIES, page 5', { kcal: 1300, fatG: 73, satFatG: 35, transFatG: 2, cholesterolMg: 415, sodiumMg: 2390, carbsG: 72, fiberG: 9, sugarG: 11, proteinG: 89 }],
  ['original-cheesecake', 'Original, CHEESECAKES, page 6', { kcal: 830, fatG: 59, satFatG: 37, transFatG: 2, cholesterolMg: 265, sodiumMg: 510, carbsG: 63, fiberG: 1, sugarG: 51, proteinG: 12 }],
  ['avocado-eggrolls', 'Avocado Eggrolls - Serves 2-4, APPETIZERS, page 3', { kcal: 930, fatG: 48, satFatG: 10, transFatG: 0, cholesterolMg: 15, sodiumMg: 1300, carbsG: 111, fiberG: 14, sugarG: 38, proteinG: 14 }],
  ['bang-bang-chicken-and-shrimp', 'Bang-Bang Chicken and Shrimp, SPECIALTIES, page 5', { kcal: 1370, fatG: 56, satFatG: 22, transFatG: 0, cholesterolMg: 235, sodiumMg: 1370, carbsG: 144, fiberG: 8, sugarG: 26, proteinG: 75 }],
  ['louisiana-chicken-pasta-lunch', 'Louisiana Chicken Pasta, LUNCH PASTA, page 4', { kcal: 1380, fatG: 80, satFatG: 43, transFatG: 2.5, cholesterolMg: 310, sodiumMg: 2790, carbsG: 113, fiberG: 7, sugarG: 11, proteinG: 53 }],
  ['kids-roadside-sliders-kids', 'Kids’ Roadside Sliders, KIDS’ MENU, page 8', { kcal: 360, fatG: 16, satFatG: 6, transFatG: 1, cholesterolMg: 60, sodiumMg: 750, carbsG: 30, fiberG: 0, sugarG: 6, proteinG: 22 }],
  ['caesar-salad-gluten-free-appetizer', 'Caesar Salad, GLUTEN FREE APPETIZER SALADS, page 8', { kcal: 720, fatG: 66, satFatG: 14, transFatG: 0, cholesterolMg: 50, sodiumMg: 930, carbsG: 19, fiberG: 7, sugarG: 9, proteinG: 12 }],
];
/** Original (page 6) + Hot Fudge (CHEESECAKES AND DESSERTS, page 6), field by field: a build the guide does not print. */
const ORIGINAL_HOT_FUDGE: Partial<Panel> = { kcal: 1110, fatG: 79, satFatG: 50, transFatG: 2, cholesterolMg: 305, sodiumMg: 530, carbsG: 90, fiberG: 4, sugarG: 70, proteinG: 15 };

export const CHEESECAKE_PDF_URL = 'https://www.thecheesecakefactory.com/media/631/download?inline=';
const WHERE = `${CHEESECAKE_PDF_URL}, typed by hand from the prep seat's own standard-library read of the PDF on 2026-12-06: a PARSE check, not a second source`;

const adapter: ChainAdapter = {
  chain: 'cheesecake-factory-us',
  chainName: 'Cheesecake Factory',
  country: 'US',
  route: 'pdf',
  sources: [{ id: 'nutrition', kind: 'pdf', url: CHEESECAKE_PDF_URL, landingUrl: 'https://www.thecheesecakefactory.com/nutrition', file: 'cheesecake-factory-us.tsv' }],
  sourceDate(_id, body) {
    const dates = readGuide(body).dates;
    if (dates.length !== 1) throw new Error(`cheesecake-factory-us: ${dates.length} edition runs, not 1`);
    return dates[0];
  },
  parse(bodies) {
    const d = dispose(readGuide(bodies.nutrition ?? ''));
    return { items: d.items, components: d.components };
  },
  spotChecks: [
    ...SPOT.map(([k, row, values]) => ({
      id: `${k}-guide`, itemKey: `cheesecake-factory-${k}`, removeComponentKeys: [], addParts: [],
      observed: panelOf(values), observedAt: '2026-12-06', where: `${WHERE}; the row ${row}`,
    })),
    {
      id: 'original-cheesecake-hot-fudge-sum', itemKey: 'cheesecake-factory-original-cheesecake', removeComponentKeys: [],
      addParts: [{ componentKey: 'cheesecake-factory-hot-fudge', portionLabel: 'cheesecake add-on', quantity: 1 }],
      observed: panelOf(ORIGINAL_HOT_FUDGE), observedAt: '2026-12-06',
      where: `${WHERE}; the rows Original (CHEESECAKES) and Hot Fudge (CHEESECAKES AND DESSERTS), page 6, summed field by field`,
    },
  ],
};

export default adapter;
