import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChainSnapshot } from '../../../src/lib/chains/snapshot';
import arbys, { HEADER, SOURCE_ERRORS, readGuide } from '../adapters/arbys-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// A small synthetic guide in the shape of pdf-text.ts's TSV of the Arby's PDF (never a copy of the real one).
// Cells: weight, kcal, kcal from fat, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein.
const LABEL_X = [403.4, 437.5, 466.2, 500.6, 532.2, 563.7, 595.3, 626.8, 656.5, 689.9, 721.5, 753.0];
const run = (page: number, y: number, x: number, w: number, r: 0 | 1, text: string): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
const labels = (page: number): string[] => HEADER.map((t, i) => run(page, 480.7, LABEL_X[i], 50, 1, t));
// Each value run is 8 wide and centred on its column label, as in the guide.
const row = (page: number, y: number, left: [number, string][], cells: string, shift = 0): string[] => [
  ...left.map(([x, t]) => run(page, y, x, 60, 0, t)),
  ...cells.split(' ').map((v, i) => run(page, y, LABEL_X[i] - 4 + shift, 8, 0, v)),
];
const NAME = 31;
const furniture = (page: number): string[] => [
  run(page, 564.7, 396.7, 50, 0, 'Synthetic'), run(page, 564.7, 455.1, 300, 0, 'Nutrition & Allergen Information'),
  run(page, 27.0, 725.3, 40, 0, `Page ${page} of 3`),
];
const PAGE1 = [
  ...furniture(1), ...labels(1),
  run(1, 465.5, NAME, 90, 0, 'LIMITED TIME OFFERS'),
  ...row(1, 450.5, [[NAME, 'Test Brisket Melt'], [132.3, 'Contains: Milk, Egg, Wheat; May contain: Sesame']], '311 690 250 28 10 0.5 95 2130 74 4 14 36'),
  ...row(1, 435.5, [[NAME, 'Test Wrap'], [160, '•'], [200, 'Contains: Soy']], '200 410 140 15 6 0 60 900 30 2 5 20'),
  run(1, 420.5, NAME, 90, 0, 'SIGNATURE SIDES'),
  ...row(1, 405.5, [[NAME, 'Test Curly Fries – Medium'], [140, '†'], [150, ','], [155, 'Soy']], '120 410 190 22 3 0 0 940 49 5 0 5'),
  ...row(1, 390.5, [[NAME, 'Test Potato Cakes (3)']], '85 250 130 14 2 0 0 400 28 2 0 2'),
  ...row(1, 375.5, [[NAME, 'Test Potato Cakes (3)']], '85 250 130 14 2 0 0 400 28 2 0 2'),
  run(1, 360.5, NAME, 90, 0, 'Recommended portion sizes for sharing apply to some items.'),
  run(1, 358.5, 149.1, 5, 0, '*'),
  ...row(1, 345.5, [[NAME, 'Test BBQ'], [49.5, 'Dip'], [67.4, 'Adds'], [100, '®']], '36 70 0 0 0 0 0 360 18 0 16 0+'),
];
const PAGE2 = [
  ...furniture(2), ...labels(2), run(2, 480.7, 410.9, 40, 1, 'or Amount'),
  run(2, 467.2, NAME, 90, 0, 'KIDS MENU'),
  ...row(2, 452.2, [[NAME, 'Test Slider']], '77 210 70 8 3 0 25 480 24 1 4 12'),
  ...row(2, 437.2, [[NAME, 'Test Milk']], '8oz 130 30 3 2 0 15 120 12 0 12 8'),
  run(2, 422.2, NAME, 90, 0, 'SMALL DRINKS'),
  ...row(2, 407.2, [[NAME, 'Shirley ‘ n Cream']], 'Small 300 60 7 4 0 20 150 55 0 50 3'),
  ...row(2, 392.2, [[NAME, 'Test Cola']], 'Med 180 0 0 0 0 0 50 48 1 48 0'),
  ...row(2, 377.2, [[NAME, 'Mello Yello®']], 'Med 200 0 0 0 0 0 70 54 0 54 0'),
  run(2, 362.2, NAME, 90, 0, 'KIDS MENU'),
  ...row(2, 347.2, [[NAME, 'Test Cola']], 'Small 90 0 0 0 0 0 30 24 0 24 0'),
];
const PAGE3 = [
  ...furniture(3), ...labels(3),
  run(3, 200.0, 27.0, 300, 0, 'Nutrition information is based on standard product formulations. This information is effective as of'),
  run(3, 200.0, 339.1, 40, 0, 'October 2026.'),
];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=3 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const ALL = [...PAGE1, ...PAGE2, ...PAGE3];
const tsv = (lines: string[] = ALL): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => arbys.parse({ nutrition: tsv(lines) });

describe('arbys-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads each number column into its panel field under its own label; the name stops at the allergen run; grams become servingG', () => {
    expect(byKey.get('arbys-test-brisket-melt')).toMatchObject({
      name: 'Test Brisket Melt', variant: null, servingG: 311, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 690, fatG: 28, satFatG: 10, transFatG: 0.5, cholesterolMg: 95, sodiumMg: 2130, carbsG: 74, fiberG: 4, sugarG: 14, proteinG: 36, addedSugarG: null },
    });
    expect(components).toEqual([]);
    expect(items).toHaveLength(10);
  });
  it('a bullet on the row is availability regional; a dagger is no field', () => {
    expect(items.filter((i) => 'availability' in i).map((i) => [i.key, i.availability])).toEqual([['arbys-test-wrap', 'regional']]);
    expect(byKey.get('arbys-test-curly-fries-medium')).not.toHaveProperty('availability');
  });
  it('a size printed in the name stays in it; a drink size column becomes a size variant; 8oz has no grams', () => {
    expect(byKey.get('arbys-test-curly-fries-medium')).toMatchObject({ name: 'Test Curly Fries – Medium', variant: null, servingG: 120 });
    expect(byKey.get('arbys-shirley-n-cream-small')).toMatchObject({ name: 'Shirley ‘n Cream, Small', variant: 'size=small', servingG: null, panel: { kcal: 300 } });
    expect(byKey.get('arbys-test-cola-medium')).toMatchObject({ name: 'Test Cola, Medium', variant: 'size=medium', servingG: null });
    expect(byKey.get('arbys-test-milk-kids')).toMatchObject({ name: 'Test Milk', servingG: null });
  });
  it('KIDS MENU rows are kids portions, joined with a size by a semicolon, and keep their own key', () => {
    expect(byKey.get('arbys-test-slider-kids')).toMatchObject({ variant: 'menu=kids', servingG: 77 });
    expect(byKey.get('arbys-test-cola-small-kids')).toMatchObject({ name: 'Test Cola, Small', variant: 'menu=kids;size=small', panel: { kcal: 90 } });
    expect(byKey.get('arbys-test-cola-medium')?.panel.kcal).toBe(180);
  });
  it('a trailing Adds and the registered mark leave the name; 0+ is null', () => {
    expect(byKey.get('arbys-test-bbq-dip')).toMatchObject({ name: 'Test BBQ Dip', panel: { proteinG: null, sugarG: 16 } });
  });
  it('a note row and a marks-only row are skipped; the same row twice keeps one, a different one throws', () => {
    expect(readGuide(tsv()).rows.filter((r) => r.name === 'Test Potato Cakes (3)')).toHaveLength(2);
    expect(items.filter((i) => i.key === 'arbys-test-potato-cakes-3')).toHaveLength(1);
    expect(() => parse([...ALL, ...row(1, 330.5, [[NAME, 'Test Potato Cakes (3)']], '85 260 130 14 2 0 0 400 28 2 0 2')])).toThrow(/arbys-test-potato-cakes-3 comes from two different rows/);
  });
  it('SOURCE_ERRORS are left out, never fixed', () => {
    expect(SOURCE_ERRORS).toEqual(['arbys-mello-yello-medium']);
    expect(byKey.has('arbys-mello-yello-medium')).toBe(false);
    expect(readGuide(tsv()).rows.some((r) => r.name === 'Mello Yello')).toBe(true);
  });
  it('the effective date is the source date; a missing or different sentence throws', () => {
    expect(arbys.sourceDate?.('nutrition', tsv())).toBe('2026-10-01');
    expect(() => arbys.sourceDate?.('nutrition', tsv(ALL.filter((l) => !l.endsWith('October 2026.'))))).toThrow(/effective dates are missing/);
    expect(() => arbys.sourceDate?.('nutrition', tsv(ALL.map((l) => l.replace('is effective as of', 'was updated on'))))).toThrow(/effective dates are missing/);
  });
  it('throws on a body that is not a pdf-text TSV, moved labels, a missing column, a doubled column, a bad cell, an unknown weight and a nameless number row', () => {
    expect(() => arbys.parse({ nutrition: '%PDF-1.7\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse(ALL.map((l) => l.replace('\tSugars (g)', '\tSugar (g)')))).toThrow(/column labels are not HEADER/);
    expect(() => parse(ALL.filter((l) => l !== run(1, 450.5, LABEL_X[11] - 4, 8, 0, '36')))).toThrow(/has nothing under "Protein \(g\)"/);
    expect(() => parse([...ALL, run(1, 450.5, LABEL_X[11] - 4 + 3, 8, 0, '36')])).toThrow(/two runs under "Protein \(g\)"/);
    expect(() => parse([...ALL, ...row(1, 330.5, [[NAME, 'Test Bad']], '85 250 130 14 2 0 0 4x00 28 2 0 2')])).toThrow(/not a plain number/);
    expect(() => parse([...ALL, ...row(1, 330.5, [[NAME, 'Test Odd']], '12oz 250 130 14 2 0 0 400 28 2 0 2')])).toThrow(/serving weight "12oz"/);
    expect(() => parse([...ALL, ...row(1, 330.5, [], '85 250 130 14 2 0 0 400 28 2 0 2')])).toThrow(/has no name/);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; six full-label spot checks', () => {
    expect(arbys.sources).toEqual([expect.objectContaining({ id: 'nutrition', kind: 'pdf', landingUrl: 'https://www.arbys.com/nutrition/', file: 'arbys-us.tsv' })]);
    expect(arbys.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(arbys.route).toBe('pdf');
    expect(arbys.chainName).toBe("Arby's");
    expect(arbys.spotChecks).toHaveLength(6);
    for (const sc of arbys.spotChecks) expect(Object.values(sc.observed).filter((v) => v === null)).toEqual([null]);
    for (const sc of arbys.spotChecks) expect(sc.where).toMatch(/: a PARSE check, not a second source$/);
  });
  it('the committed menu: 218 items, 32 regional, 82 variants, 19 kids, no Mello Yello medium, sourceDate 2026-10-01', () => {
    const snap = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'chains', 'menus', 'arbys-us.json'), 'utf8')) as ChainSnapshot;
    expect(snap.items).toHaveLength(218);
    expect(snap.components).toHaveLength(0);
    expect(snap.items.filter((i) => i.availability === 'regional')).toHaveLength(32);
    expect(snap.items.filter((i) => i.variant !== null)).toHaveLength(82);
    expect(snap.items.filter((i) => i.key.endsWith('-kids'))).toHaveLength(19);
    expect(snap.items.some((i) => i.key === 'arbys-mello-yello-medium')).toBe(false);
    expect(snap.items.some((i) => i.key === 'arbys-deep-fried-turkey-gobbler')).toBe(true);
    expect(snap.sources[0].sourceDate).toBe('2026-10-01');
  });
});
