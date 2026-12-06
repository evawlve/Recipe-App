import canes, { HEADER, JUG_ROWS, REGIONAL_ROWS, readGuide } from '../adapters/raising-canes-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// A small synthetic guide in the shape of pdf-text.ts's TSV of the Raising Cane's PDF (never a copy of the real one).
// Every page prints the 12 rotated labels; a cell's centre sits 2 to 6 pt right of its label (pages differ), the name at x 40,
// the serving from x 158. Cells: kcal, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein, then allergens.
const LABEL_X = [184.9, 218.5, 252.1, 285.8, 319.4, 353.0, 386.6, 420.2, 453.9, 487.5, 521.1, 554.7];
const run = (page: number, y: number, x: number, w: number, r: 0 | 1, text: string): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
const header = (page: number, shift: number): string[] => HEADER.map((t, i) => run(page, 688.9, LABEL_X[i] - shift, 40, 1, t));
const row = (page: number, y: number, name: string, serving: string, cells: string, shift = 0): string[] => [
  run(page, y, 40, 60, 0, name),
  ...serving.split('|').map((s, i) => run(page, y, 162 + 10 * i, 9, 0, s)),
  ...cells.split(',').map((v, i) => run(page, y, LABEL_X[i + 1] + 2 - 4 + shift, 8, 0, v)),
];
const footer = (page: number, date: string): string => run(page, 14.2, 421, 40, 0, date) + '\n' + run(page, 14.2, 462, 120, 0, '| Nutritional & Allergen Information (WEB)');
const FINGER = '130,6,1,0,35,230,5,< 1 g,0,12,EMW';
const GUIDE = (date2 = 'AUGUST 2026'): string[] => [
  run(1, 753.0, 41, 300, 0, 'ALLERGEN & NUTRITIONAL INFORMATION'), ...header(1, 0),
  run(1, 669.4, 40, 70, 0, 'INDIVIDUAL ITEMS'),
  ...row(1, 653.8, 'Chicken Finger', '1.9 oz (55 g)', FINGER),
  ...row(1, 622.8, 'Texas Toast', '1.7 oz (47 g)', '150,4.5,2,0,< 5 mg,300,23,2,4,4,MSWSS'),
  run(1, 544.1, 40, 90, 0, 'COMBINATION MEALS'),
  ...row(1, 528.6, '3 Finger Combo', '1 Combo', '1050,58,9,0,125,1820,84,9,8,46,EFMSWSS'),
  ...row(1, 420.1, 'Kid’s Combo (Maryland)', '1 Combo', '400,15,3,0,85,600,32,2,20,33,EMW'),
  ...row(1, 410.1, 'Kid’s Combo (Louisville, KY)', '1 Combo', '600,34,6,0,95,1180,39,3,24,33,ESFMW'),
  run(1, 386.7, 40, 40, 0, 'DRINKS'), run(1, 386.7, 82, 50, 0, '[excluding ice]'),
  ...row(1, 371.2, "Sweet Tea - Kid's", '12 fl oz', '130,0,0,0,0,15,33,0,33,0,-'),
  ...row(1, 355.7, 'Sweet Tea - Regular', '22 fl oz', '230,0,0,0,0,25,60,0,60,0,-'),
  ...row(1, 340.2, 'Sweet Tea - Large', '32 fl oz', '340,0,0,0,0,35,88,0,88,0,-'),
  ...row(1, 324.7, 'Sweet Tea - Jug', '1 gallon', '1360,0,0,0,0,140,352,0,351,0,-'),
  ...row(1, 309.2, 'Unsweet Tea - Jug', '1 gallon', '0,0,0,0,0,140,0,0,0,0,-'),
  ...row(1, 293.7, 'Half Sweet/Half Unsweet- Regular', '22 fl oz', '120,0,0,0,0,25,30,0,30,0,-'),
  footer(1, 'AUGUST 2 0 2 6'),
  ...header(2, 4),
  ...row(2, 699.0, 'Lemonade - Jug', '1 gallon', '1700,1,0,0,0,130,442,< 1 g,427,1,-', -3),
  run(2, 292.8, 40, 60, 0, 'CONDIMENTS'),
  ...row(2, 230.8, 'Kraft Mayonnaise Packet', '1|Packet|(12.4|g)', '90,10,1.5,0,< 5 mg,65,0,0,0,0,E', -3),
  footer(2, date2),
];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=2 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = GUIDE()): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => canes.parse({ nutrition: tsv(lines) });
/** The guide without the printed row named `name` (every run on its page and line). */
const without = (name: string): string[] => {
  const at = GUIDE().map((l) => l.split('\t')).find((f) => f[2] === '40.0' && f[5] === name)!;
  return GUIDE().filter((l) => { const f = l.split('\t'); return !(f[0] === at[0] && f[1] === at[1]); });
};

describe('raising-canes-us parse', () => {
  const { items, components } = parse();
  const by = (k: string) => items.find((i) => i.key === `raising-canes-${k}`);
  it('keeps every row but the jugs, named as printed; sized drinks carry their size as a variant', () => {
    expect(components).toEqual([]);
    expect(items.map((i) => i.key).sort()).toEqual([
      '3-finger-combo', 'chicken-finger', 'half-sweet-half-unsweet-regular', 'kid-s-combo-louisville-ky', 'kid-s-combo-maryland',
      'kraft-mayonnaise-packet', 'sweet-tea-kids', 'sweet-tea-large', 'sweet-tea-regular', 'texas-toast',
    ].map((k) => `raising-canes-${k}`));
    expect(by('sweet-tea-kids')).toMatchObject({ name: 'Sweet Tea', variant: 'menu=kids', servingG: null });
    expect(by('sweet-tea-large')).toMatchObject({ name: 'Sweet Tea', variant: 'size=large' });
    expect(by('half-sweet-half-unsweet-regular')).toMatchObject({ name: 'Half Sweet/Half Unsweet', variant: 'size=regular' });
    expect(by('3-finger-combo')).toMatchObject({ name: '3 Finger Combo', variant: null, servingG: null, parts: [] });
  });
  it('reads one piece and its grams, a less-than cell as null, a split serving, and the regional combos', () => {
    expect(by('chicken-finger')).toMatchObject({ name: 'Chicken Finger', servingG: 55 });
    expect(by('chicken-finger')!.panel).toMatchObject({ kcal: 130, fatG: 6, fiberG: null, proteinG: 12, addedSugarG: null });
    expect(by('texas-toast')!.panel).toMatchObject({ fatG: 4.5, cholesterolMg: null });
    expect(by('kraft-mayonnaise-packet')).toMatchObject({ servingG: 12.4 });
    expect(by('kraft-mayonnaise-packet')!.panel).toMatchObject({ kcal: 90, satFatG: 1.5, cholesterolMg: null, sodiumMg: 65 });
    expect(by('kid-s-combo-maryland')!.availability).toBe('regional');
    expect(by('3-finger-combo')!.availability).toBeUndefined();
  });
  it('reads the footer month as the source date, and throws when the pages disagree', () => {
    expect(canes.sourceDate!('nutrition', tsv())).toBe('2026-08-01');
    expect(() => canes.sourceDate!('nutrition', tsv(GUIDE('JULY 2026')))).toThrow(/2 different dates/);
  });
  it('throws on an unknown line, a stale list, an unlisted jug, a wrong header and a cell under no column', () => {
    expect(() => parse([...GUIDE(), run(2, 100, 40, 60, 0, 'CATERING')])).toThrow(/unknown line/);
    expect(() => parse(without('Lemonade - Jug'))).toThrow(/listed row "Lemonade - Jug" is not in the guide/);
    expect(() => parse(without('Kid’s Combo (Maryland)'))).toThrow(/listed row "Kid’s Combo \(Maryland\)" is not in the guide/);
    expect(() => parse([...GUIDE(), ...row(2, 600, 'Pink Lemonade - Jug', '1 gallon', '1,0,0,0,0,0,0,0,0,0,-', -3)])).toThrow(/not in JUG_ROWS/);
    expect(() => parse(GUIDE().map((l) => l.replace('\tSat Fat (g)', '\tSaturated Fat (g)')))).toThrow(/header is not HEADER/);
    expect(() => parse([...GUIDE(), ...row(2, 500, 'Coleslaw', '3.1 oz (87 g)', '90,6,1,0,0,310,10,2,8,1,E', 17)])).toThrow(/sits under no column/);
    expect([...JUG_ROWS].length + [...REGIONAL_ROWS].length).toBe(5);
  });
  it('names its one source and spot checks, within the fetch limit', () => {
    expect(canes.sources).toHaveLength(1);
    expect(canes.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(canes.sources[0]).toMatchObject({ id: 'nutrition', kind: 'pdf', landingUrl: 'https://www.raisingcanes.com/allergens/', file: 'raising-canes-us.tsv' });
    expect(canes.spotChecks.length).toBeGreaterThanOrEqual(6);
    expect(canes.spotChecks.every((s) => s.itemKey!.startsWith('raising-canes-') && s.observed.addedSugarG === null)).toBe(true);
    expect(readGuide(tsv()).rows).toHaveLength(13);
  });
});
