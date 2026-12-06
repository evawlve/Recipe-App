import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChainSnapshot } from '../../../src/lib/chains/snapshot';
import epl, { ATWATER_EXEMPT, HEADER, SOURCE_ERRORS, readGuide } from '../adapters/el-pollo-loco-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// A small synthetic guide in the shape of pdf-text.ts's TSV of the El Pollo Loco PDF (never a copy of the real one): one
// page, two label blocks. Cells: ounces, kcal, kcal from fat, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein.
const LABEL_X = [269.0, 295.4, 321.8, 348.2, 374.6, 401.0, 427.4, 453.8, 480.2, 506.7, 533.1, 559.5];
const LEGEND = '*Dressing not included. See SIDES & SAUCES for options. **Texas and Louisiana Locations Only. ***Limited Locations.';
const run = (y: number, x: number, w: number, r: 0 | 1, text: string): string => ['1', y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
const labels = (y: number): string[] => [run(y + 75.2, 269.0, 3, 1, ')'), ...HEADER.map((t, i) => run(y, LABEL_X[i], 50, 1, t)), run(y, 582.6, 16, 1, 'Egg')];
const title = (y: number): string[] => [run(y, 338.8, 144.7, 0, 'NUTRITION INFORMATION'), run(y, 580.3, 142.7, 0, 'ALLERGEN INFORMATION')];
// Each value run is 8 wide and centred on its column label, as in the guide; an X marks an allergen column.
const row = (y: number, left: [number, string][], cells: string, shift = 0): string[] => [
  ...left.map(([x, t]) => run(y, x, 60, 0, t)),
  ...cells.split(' ').map((v, i) => run(y, LABEL_X[i] - 4 + shift, 8, 0, v)),
  run(y, 612.4, 5, 0, 'X'),
];
const N = 57.0;
const section = (y: number, t: string): string => run(y, N, 80, 0, t);
const BOWL = '28.9 1090 400 44 19 1 275 3560 94 13 8 81';
const BLOCK1 = [
  run(650, 732.3, 36, 0, 'M5 2026'), ...title(615), ...labels(500),
  section(490, 'FEATURED'),
  ...row(480, [[N, 'Test Bowl']], BOWL),
  ...row(466, [[N, 'Test Sauce, Small']], '2.0 25 10 1 0 0 0 290 4 1 2 1'),
  ...row(452, [[N, 'Test Burrito**']], '12.0 700 250 28 10 0 60 1800 80 6 4 30'),
  ...row(438, [[N, 'Test Salad*']], '10.0 400 150 16 4 0 40 900 40 5 6 20'),
  ...row(424, [[N, 'Test'], [90, 'Tea'], [140, '***']], '6.0 300 0 0 0 0 0 20 70 0 60 0'),
  section(410, 'PROTEIN-PACKED'),
  ...row(396, [[N, 'Test Bowl']], BOWL),
  section(382, 'KIDS MEALS (Entrée Only)'),
  ...row(368, [[N, 'Test Kid Bowl']], '8.0 300 80 9 3 0 50 700 40 4 3 15'),
];
const BLOCK2 = [
  ...title(315), ...labels(200),
  section(190, 'DRINKS (without ice)'),
  run(184.3, 94.6, 4.6, 0, '®'),
  ...row(180, [[N, 'Test Cola'], [215.4, 'Regular']], '16.0 180 0 0 0 0 0 50 48 0 48 0'),
  ...row(166, [[222.7, 'Large']], '24.0 270 0 0 0 0 0 70 72 0 72 0'),
  ...row(152, [[N, 'Test Horchata***'], [215.4, 'Original']], '12.0 400 150 16 0 0 0 80 60 0 40 0'),
  ...row(138, [[215.4, 'Regular']], '16.0 500 150 19 0 0 0 90 80 0 60 0'),
  ...row(124, [[N, 'Test Juice'], [215.4, 'Regular']], '16.0 150 0 0 0 0 0 20 38 0 36 0'),
  run(114, 64.2, 45, 0, 'Mango'),
  ...row(110, [[222.7, 'Large']], '24.0 230 0 0 0 0 0 40 62 0 59 0'),
  ...row(96, [[N, 'Dr Pepper'], [215.4, 'Regular']], '16.0 240 0 0 0 0 0 55 70 0 70 0'),
  ...row(82, [[N, 'Test Water'], [222.4, 'Bottle']], '16.9 0 0 0 0 0 0 0 0 0 0 0'),
  ...row(68, [[N, 'BBQ Black Beans']], '5.0 120 10 1 0 0 0 300 34 13 1 8'),
  run(50, N, 400, 0, LEGEND),
  run(30, N, 400, 0, '©2026 El Pollo Loco, Inc. This information is valid as of September 2026, unless stated otherwise.'),
];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=1 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const ALL = [...BLOCK1, ...BLOCK2];
const tsv = (lines: string[] = ALL): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => epl.parse({ nutrition: tsv(lines) });

describe('el-pollo-loco-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads each number column into its panel field under its own label; ounces are never grams', () => {
    expect(byKey.get('el-pollo-loco-test-bowl')).toMatchObject({
      name: 'Test Bowl', variant: null, servingG: null, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 1090, fatG: 44, satFatG: 19, transFatG: 1, cholesterolMg: 275, sodiumMg: 3560, carbsG: 94, fiberG: 13, sugarG: 8, proteinG: 81, addedSugarG: null },
    });
    expect(components).toEqual([]);
    expect(items.every((i) => i.servingG === null)).toBe(true);
  });
  it('rows under the second label block are read too; the title band above it is furniture', () => {
    expect(byKey.get('el-pollo-loco-test-cola-regular')).toMatchObject({ name: 'Test Cola, Regular', variant: 'size=regular', panel: { kcal: 180, carbsG: 48 } });
    expect(readGuide(tsv()).rows.some((r) => r.name.includes('INFORMATION'))).toBe(false);
  });
  it('a nameless number row continues the group above, with its size; Bottle has no variant; a size inside the name stays', () => {
    expect(byKey.get('el-pollo-loco-test-cola-large')).toMatchObject({ name: 'Test Cola, Large', variant: 'size=large', panel: { kcal: 270 } });
    expect(byKey.get('el-pollo-loco-test-water')).toMatchObject({ name: 'Test Water', variant: null });
    expect(byKey.get('el-pollo-loco-test-sauce-small')).toMatchObject({ name: 'Test Sauce, Small', variant: null });
    expect(byKey.get('el-pollo-loco-test-horchata-original')).toMatchObject({ variant: 'size=original' });
  });
  it('an indented words-only row continues the name of every row in its group', () => {
    expect(byKey.get('el-pollo-loco-test-juice-mango-regular')).toMatchObject({ name: 'Test Juice Mango, Regular', panel: { kcal: 150 } });
    expect(byKey.get('el-pollo-loco-test-juice-mango-large')).toMatchObject({ name: 'Test Juice Mango, Large', panel: { kcal: 230 } });
  });
  it('** and *** (attached or a separate run) are availability regional by the legend, on every size of the group; * is no field', () => {
    expect(items.filter((i) => i.availability === 'regional').map((i) => i.key).sort()).toEqual([
      'el-pollo-loco-test-burrito', 'el-pollo-loco-test-horchata-original', 'el-pollo-loco-test-horchata-regular', 'el-pollo-loco-test-tea',
    ]);
    expect(byKey.get('el-pollo-loco-test-salad')).not.toHaveProperty('availability');
    expect(byKey.get('el-pollo-loco-test-salad')?.name).toBe('Test Salad');
  });
  it('KIDS MEALS (Entrée Only) rows are kids portions; the same row in two sections keeps one, a different one throws', () => {
    expect(byKey.get('el-pollo-loco-test-kid-bowl-kids')).toMatchObject({ variant: 'menu=kids', name: 'Test Kid Bowl' });
    expect(items.filter((i) => i.key === 'el-pollo-loco-test-bowl')).toHaveLength(1);
    const changed = ALL.map((l) => (l === run(396, LABEL_X[1] - 4, 8, 0, '1090') ? run(396, LABEL_X[1] - 4, 8, 0, '1100') : l));
    expect(() => parse(changed)).toThrow(/el-pollo-loco-test-bowl comes from two different rows/);
  });
  it('SOURCE_ERRORS are left out; ATWATER_EXEMPT carries its reason', () => {
    expect(SOURCE_ERRORS).toEqual(['el-pollo-loco-dr-pepper-regular', 'el-pollo-loco-dr-pepper-large']);
    expect(byKey.has('el-pollo-loco-dr-pepper-regular')).toBe(false);
    expect(readGuide(tsv()).rows.some((r) => r.name === 'Dr Pepper')).toBe(true);
    expect(Object.keys(ATWATER_EXEMPT)).toEqual(['el-pollo-loco-bbq-black-beans']);
    expect(byKey.get('el-pollo-loco-bbq-black-beans')?.atwaterExempt).toMatch(/^fiber:/);
  });
  it('the footer sentence is the source date; a missing one throws', () => {
    expect(epl.sourceDate?.('nutrition', tsv())).toBe('2026-09-01');
    expect(() => epl.sourceDate?.('nutrition', tsv(ALL.map((l) => l.replace('is valid as of', 'was written in'))))).toThrow(/validity dates are missing/);
  });
  it('throws on a body that is not a pdf-text TSV, moved labels, a missing or doubled column, a bad cell, an unknown size, a changed or missing legend, and a nameless first row', () => {
    expect(() => epl.parse({ nutrition: '%PDF-1.7\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse(ALL.map((l) => l.replace('\tSugars (g)', '\tSugar (g)')))).toThrow(/are not HEADER/);
    expect(() => parse(ALL.filter((l) => l !== run(480, LABEL_X[11] - 4, 8, 0, '81')))).toThrow(/"Protein \(g\)" is "undefined"/);
    expect(() => parse([...ALL, run(480, LABEL_X[11] - 4 + 3, 8, 0, '81')])).toThrow(/two runs under "Protein \(g\)"/);
    expect(() => parse(ALL.map((l) => l.replace('\t3560', '\t35x0')))).toThrow(/not a plain number/);
    expect(() => parse(ALL.map((l) => l.replace('\tOriginal', '\tJumbo')))).toThrow(/size "Jumbo"/);
    expect(() => parse(ALL.map((l) => l.replace('Texas and Louisiana', 'Texas')))).toThrow(/the legend is/);
    expect(() => parse(ALL.filter((l) => !l.includes('Dressing')))).toThrow(/the legend is missing/);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; six full-label spot checks', () => {
    expect(epl.sources).toEqual([expect.objectContaining({ id: 'nutrition', kind: 'pdf', landingUrl: 'https://www.elpolloloco.com/nutrition/', file: 'el-pollo-loco-us.tsv' })]);
    expect(epl.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(epl.route).toBe('pdf');
    expect(epl.chainName).toBe('El Pollo Loco');
    expect(epl.spotChecks).toHaveLength(6);
    for (const sc of epl.spotChecks) expect(Object.values(sc.observed).filter((v) => v === null)).toEqual([null]);
    for (const sc of epl.spotChecks) expect(sc.where).toMatch(/: a PARSE check, not a second source$/);
  });
  it('the committed menu: 118 items, 17 regional, 34 variants, 3 kids, 1 atwaterExempt, no Dr Pepper regular or large, sourceDate 2026-09-01', () => {
    const snap = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'chains', 'menus', 'el-pollo-loco-us.json'), 'utf8')) as ChainSnapshot;
    expect(snap.items).toHaveLength(118);
    expect(snap.components).toHaveLength(0);
    expect(snap.items.filter((i) => i.availability === 'regional')).toHaveLength(17);
    expect(snap.items.filter((i) => i.variant !== null)).toHaveLength(34);
    expect(snap.items.filter((i) => i.key.endsWith('-kids'))).toHaveLength(3);
    expect(snap.items.filter((i) => i.atwaterExempt !== undefined)).toHaveLength(1);
    expect(snap.items.some((i) => i.key.startsWith('el-pollo-loco-dr-pepper-'))).toBe(false);
    expect(snap.items.some((i) => i.key === 'el-pollo-loco-red-chile-cheesy-enchilada-double-chicken-bowl')).toBe(true);
    expect(snap.sources[0].sourceDate).toBe('2026-09-01');
  });
});
