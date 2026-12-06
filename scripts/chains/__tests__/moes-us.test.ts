import * as fs from 'fs';
import * as path from 'path';
import moes, { DRINK_LABELS, HEADINGS, LABELS, LEGEND, PROTEIN_LABELS, UNITS, readChart } from '../adapters/moes-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';
import { spotCheckKcal, type ChainSnapshot } from '../../../src/lib/chains/snapshot';

// A small synthetic chart in the shape of pdf-text.ts's TSV of Moe's "Nutrition Chart" PDF (never a copy of the whole one).
// Cells: kcal, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein, each printed left-aligned under its label.
const run = (page: number, y: number, x: number, w: number, text: string, r = 0): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
const LABEL_X = [28.8, 194.9, 230.9, 256.8, 294.2, 341.5, 371.7, 400.5, 436.5, 482.9, 518.9];
const UNIT_X = [194.8, 230.8, 256.7, 294.2, 341.4, 371.7, 400.5, 436.5, 482.8, 518.8];
const head = (page: number, y: number): string[] => [
  ...LABELS.map((t, i) => run(page, y, LABEL_X[i], 20, t)),
  ...UNITS.map((t, i) => run(page, y - 12, UNIT_X[i], 15, t)),
];
const LEGEND_RUNS: [number, string][] = [[31.0, 'PROTEINS'], [81.0, 'SMALL:'], [81.0, 'SMALL:'], [103.1, 'TACOS, KIDS MEAL'], [167.9, 'MEDIUM:'], [167.9, 'MEDIUM:'],
  [195.0, 'BURRITO, BOWLS, SALADS, NACHOS, QUESADILLAS, STACKS'], [366.3, 'DOUBLE:'], [366.3, 'DOUBLE:'], [391.5, 'DOUBLE PROTEIN (PROTEIN CLAIM ITEMS)']];
const foot = (page: number): string[] => [...LEGEND_RUNS.map(([x, t]) => run(page, 53.6, x, 20, t)), run(page, 21.0, 557.7, 30, `PAGE ${page}`)];
// A row: the name at x 28, each cell starting 0.9 left of its column label (plus `shift`).
const row = (page: number, y: number, name: string, cells: string, shift = 0): string[] => [
  run(page, y, 28.0, 80, name),
  ...cells.split(' ').map((v, i) => run(page, y, LABEL_X[i + 1] - 0.9 + shift, 8, v)),
];
const line = (page: number, y: number, text: string): string => run(page, y, 28.0, 60, text);
const CHICKEN_SMALL = row(1, 617.4, 'Adobo Chicken, Small', '50 2 1 0 40 255 1 1 0 7');
const BEANS_JR = row(1, 128.2, 'Black Beans Jr. Ingredient portion/taco fresh', '30 0 0 0 0 120 6 2 0 2');
const PAGE1 = [
  ...head(1, 707.8),
  line(1, 681.2, 'TORTILLA CHIPS'),
  ...row(1, 668.7, 'Tortilla Chips, Side', '350 18 3 0 0 188 45 3 0 5'),
  line(1, 629.9, 'PROTEINS'),
  ...CHICKEN_SMALL, line(1, 609.4, '(Tacos, Kids)'),
  ...row(1, 596.9, 'Adobo Chicken, Medium', '100 5 2 0 80 510 1 1 0 14'),
  ...row(1, 584.4, 'Adobo Chicken, Double', '200 10 4 0 160 1020 2 2 0 28'),
  ...row(1, 447.1, 'Tofu, Medium', '110 7 1 0 0 260 2 1 1 9'),
  ...row(1, 434.6, 'Tofu, Large', '220 14 2 0 0 520 4 2 2 18'),
  line(1, 420.8, 'QUESO'),
  ...row(1, 358.4, 'Queso, Add-On, Small', '50 4 3 0 10 210 1 0 0 2'),
  line(1, 344.5, 'GUAC'),
  ...row(1, 332.0, 'Guac, Side', '110 10 2 0 0 460 7 5 1 2'),
  line(1, 268.2, 'SEASONED RICE'),
  ...row(1, 243.3, 'Seasoned Rice, Ingredient for Burrito', '150 3 0 0 0 339 27 0 0 3'),
  line(1, 204.5, 'CILANTRO LIME RICE'),
  ...row(1, 167.0, 'Cilantro Lime Rice, Cup and Burrito Bowl', '280 6 0 0 0 462 54 0 0 6'),
  line(1, 140.7, 'BLACK BEANS'),
  ...BEANS_JR, line(1, 120.2, 'free modifier'),
  ...row(1, 107.7, 'Black Beans, Ingredient portion for Burrito,', '60 0 0 0 0 240 12 3 0 3'), line(1, 99.7, 'Bowl, Nacho, Quesadilla, Stack'),
  ...row(1, 87.2, 'Black Beans, Cup', '120 0 0 0 0 480 24 6 0 6'),
  ...foot(1),
];
const PAGE2 = [
  ...head(2, 695.9),
  line(2, 669.3, 'PINTO BEANS'),
  ...row(2, 615.8, 'Pinto Beans, Cup', '120 0 0 0 0 400 24 6 0 6'),
  line(2, 589.5, 'FRESH INGREDIENTS'),
  ...row(2, 564.5, 'Roasted Corn Salsa', '80 3.5 0 0 0 250 9 2 3 1'),
  ...row(2, 527.1, 'Guac', '80 7 1 0 0 320 5 3 1 1'),
  ...row(2, 489.6, 'Onions, Diced', '10 0 0 0 0 0 3 0 1 0'),
  ...row(2, 439.7, 'Moe’s Sauce', '110 11 2 0 15 410 3 0 2 1'),
  ...row(2, 338.8, '12” Flour Tortilla', '310 8 3 0 0 320 51 1 1 8'),
  ...row(2, 288.8, 'Tortilla Chips', '140 7 1 0 0 75 18 1 0 2'),
  line(2, 225.1, 'DRINKS'),
  ...row(2, 212.6, 'Coca Cola Zero, Kids', '5 0 0 0 0 65 1 1 1 0'),
  ...row(2, 61.0, 'Coca-Cola, Large', '360 0 0 0 0 100 97 1 97 0'),
  ...foot(2),
];
const PAGE3 = [
  run(3, 695.3, 31.0, 500, 'OFFERINGS MAY VARY BY LOCATION. SERVING SIZES ARE APPROXIMATIONS ONLY.'),
  run(3, 635.3, 31.0, 500, 'ES. IF YOU HAVE A FOOD ALLERGY, PLEASE NOTIFY STAFF DIRECTLY BEFORE ORDERING. FOR MORE DETAILED ALLERGEN INFORMATION, PLEASE VISIT MOES.COM.'),
  run(3, 21.0, 557.7, 30, 'PAGE 3'),
];
const ALL = [...PAGE1, ...PAGE2, ...PAGE3];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=3 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = ALL): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => moes.parse({ nutrition: tsv(lines) });
const swap = (from: string[], to: string[]): string[] => ALL.flatMap((l) => (l === from[0] ? to : from.includes(l) ? [] : [l]));

describe('moes-us parse', () => {
  const { items, components } = parse();
  const by = new Map(components.map((c) => [c.key, c]));
  const labels = (key: string) => by.get(key)?.portions.map((p) => p.label);

  it('reads each cell into its panel field by the label it sits under; grams are null (the chart prints no weight); no items; no source date', () => {
    expect(by.get('moes-adobo-chicken')?.portions.find((p) => p.label === 'medium')).toEqual({
      label: 'medium', grams: null, sourceId: 'nutrition',
      panel: { kcal: 100, fatG: 5, satFatG: 2, transFatG: 0, cholesterolMg: 80, sodiumMg: 510, carbsG: 1, fiberG: 1, sugarG: 0, proteinG: 14, addedSugarG: null },
    });
    expect(by.get('moes-roasted-corn-salsa')?.portions[0].panel.fatG).toBe(3.5);
    expect(components.every((c) => c.portions.every((p) => p.grams === null) && c.removalKeys.length === 0)).toBe(true);
    expect(items).toEqual([]);
    expect(moes.sourceDate?.('nutrition', tsv())).toBeNull();
  });
  it('proteins and drinks: "<name>, <portion>"; the wrapped "(Tacos, Kids)" leaves the small label; Tofu\'s "Large" stays as printed; any other portion throws', () => {
    expect(labels('moes-adobo-chicken')).toEqual(['small', 'medium', 'double']);
    expect(labels('moes-tofu')).toEqual(['medium', 'large']);
    expect(labels('moes-coca-cola-zero')).toEqual(['kids']);
    expect(by.get('moes-coca-cola')).toMatchObject({ name: 'Coca-Cola', portions: [{ label: 'large', panel: { kcal: 360, sugarG: 97 } }] });
    expect([PROTEIN_LABELS, DRINK_LABELS]).toEqual([['small', 'medium', 'double', 'large'], ['kids', 'regular', 'large']]);
    expect(() => parse(swap(CHICKEN_SMALL, row(1, 617.4, 'Adobo Chicken, Triple', '50 2 1 0 40 255 1 1 0 7')))).toThrow(/PROTEINS row "Adobo Chicken, Triple \(Tacos, Kids\)" has the portion "triple \(tacos, kids\)"/);
    const zero = row(2, 212.6, 'Coca Cola Zero, Kids', '5 0 0 0 0 65 1 1 1 0');
    expect(() => parse(swap(zero, row(2, 212.6, 'Coca Cola Zero Kids', '5 0 0 0 0 65 1 1 1 0')))).toThrow(/DRINKS row "Coca Cola Zero Kids" is not "<name>, <portion>"/);
  });
  it('a one-component section: the label is the rest of the printed name in lowercase, wrapped lines joined; a row naming another food throws', () => {
    expect(labels('moes-black-beans')).toEqual(['jr. ingredient portion/taco fresh free modifier', 'ingredient portion for burrito, bowl, nacho, quesadilla, stack', 'cup']);
    expect(labels('moes-queso')).toEqual(['add-on, small']);
    expect(labels('moes-seasoned-rice')).toEqual(['ingredient for burrito']);
    expect(labels('moes-cilantro-lime-rice')).toEqual(['cup and burrito bowl']);
    expect(() => parse(swap(BEANS_JR, row(1, 128.2, 'Refried Beans, Cup', '30 0 0 0 0 120 6 2 0 2')))).toThrow(/BLACK BEANS row "Refried Beans, Cup free modifier" does not start with its component name/);
  });
  it('FRESH INGREDIENTS: the whole printed name is the component at "serving"; its Guac and Tortilla Chips join those components; the chart\'s characters stay', () => {
    expect(by.get('moes-onions-diced')).toMatchObject({ name: 'Onions, Diced', portions: [{ label: 'serving', panel: { kcal: 10 } }] });
    expect(labels('moes-guac')).toEqual(['side', 'serving']);
    expect(labels('moes-tortilla-chips')).toEqual(['side', 'serving']);
    expect(by.get('moes-moe-s-sauce')?.name).toBe('Moe’s Sauce');
    expect(by.get('moes-12-flour-tortilla')?.name).toBe('12” Flour Tortilla');
    expect(() => parse([...ALL, ...row(2, 200.0, 'Coca Cola Zero, Kids', '5 0 0 0 0 65 1 1 1 0')])).toThrow(/moes-coca-cola-zero portion "kids" comes from two rows/);
  });
  it('the column labels, the headings in order, the wrapped lines, the legend and "PAGE n" are not rows; any other words-only line throws', () => {
    expect(readChart(tsv()).map((r) => r.section).filter((s, i, a) => a.indexOf(s) === i)).toEqual(HEADINGS);
    expect(components).toHaveLength(15);
    expect(() => parse([...ALL, line(2, 400.0, 'LIMITED TIME')])).toThrow(/unknown row "LIMITED TIME" on page 2/);
    expect(() => parse(ALL.map((l) => (l === line(1, 609.4, '(Tacos, Kids)') ? line(1, 607.0, '(Tacos, Kids)') : l)))).toThrow(/unknown row "\(Tacos, Kids\)" on page 1/);
    expect(() => parse(ALL.map((l) => (l === line(2, 225.1, 'DRINKS') ? line(2, 225.1, 'QUESO') : l)))).toThrow(/heading "QUESO" out of order on page 2/);
    expect(() => parse(ALL.filter((l) => l !== line(2, 225.1, 'DRINKS')))).toThrow(/9 section headings, not 10/);
  });
  it('throws on a body that is not a pdf-text TSV, changed column labels, a rotated run, a short row, a cell between columns, two cells in one column, a non-number, a missing page, a missing legend, words below the legend and a missing disclaimer', () => {
    const side = row(1, 668.7, 'Tortilla Chips, Side', '350 18 3 0 0 188 45 3 0 5');
    expect(() => moes.parse({ nutrition: '%PDF-1.4\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse(ALL.map((l) => l.replace(/\tSUGAR$/, '\tSUGARS')))).toThrow(/page 1 column labels are not the chart's/);
    expect(() => parse([...ALL, run(2, 300.0, 300.0, 10, 'x', 1)])).toThrow(/a rotated run/);
    expect(() => parse(ALL.filter((l) => l !== side[10]))).toThrow(/"Tortilla Chips, Side" \(page 1\) has 9 cells, not 10/);
    expect(() => parse(swap(side, row(1, 668.7, 'Tortilla Chips, Side', '350 18 3 0 0 188 45 3 0 5', 6)))).toThrow(/"Tortilla Chips, Side" \(page 1\) has a cell "350" between columns/);
    expect(() => parse(ALL.map((l) => (l === side[2] ? run(1, 668.7, LABEL_X[1] - 0.9, 8, '18') : l)))).toThrow(/"Tortilla Chips, Side" \(page 1\) has two cells in column 1/);
    expect(() => parse(swap(side, row(1, 668.7, 'Tortilla Chips, Side', '350 18 3 0 0 188 45 3 0 <1')))).toThrow(/column 10 "<1" is not a plain number/);
    expect(() => parse(ALL.filter((l) => !l.startsWith('3\t')))).toThrow(/2 pages, not 3/);
    expect(() => parse(ALL.filter((l) => !(l.startsWith('2\t53.6\t') && l.endsWith('\tPROTEINS'))))).toThrow(/0 portion legends on page 2, not 1/);
    expect(() => parse([...ALL, run(1, 40.0, 28.0, 30, 'NEW!')])).toThrow(/page 1 has more than "PAGE 1" below its legend/);
    expect(() => parse(ALL.map((l) => l.replace('PLEASE VISIT MOES.COM.', 'PLEASE VISIT US.')))).toThrow(/page 3 is not Moe's disclaimer/);
    expect(LEGEND.startsWith('PROTEINS SMALL:')).toBe(true);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; seven full-label PARSE spot checks, each a build from components alone', () => {
    expect(moes.sources).toEqual([{
      id: 'nutrition', kind: 'pdf', file: 'moes-us.tsv', landingUrl: 'https://www.moes.com/menu',
      url: 'https://assets.ctfassets.net/zqt8tllj2cy0/229Bgcvw5c0RwcUkhyghXG/d3722a14b4b1dd925316a8936200f5bd/MOES_1906368_Nutrition_Chart_2026_R4.pdf',
    }]);
    expect(moes.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect([moes.chain, moes.route, moes.chainName]).toEqual(['moes-us', 'pdf', "Moe's Southwest Grill"]);
    expect(moes.spotChecks).toHaveLength(7);
    for (const sc of moes.spotChecks) expect([sc.itemKey, sc.removeComponentKeys, sc.addParts.length > 0, /: a PARSE check, not a second source$/.test(sc.where)]).toEqual([null, [], true, true]);
  });
  it('the committed menu: 42 components, 84 portions, no items, no grams, undated, every spot check rebuilt to its observed kcal', () => {
    const snap = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../chains/menus/moes-us.json'), 'utf8')) as ChainSnapshot;
    expect([snap.items.length, snap.components.length, snap.components.reduce((n, c) => n + c.portions.length, 0)]).toEqual([0, 42, 84]);
    expect(snap.sources.map((s) => [s.sourceDate, s.generatedAt])).toEqual([[null, null]]);
    expect(snap.components.flatMap((c) => c.portions).filter((p) => p.grams !== null)).toEqual([]);
    expect(snap.components.find((c) => c.key === 'moes-adobo-chicken')?.portions.map((p) => [p.label, p.panel.kcal])).toEqual([['small', 50], ['medium', 100], ['double', 200]]);
    for (const sc of snap.spotChecks) expect([sc.id, spotCheckKcal(snap, sc)]).toEqual([sc.id, sc.observed.kcal]);
  });
});
