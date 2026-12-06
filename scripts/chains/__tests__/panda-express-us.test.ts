import panda, { GRAMS_PER_OZ, HEADER, MARKS, readTable, titleCase } from '../adapters/panda-express-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// A small synthetic table in the shape of pandaexpress.com/nutritioninformation's (never a copy of the real one).
// Cells after the portion: kcal, kcal from fat, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein.
const row = (name: string, portion: string, cells: string): string => [name, portion, ...cells.split(' ')].join('\t');
const BASE_LINES = [
  HEADER,
  'BASE',
  row('ORANGE THING*', '6.2', '560 230 25 5 0 65 1000 63 1 24 19'),
  'APPETIZERS',
  row('PORK DUMPLING*', '3.3 OZ / 3 PCS', '160 60 6 1.5 0 20 250 20 1 2 6'),
  'SOUP',
  row('SPICY SOUP (CUP)*', '12.2', '140 35 4 1 0 65 1000 16 1 4 9'),
  row('SPICY SOUP (BOWL)*', '17.4', '170 60 6 1 0 90 1260 20 1 6 10'),
  'SAUCES & MORE',
  row('SOY SAUCE', '1 PACKET (6G)', '5 0 0 0 0 0 380 0 0 0 0'),
  row('LUCKY COOKIES', '5 G / 1 PC', '20 0 0 0 0 0 0 5 0 2 0'),
  row('APPLE CHIPS', '.34', '40 0 0 0 0 0 0 10 1 7 0'),
  'THE ORANGE THING® CUB MEAL',
  row('ORANGE THING', '4', '360 150 16 3 0 40 650 41 1 16 12'),
  row('APPLE CHIPS', '.34', '40 0 0 0 0 0 0 10 1 7 0'),
  row('WATER', '16', '0 0 0 0 0 0 0 0 0 0 0'),
  'BEEF THING CUB MEAL',
  row('APPLE CHIPS', '.34', '40 0 0 0 0 0 0 10 1 7 0'),
  row('WATER', '16', '0 0 0 0 0 0 0 0 0 0 0'),
  'FOUNTAIN & PANDA CRAFTED BEVERAGES',
  row("BARQ'S ROOT BEER", '12', '150 0 0 0 0 0 70 40 1 40 0'),
  row("BARQ'S ROOT BEER", '42', '520 0 0 0 0 0 240 141 1 141 0'),
  row('FIZZY BERRY (TX ONLY)**', '22', '280 0 0 0 0 0 90 72 1 72 0'),
  row('PANDA CRAFTED BEVERAGES', '24', '140-240 0 0 0 0 0 0 34-62 0 32-57 0'),
];
const tsv = (lines: string[] = BASE_LINES): string => `${lines.join('\n')}\n`;
const parse = (lines?: string[]) => panda.parse({ nutrition: tsv(lines) });
const swap = (from: string, to: string): string[] => BASE_LINES.map((l) => (l === from ? to : l));

describe('panda-express-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads each number column into its panel field, and the portion ounces as grams to one decimal', () => {
    expect(byKey.get('panda-express-orange-thing')).toMatchObject({
      name: 'Orange Thing', variant: null, servingG: 175.8, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 560, fatG: 25, satFatG: 5, transFatG: 0, cholesterolMg: 65, sodiumMg: 1000, carbsG: 63, fiberG: 1, sugarG: 24, proteinG: 19, addedSugarG: null },
    });
    expect(GRAMS_PER_OZ).toBe(28.349523125);
    expect(byKey.get('panda-express-apple-chips')?.servingG).toBe(9.6);
    expect(components).toEqual([]);
  });
  it('a piece count joins the name; a packet and a grams portion are their grams', () => {
    expect(byKey.get('panda-express-pork-dumpling-3-pcs')).toMatchObject({ name: 'Pork Dumpling (3 pcs)', servingG: 93.6, panel: { satFatG: 1.5 } });
    expect(byKey.get('panda-express-soy-sauce')?.servingG).toBe(6);
    expect(byKey.get('panda-express-lucky-cookies-1-pc')?.servingG).toBe(5);
  });
  it('a soup cup and bowl are size variants of one name', () => {
    expect(byKey.get('panda-express-spicy-soup-cup')).toMatchObject({ name: 'Spicy Soup', variant: 'size=cup', servingG: 345.9 });
    expect(byKey.get('panda-express-spicy-soup-bowl')).toMatchObject({ name: 'Spicy Soup', variant: 'size=bowl', panel: { kcal: 170 } });
  });
  it('one row per fountain size, in fluid ounces, with no grams', () => {
    expect(byKey.get('panda-express-barq-s-root-beer-12oz')).toMatchObject({ name: "Barq's Root Beer", variant: 'size=12oz', servingG: null, panel: { kcal: 150 } });
    expect(byKey.get('panda-express-barq-s-root-beer-42oz')).toMatchObject({ variant: 'size=42oz', panel: { kcal: 520, sugarG: 141 } });
    expect(byKey.get('panda-express-fizzy-berry-tx-only-22oz')?.name).toBe('Fizzy Berry (TX Only)');
  });
  it('cub meal rows are kids portions, and a row equal to one already read is that row', () => {
    expect(byKey.get('panda-express-orange-thing-kids')).toMatchObject({ name: 'Orange Thing', variant: 'menu=kids', servingG: 113.4, panel: { kcal: 360 } });
    expect(byKey.get('panda-express-water-16oz-kids')).toMatchObject({ variant: 'menu=kids;size=16oz', servingG: null });
    expect(byKey.has('panda-express-apple-chips-kids')).toBe(false);
    expect(items.filter((i) => i.key.startsWith('panda-express-water'))).toHaveLength(1);
    expect(items).toHaveLength(12);
  });
  it('keeps a marked row, takes the mark and the ® off the name, and drops the one range row by name', () => {
    expect(readTable(tsv()).filter((r) => r.mark !== '').map((r) => [r.name, r.mark])).toEqual([
      ['ORANGE THING', '*'], ['PORK DUMPLING', '*'], ['SPICY SOUP (CUP)', '*'], ['SPICY SOUP (BOWL)', '*'], ['FIZZY BERRY (TX ONLY)', '**'],
    ]);
    expect(items.some((i) => /[*®]/.test(i.name))).toBe(false);
    expect(items.some((i) => i.key.includes('crafted'))).toBe(false);
    expect(titleCase("HONEST KID’S HI-C VITAMINWATER XXX (TX ONLY)")).toBe('Honest Kid’s Hi-C Vitaminwater XXX (TX Only)');
  });
  it('carries a * or ** mark as the item availability; an unmarked row, a kids portion included, has none (CHAIN-AVAIL)', () => {
    expect(MARKS).toEqual({ '*': 'regional-or-limited', '**': 'regional' });
    expect(items.filter((i) => 'availability' in i).map((i) => [i.key, i.availability])).toEqual([
      ['panda-express-orange-thing', 'regional-or-limited'], ['panda-express-pork-dumpling-3-pcs', 'regional-or-limited'],
      ['panda-express-spicy-soup-cup', 'regional-or-limited'], ['panda-express-spicy-soup-bowl', 'regional-or-limited'],
      ['panda-express-fizzy-berry-tx-only-22oz', 'regional'],
    ]);
    expect('availability' in (byKey.get('panda-express-orange-thing-kids') ?? {})).toBe(false);
    const marked = [...BASE_LINES];
    marked.splice(BASE_LINES.indexOf('THE ORANGE THING® CUB MEAL'), 0, row('APPLE CHIPS*', '.34', '40 0 0 0 0 0 0 10 1 7 0'));
    expect(() => parse(marked)).toThrow(/panda-express-apple-chips comes from two different rows/);
  });
  it('throws on a bad header, an unknown section, a short line, another range, an unknown portion or size, and one key from two rows', () => {
    expect(() => parse(BASE_LINES.slice(1))).toThrow(/header/);
    expect(() => parse([...BASE_LINES, 'DESSERTS'])).toThrow(/unknown section "DESSERTS"/);
    expect(() => parse([...BASE_LINES, 'A\tB'])).toThrow(/2 fields/);
    expect(() => parse(swap(row('SOY SAUCE', '1 PACKET (6G)', '5 0 0 0 0 0 380 0 0 0 0'), row('SOY SAUCE', '1 PACKET (6G)', '5-10 0 0 0 0 0 380 0 0 0 0')))).toThrow(/not a plain number/);
    expect(() => parse(swap(row('SOY SAUCE', '1 PACKET (6G)', '5 0 0 0 0 0 380 0 0 0 0'), row('SOY SAUCE', '1 CUP', '5 0 0 0 0 0 380 0 0 0 0')))).toThrow(/portion "1 CUP"/);
    expect(() => parse(swap(row("BARQ'S ROOT BEER", '12', '150 0 0 0 0 0 70 40 1 40 0'), row("BARQ'S ROOT BEER", '16', '150 0 0 0 0 0 70 40 1 40 0')))).toThrow(/drink size 16 oz/);
    expect(() => parse([...BASE_LINES, row("BARQ'S ROOT BEER", '12', '160 0 0 0 0 0 70 40 1 40 0')])).toThrow(/two different rows/);
  });
  it('one Chrome-read source, never fetched; six full-label spot checks', () => {
    expect(panda.sources).toEqual([expect.objectContaining({ id: 'nutrition', kind: 'chrome', url: 'https://www.pandaexpress.com/nutritioninformation' })]);
    expect(panda.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(panda.route).toBe('chrome');
    expect(panda.spotChecks).toHaveLength(6);
    for (const sc of panda.spotChecks) expect(Object.values(sc.observed).filter((v) => v === null)).toEqual([null]);
    for (const sc of panda.spotChecks) expect(sc.where).toMatch(/: a PARSE check, not a second source$/);
  });
});
