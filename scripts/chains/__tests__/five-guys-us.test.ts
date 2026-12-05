import * as fs from 'fs';
import * as path from 'path';
import fiveGuys, { ANCHORS, HEADER, LEFT_OUT, MIXINS_NOTE, SOURCE_ERRORS, readGuide } from '../adapters/five-guys-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';
import { spotCheckKcal, type ChainSnapshot } from '../../../src/lib/chains/snapshot';

// A small synthetic guide in the shape of pdf-text.ts's TSV of Five Guys' US nutrition & allergen guide (never a copy of the whole one).
// Cells: serving, kcal, kcal from fat, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein.
const run = (page: number, y: number, x: number, w: number, text: string, r = 0): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
// The header as the guide prints it: [y, x, text] in reading order (the "Sugars (g) Protein (g)" label is one run).
const HEAD_AT: [number, number][] = [
  [614.2, 96.5], [614.2, 406.2], [605.8, 98.0], [605.8, 146.7], [605.8, 171.0], [605.8, 196.8], [605.8, 224.6], [605.8, 249.7], [605.8, 282.0], [605.8, 529.7],
  [603.1, 122.0], [603.1, 305.1], [603.1, 331.0], [603.1, 353.8], [603.1, 407.4], [603.1, 425.2], [603.1, 442.3], [603.1, 460.9], [603.1, 484.1], [603.1, 505.8],
  [603.1, 546.8], [603.1, 572.7], [600.1, 145.9], [600.1, 177.8], [600.1, 200.6], [600.1, 231.8], [600.1, 257.6], [600.1, 285.0], [600.1, 529.3], [599.7, 98.0], [599.7, 108.3],
];
const header = HEADER.map((t, i) => run(1, HEAD_AT[i][0], HEAD_AT[i][1], 15, t));
// A row: the name at x 19, each cell 4 wide and centred on its column's anchor (plus `shift`); the protein cell 1.5 pt lower, as printed.
const row = (page: number, y: number, name: string, cells: string, shift = 0): string[] => [
  run(page, y, 19.0, 50, name),
  ...cells.split(' ').map((v, i) => run(page, i === 11 ? y - 1.5 : y, ANCHORS[i] - 2 + shift, 4, v.replace(/_/g, ' '))),
];
const heading = (page: number, y: number, text: string): string => run(page, y, 19.0, 20, text);
const PAGE1 = [
  run(1, 720.2, 21.7, 371.6, 'NUTRITION & ALLERGEN INFORMATION'), run(1, 701.9, 20.5, 29.3, 'USA'),
  run(1, 688.6, 19.4, 549.2, 'Your safety matters to us. Five Guys works hard to identify ingredients that may cause allergic reactions.'),
  ...header,
  heading(1, 588.7, 'MEAT'),
  ...row(1, 578.8, 'Bacon (2 pieces) (Supplier S)', '14 70 50 6 2 0 15 210 0 0 0 5'),
  ...row(1, 562.1, 'Bacon (1 piece) (Supplier D)', '7 36 24 3 1 0 5 106 0 0 0 3'),
  ...row(1, 553.7, 'Mini Patty', '35 163 86 9 4 1 32 27 0 0 0 9'),
  ...row(1, 545.4, 'Hamburger Patty', '65 302 160 17 8 1 60 50 0 0 0 16'),
  heading(1, 518.8, 'BUN'),
  ...row(1, 500.9, 'Hamburger Bun', '77 240 80 8 3 0 5 310 35 1 6 7'),
  heading(1, 482.7, 'FRIES - COOKED IN 100% PEANUT OIL'),
  ...row(1, 472.8, 'Mini Five Guys Style', '175 405 157 17 3 0 0 409 55 6 1.5 6'),
  ...row(1, 464.4, 'Little Five Guys Style', '227 526 204 23 4 0 0 531 72 8 2 8'),
  ...row(1, 439.4, 'Mini Five Guys Style', '178 413 160 17 3 0 0 417 56 6 1.5 6'),
  ...row(1, 431.0, 'Little Cajun Style', '232 540 204 28 4 0 0 862 75 8 2 8'),
  heading(1, 404.4, 'TOPPINGS'),
  ...row(1, 394.5, 'A.1.® Sauce', '17 15 0 0 0 0 0 280 3 0 2 0'),
  ...row(1, 361.1, 'Cheese (1/2 slice) (Supplier S)', '9 35 25 3 2 0 10 165 <1 0 0 2'),
  heading(1, 234.2, 'MILKSHAKES'),
  ...row(1, 224.3, 'Vanilla Shake Base', '315 524 230 25 16 0 96 317 65 0 64 10'),
  ...row(1, 215.9, 'Whipped Cream (Supplier S)', '7 7 15 1.5 1 0 5 0 1 0 1 0'),
  heading(1, 197.7, 'MIX-INS'), run(1, 197.7, 41.4, 316.2, `${MIXINS_NOTE} Nutritional values for the shakes that have 2 or more mix-ins per shake will vary.)`),
  ...row(1, 179.4, 'Bacon (2 pieces)', '14 70 50 6 2 0 15 210 0 0 0 5'),
  heading(1, 91.7, 'MINI MILKSHAKES'),
  ...row(1, 79.1, 'Mini Vanilla Shake Base', '155 250 114 12 8 0 48 157 33 0 32 5'),
];
const PAGE2 = [
  heading(2, 730.8, 'MIX-INS'), run(2, 730.8, 41.4, 316.2, `${MIXINS_NOTE} Nutritional values for the shakes that have 2 or more mix-ins per shake will vary.)`),
  ...row(2, 712.6, 'Bacon (2 pieces)', '7 35 25 3 1 0 7 105 0 0 0 2'),
  heading(2, 627.5, 'DRINKS'),
  ...row(2, 617.6, 'Chocolate Milk', '245 150 0 2.5 1.5 0 15 180 23 0 22 8'),
  heading(2, 582.6, 'SAUCES'),
  ...row(2, 572.7, 'Cheese Sauce', '90 92 62 6 3 <_1 10 622 7 0 2 4'),
  heading(2, 526.4, 'OTHER ITEMS'),
  ...row(2, 492.9, 'Eggs (2)', '105 160 87 11 3.5 0 400 130 1 0 0 13'),
  ...row(2, 477.0, 'Chives Seasoning', '1-2 0 0 0 0 0 0 0 0 0 0 0'),
  heading(2, 458.7, 'INGREDIENT LISTING'), heading(2, 447.3, 'MEAT'),
  run(2, 437.5, 19.0, 40, 'Bacon (Supplier S)'), run(2, 437.5, 96.0, 300, 'Cured With: Water, Salt, Sugar, Sodium Phosphates, Naturally Smoked.'),
];
const PAGE3 = [
  heading(3, 731.0, 'SAUCES'), run(3, 700.0, 19.0, 40, 'Cheese Sauce'), run(3, 700.0, 96.0, 300, 'Water, Cheddar Cheese, Modified Food Starch.'),
  run(3, 330.7, 509.2, 72.5, 'Nutrition & Allergen - USA - 9-1-2026'),
];
const ALL = [...PAGE1, ...PAGE2, ...PAGE3];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=3 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = ALL): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => fiveGuys.parse({ nutrition: tsv(lines) });
const without = (...rows: string[][]): string[] => ALL.filter((l) => !rows.some((r) => r.includes(l)));
const swap = (from: string[], to: string[]): string[] => ALL.flatMap((l) => (l === from[0] ? to : from.includes(l) ? [] : [l]));

describe('five-guys-us parse', () => {
  const { items, components } = parse();
  const by = new Map(components.map((c) => [c.key, c]));
  const portion = (key: string, label: string) => by.get(key)?.portions.find((p) => p.label === label);

  it('reads each cell into its panel field by the column under it; the serving column is grams; the footer date is the source date; no items', () => {
    expect(portion('five-guys-hamburger-bun', 'serving')).toEqual({
      label: 'serving', grams: 77, sourceId: 'nutrition',
      panel: { kcal: 240, fatG: 8, satFatG: 3, transFatG: 0, cholesterolMg: 5, sodiumMg: 310, carbsG: 35, fiberG: 1, sugarG: 6, proteinG: 7, addedSugarG: null },
    });
    expect(by.get('five-guys-hamburger-bun')).toMatchObject({ name: 'Hamburger Bun', removalKeys: [] });
    expect(items).toEqual([]);
    expect(fiveGuys.sourceDate?.('nutrition', tsv())).toBe('2026-09-01');
  });
  it('a supplier stays in the name (two suppliers, two components); a count in brackets is the portion label; "<1" and "< 1" are null; a range serving is grams null', () => {
    expect(by.get('five-guys-bacon-supplier-s')).toMatchObject({ name: 'Bacon (Supplier S)', portions: [{ label: '2 pieces', grams: 14, panel: { kcal: 70 } }] });
    expect(by.get('five-guys-bacon-supplier-d')).toMatchObject({ name: 'Bacon (Supplier D)', portions: [{ label: '1 piece', grams: 7, panel: { kcal: 36 } }] });
    expect(portion('five-guys-cheese-supplier-s', '1/2 slice')).toMatchObject({ grams: 9, panel: { carbsG: null, fiberG: 0, sugarG: 0, proteinG: 2 } });
    expect(portion('five-guys-cheese-sauce', 'serving')?.panel.transFatG).toBeNull();
    expect(by.get('five-guys-eggs')).toMatchObject({ name: 'Eggs', portions: [{ label: '2', grams: 105 }] });
    expect(portion('five-guys-chives-seasoning', 'serving')).toMatchObject({ grams: null, panel: { kcal: 0 } });
    expect(by.get('five-guys-a-1-sauce')?.name).toBe('A.1. Sauce');
  });
  it('fries: "<size> <style> Style" is the style\'s fries component at that size; the LEFT_OUT second "Mini Five Guys Style" is left out, never renamed', () => {
    expect(by.get('five-guys-five-guys-style-fries')).toMatchObject({ name: 'Five Guys Style Fries' });
    expect(by.get('five-guys-five-guys-style-fries')?.portions.map((p) => [p.label, p.grams, p.panel.kcal])).toEqual([['mini', 175, 405], ['little', 227, 526]]);
    expect(by.get('five-guys-cajun-style-fries')?.portions.map((p) => [p.label, p.grams])).toEqual([['little', 232]]);
    expect(LEFT_OUT).toEqual([{ name: 'Mini Five Guys Style', grams: 178 }]);
    expect(() => parse([...ALL, ...row(1, 420.0, 'Little Cajun Style', '232 541 204 28 4 0 0 862 75 8 2 8')])).toThrow(/five-guys-cajun-style-fries portion "little" comes from two rows/);
    expect(() => parse(without(row(1, 439.4, 'Mini Five Guys Style', '178 413 160 17 3 0 0 417 56 6 1.5 6')))).toThrow(/LEFT_OUT row "Mini Five Guys Style" \(178 g\) is not in the guide/);
    expect(() => parse([...ALL, ...row(1, 420.0, 'Medium Five Guys Style', '300 700 300 30 5 0 0 700 90 10 3 10')])).toThrow(/fries row "Medium Five Guys Style" is not "<size> <style> Style"/);
  });
  it('the shake base, whipped cream and mix-ins carry the shake their section serves: "shake", then "mini shake" after MINI MILKSHAKES, across the page break', () => {
    expect(by.get('five-guys-vanilla-shake-base')?.portions.map((p) => [p.label, p.grams, p.panel.kcal])).toEqual([['shake', 315, 524], ['mini shake', 155, 250]]);
    expect(by.get('five-guys-whipped-cream-supplier-s')?.portions.map((p) => p.label)).toEqual(['shake']);
    expect(by.get('five-guys-mix-in-bacon')).toMatchObject({ name: 'Bacon (mix-in)' });
    expect(by.get('five-guys-mix-in-bacon')?.portions.map((p) => [p.label, p.grams, p.panel.kcal])).toEqual([['shake', 14, 70], ['mini shake', 7, 35]]);
    expect([...by.keys()].filter((k) => k.includes('mini-vanilla'))).toEqual([]);
  });
  it('SOURCE_ERRORS (a panel that contradicts itself) are left out, never fixed; one the guide no longer prints throws', () => {
    expect(SOURCE_ERRORS).toEqual(['five-guys-hamburger-patty/serving', 'five-guys-mini-patty/serving']);
    expect(readGuide(tsv()).rows.filter((r) => /Patty/.test(r.name)).map((r) => r.name)).toEqual(['Mini Patty', 'Hamburger Patty']);
    expect(by.has('five-guys-hamburger-patty')).toBe(false);
    expect(by.has('five-guys-mini-patty')).toBe(false);
    expect(() => parse(without(row(1, 553.7, 'Mini Patty', '35 163 86 9 4 1 32 27 0 0 0 9')))).toThrow(/SOURCE_ERRORS entry five-guys-mini-patty\/serving is not in the guide/);
  });
  it('the title, the prose, the headings, the mix-ins note and the ingredient listing are not rows; any other words-only row throws', () => {
    expect(components.map((c) => c.name).filter((n) => /Cured|Your safety|NUTRITION|INGREDIENT/.test(n))).toEqual([]);
    expect(components).toHaveLength(14);
    expect(() => parse([...ALL, heading(2, 600.0, 'LIMITED TIME')])).toThrow(/unknown row "LIMITED TIME" on page 2/);
    expect(() => parse(ALL.map((l) => l.replace('\t(All nutritional values', '\t(Some nutritional values')))).toThrow(/unknown row "MIX-INS \(Some nutritional values/);
  });
  it('throws on a body that is not a pdf-text TSV, changed column labels, a rotated run, a short row, two cells in one column, a cell between columns, a cell right of the table, an unknown serving, a non-number, a missing page and a missing footer', () => {
    const bun = row(1, 500.9, 'Hamburger Bun', '77 240 80 8 3 0 5 310 35 1 6 7');
    expect(() => fiveGuys.parse({ nutrition: '%PDF-1.7\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse(ALL.map((l) => l.replace(/\tSugars \(g\) Protein \(g\)$/, '\tSugar (g) Protein (g)')))).toThrow(/page 1 column labels are not the guide's/);
    expect(() => parse([...ALL, run(2, 300.0, 300.0, 10, 'x', 1)])).toThrow(/a rotated run/);
    expect(() => parse(ALL.filter((l) => l !== bun[12]))).toThrow(/"Hamburger Bun" \(page 1\) has 11 cells, not 12/);
    expect(() => parse(swap(bun, row(1, 500.9, 'Hamburger Bun', '77 240 80 8 3 0 5 310 35 1 6 7', 8)))).toThrow(/"Hamburger Bun" \(page 1\) has a cell "77" between columns/);
    expect(() => parse(ALL.map((l) => (l === bun[3] ? run(1, 500.9, ANCHORS[3] - 2, 4, '80') : l)))).toThrow(/"Hamburger Bun" \(page 1\) has two cells in column 4/);
    expect(() => parse([...ALL, run(1, 500.9, 410.0, 5, 'o')])).toThrow(/a run right of the nutrition columns on page 1: "o"/);
    expect(() => parse(swap(bun, row(1, 500.9, 'Hamburger Bun', '1_each 240 80 8 3 0 5 310 35 1 6 7')))).toThrow(/serving "1 each" is neither grams nor a range/);
    expect(() => parse(swap(bun, row(1, 500.9, 'Hamburger Bun', '77 240 80 8 3 0 5 310 35 1 6 n/a')))).toThrow(/column 12 "n\/a" is not a plain number or "<1"/);
    expect(() => parse(ALL.filter((l) => !l.startsWith('3\t')))).toThrow(/2 pages, not 3/);
    expect(() => parse(ALL.map((l) => l.replace('Nutrition & Allergen - USA - 9-1-2026', 'Nutrition & Allergen')))).toThrow(/0 footer dates on page 3, not 1/);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; seven full-label spot checks, each a build from components alone', () => {
    expect(fiveGuys.sources).toEqual([{
      id: 'nutrition', kind: 'pdf', file: 'five-guys-us.tsv', landingUrl: 'https://www.fiveguys.com/nutritional-allergy-information/',
      url: 'https://www.fiveguys.com/wp-content/uploads/2026/09/Five-Guys-US-Nutrition-Allergen-Guide-English-September-2026.pdf',
    }]);
    expect(fiveGuys.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect([fiveGuys.route, fiveGuys.chainName]).toEqual(['pdf', 'Five Guys']);
    expect(fiveGuys.spotChecks).toHaveLength(7);
    for (const sc of fiveGuys.spotChecks) expect([sc.itemKey, sc.removeComponentKeys, sc.addParts.length > 0]).toEqual([null, [], true]);
    expect(fiveGuys.spotChecks.filter((sc) => /: a SECOND, older source/.test(sc.where))).toHaveLength(6);
    expect(fiveGuys.spotChecks.filter((sc) => /: a PARSE check, not a second source$/.test(sc.where))).toHaveLength(1);
  });
  it('the committed menu: 56 components, 77 portions, no items, the September 2026 footer date, the patties out, every spot check rebuilt to its observed kcal', () => {
    const snap = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../chains/menus/five-guys-us.json'), 'utf8')) as ChainSnapshot;
    expect([snap.items.length, snap.components.length, snap.components.reduce((n, c) => n + c.portions.length, 0)]).toEqual([0, 56, 77]);
    expect(snap.sources.map((s) => s.sourceDate)).toEqual(['2026-09-01']);
    expect(snap.components.filter((c) => /patty/.test(c.key))).toEqual([]);
    expect(snap.components.find((c) => c.key === 'five-guys-five-guys-style-fries')?.portions.map((p) => [p.label, p.grams])).toEqual([['mini', 175], ['little', 227], ['regular', 411], ['large', 567]]);
    for (const sc of snap.spotChecks) expect([sc.id, spotCheckKcal(snap, sc)]).toEqual([sc.id, sc.observed.kcal]);
  });
});
