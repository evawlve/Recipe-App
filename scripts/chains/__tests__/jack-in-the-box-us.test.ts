import jitb, { CUT_NAMES, FOOTERS, HEADER, LEFT_OUT_SECTIONS, SECTIONS, TITLE, cleanName, readItems, readPoster } from '../adapters/jack-in-the-box-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// A small synthetic poster in the shape of pdf-text.ts's TSV of Jack in the Box's one-page "2026 NUTRITION FACTS" PDF (never a
// copy of the real one). Number columns after the allergen letters: Serving Size, kcal, fat kcal, fat, sat fat, trans fat, chol,
// sodium, potassium, carbs, fiber, sugar, protein; each number is centred 3.5 pt left of its rotated label; the right table's
// numbers sit 595 pt right of the left table's. "_" is a blank cell.
const LABEL_X = [261.0, 292.1, 322.3, 351.3, 380.4, 408.3, 434.1, 460.6, 489.5, 521.3, 550.5, 574.3, 597.2, 621.4];
const run = (y: number, x: number, w: number, text: string, r = 0): string => [1, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
const labels = (): string[] => HEADER.flatMap((t, i) => (i === 1
  ? [run(1492.1, LABEL_X[i], 4, 'S', 1), run(1496.1, LABEL_X[i], 10, 'erving', 1), run(1506.9, LABEL_X[i], 12, 'Size (', 1), run(1521.5, LABEL_X[i], 3, 'g', 1), run(1531.6, LABEL_X[i], 3, ')', 1)]
  : [run(1492.1, LABEL_X[i], 40, t, 1)]));
const nums = (y: number, values: string, off = 0): string[] => values.split(' ').flatMap((v, i) => {
  if (v === '_') return [];
  const w = 3.7 * v.length;
  return [run(y, LABEL_X[i + 1] - 3.5 - w / 2 + off, w, v)];
});
const name = (y: number, text: string, off = 0): string => run(y, 65.3 + off, 4.5 * text.length, text);
const allergens = (y: number, text: string, off = 0): string => run(y, 248.4 + off, 20, text);
// `off` moves the name; the allergens and numbers of the right table sit 595 pt right of the left table's.
const row = (y: number, n: string, al: string, values: string, off = 0): string[] => {
  const t = off ? 595 : 0;
  return [name(y, n, off), ...(al ? [allergens(y - 0.7, al, t)] : []), ...nums(y - 0.7, values, t)];
};
const heading = (y: number, text: string, off = 0): string => name(y, text, off);
const R = 599.2; // the right table's name column, 664.5 - 65.3

const LEFT = [
  heading(1466.3, SECTIONS[0][0]),
  ...row(1455.3, 'Jr. Jumbo Jack®^', 'SEMWss', '151 400 230 25 6 0.5 30 700 210 31 1 5 14'),
  run(1414.2, 65.4, 120, '* Nutrition information does not'), run(1407.2, 65.4, 150, 'include salad dressing or crunchy toppings.'),
  heading(1388.4, SECTIONS[0][1]),
  // A fragmented name: "Jumbo" and "Jack®^" 1.6 pt apart (a space), "Jack" itself in two touching runs.
  run(1377.2, 65.4, 18.3, 'Jumbo'), run(1377.2, 85.3, 8.0, 'Ja'), run(1377.2, 93.3, 12.0, 'ck®^'), allergens(1376.5, 'SEWMss'),
  ...nums(1376.5, '216 520 300 33 10 1.5 60 700 370 32 2 6 23'),
  ...row(1366.0, 'Jr. Jumbo Jack®^', 'SEMWss', '151 400 230 25 6 0.5 30 700 210 31 1 5 14'),
  ...row(1355.0, 'Jumbo Jack® Cheeseburger^', 'SEMWss', '38 600 360 40 14 1.5 80 1110 400 33 2 6 28'),
  // Saturated fat printed as one run "1 4" (a kerning space); trans fat as three touching runs "1", ".", "5".
  name(1344.0, 'Sourdough Jack®'), allergens(1343.3, 'SEMW'), ...nums(1343.3, '224 690 400 44 _ _ 90 1300 430 39 3 7 33'),
  run(1343.3, LABEL_X[5] - 3.5 - 3.7, 7.4, '1 4'),
  run(1343.3, LABEL_X[6] - 3.5 - 3.8, 2.3, '1'), run(1343.3, LABEL_X[6] - 3.5 - 1.5, 1.6, '.'), run(1343.3, LABEL_X[6] - 3.5 + 0.1, 3.7, '5'),
  heading(1300.0, SECTIONS[0][2]), heading(1290.0, SECTIONS[0][3]), heading(1280.0, SECTIONS[0][4]),
  // The name 2.7 pt BELOW its numbers, and a blank Serving Size.
  ...nums(1272.7, '_ 510 260 29 10 0.5 40 1690 210 49 3 5 14'), name(1270.0, 'Stuffed Jalapeños (7 pc.)'), allergens(1272.7, 'MW'),
  // A row whose name the poster draws as artwork: numbers only.
  ...nums(1259.0, '_ 45 0 0 0 0 0 0 10 1 10 0'),
  // Potassium "3" and "0" 3.8 pt apart: a missing glyph.
  name(1248.0, 'Taco, Tiny (13 pc.)'), allergens(1247.3, 'W'), ...nums(1247.3, '169 460 190 21 3.5 0 50 670 _ 53 5 2 14'),
  run(1247.3, LABEL_X[9] - 3.5 - 6.0, 3.7, '3'), run(1247.3, LABEL_X[9] - 3.5 + 1.5, 3.7, '0'),
  ...row(1237.0, 'Mayonnaise (0.25 oz.)', 'E', '11 80 80 _ 1.5 0 5 55 0 0 0 0 0'),
  heading(1200.0, SECTIONS[0][5]),
  ...row(1190.0, 'Extreme Sausage® Sandwich^', 'SMW', '68 260 120 14 7 0 0 690 75 25 2 2 5'),
  heading(1150.0, SECTIONS[0][6]),
  ...row(1140.0, 'Two Tacos', 'SMW', '167 350 170 19 6 0.5 25 770 360 33 5 2 12'),
  run(1100.0, 65.4, 60, FOOTERS[0]), run(1090.0, 65.4, 60, 'F - Fish'),
];
const RIGHT = [
  heading(1560.3, SECTIONS[1][0], R),
  run(1549.0, 664.5, 6.0, 'M'), run(1549.0, 670.5, 6.4, 'ini'), run(1549.0, 678.5, 4.9, 'C'), run(1549.0, 683.4, 9.2, 'hur'),
  run(1549.0, 692.6, 2.3, 'r'), run(1549.0, 694.9, 25.6, 'os (5 pc.)'), allergens(1548.9, 'SEMW', 595), ...nums(1548.9, '86 350 170 18 3.5 0 5 280 55 42 2 12 4', 595),
  heading(1408.1, SECTIONS[1][1], R),
  ...row(1397.8, 'Breakfast Jack®^', 'SEMWss', '132 350 170 18 6 0 240 840 190 30 1 4 16', R),
  heading(1266.7, SECTIONS[1][2], R),
  ...row(1255.5, 'Jumbo Jack® Cheeseburger^', 'SEMWss', '238 600 360 40 14 1.5 80 1110 400 33 2 6 28', R),
  heading(1071.2, SECTIONS[1][3], R), heading(1016.9, SECTIONS[1][4], R),
  ...row(1005.7, 'Sweet N', '', '21 35 0 0 0 0 0 120 15 8 0 7 0', R),
  heading(873.6, SECTIONS[1][5], R), heading(775.6, SECTIONS[1][6], R), heading(634.6, SECTIONS[1][7], R),
  ...row(368.0, 'Dasani® Water Bottle', '', '500 0 0 0 0 0 -- 0 0 0 0 0 0', R),
  run(311.1, 787.9, 250, FOOTERS[1]),
  run(143.6, 665.3, 500, 'supplies. Products in test are not included. The ingredient and nutrient information contained in this analysis is effective as'),
  run(136.1, 665.3, 500, 'of November 2026. Jack in the Box restaurants will update and revise the information periodically.'),
];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=1 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const TOP = run(1588.6, 125.4, 1054.2, TITLE);
const tsv = (lines: string[] = [TOP, ...labels(), ...LEFT, ...RIGHT]): string => `${HEAD}\n${lines.join('\n')}\n`;
const ALL = [TOP, ...labels(), ...LEFT, ...RIGHT];
const parse = (lines?: string[]) => jitb.parse({ nutrition: tsv(lines) });
const replace = (from: string, to: string[]): string[] => ALL.flatMap((l) => (l === from ? to : [l]));

describe('jack-in-the-box-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads each number column into its panel field (fat kcal and potassium read, not stored), both tables, grams, no added sugar; the fine print dates it', () => {
    expect(byKey.get('jack-in-the-box-jumbo-jack')).toMatchObject({
      name: 'Jumbo Jack', variant: null, servingG: 216, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 520, fatG: 33, satFatG: 10, transFatG: 1.5, cholesterolMg: 60, sodiumMg: 700, carbsG: 32, fiberG: 2, sugarG: 6, proteinG: 23, addedSugarG: null },
    });
    expect(byKey.get('jack-in-the-box-mini-churros-5-pc')).toMatchObject({ name: 'Mini Churros (5 pc.)', servingG: 86, panel: { kcal: 350, sugarG: 12, proteinG: 4 } });
    expect(components).toEqual([]);
    expect(items.map((i) => i.key).sort()).toEqual([
      'jack-in-the-box-breakfast-jack', 'jack-in-the-box-dasani-water-bottle', 'jack-in-the-box-jr-jumbo-jack', 'jack-in-the-box-jumbo-jack',
      'jack-in-the-box-mini-churros-5-pc', 'jack-in-the-box-sourdough-jack', 'jack-in-the-box-stuffed-jalapenos-7-pc', 'jack-in-the-box-two-tacos',
    ]);
    expect(jitb.sourceDate?.('nutrition', tsv())).toBe('2026-11-01');
  });
  it('joins glyph fragments; a name off its numbers by 2.7 pt is one row; "1 4" reads 14; "1" "." "5" reads 1.5; "--" and a blank Serving Size are null', () => {
    expect(byKey.get('jack-in-the-box-sourdough-jack')?.panel).toMatchObject({ satFatG: 14, transFatG: 1.5 });
    expect(byKey.get('jack-in-the-box-stuffed-jalapenos-7-pc')).toMatchObject({ name: 'Stuffed Jalapeños (7 pc.)', servingG: null, panel: { kcal: 510, proteinG: 14 } });
    expect(byKey.get('jack-in-the-box-dasani-water-bottle')).toMatchObject({ name: 'Dasani Water Bottle', servingG: 500, panel: { kcal: 0, cholesterolMg: null, sodiumMg: 0 } });
    expect(cleanName('Jumbo Jack® Cheeseburger^')).toBe('Jumbo Jack Cheeseburger');
    expect(cleanName('Wheat Caesar Croutons#')).toBe('Wheat Caesar Croutons');
  });
  it('copies: one name is one item when every copy agrees; a disagreeing name, a split cell, a blank cell and a cut name are left out; the Breakfast table is left out whole; an unnamed row is an orphan', () => {
    const r = readItems(tsv());
    expect(r.leftOut).toEqual([
      { name: 'Extreme Sausage Sandwich', reason: 'section Breakfast' },
      { name: 'Taco, Tiny (13 pc.)', reason: 'Snacks & Sides: split cell "Potassium (mg)"' },
      { name: 'Mayonnaise (0.25 oz.)', reason: 'Snacks & Sides: blank cell "Total Fat (g)"' },
      { name: 'Jumbo Jack Cheeseburger', reason: 'Jack’s Deals: copies disagree' },
      { name: 'Sweet N', reason: 'name cut' },
    ]);
    expect(r.orphans).toEqual(['left 1259: 45 0 0 0 0 0 0 10 1 10 0']);
    expect(byKey.get('jack-in-the-box-jr-jumbo-jack')?.panel.kcal).toBe(400);
    expect(byKey.get('jack-in-the-box-breakfast-jack')?.panel.kcal).toBe(350);
    expect([...LEFT_OUT_SECTIONS]).toEqual(['Breakfast']);
    expect([...CUT_NAMES]).toEqual(['Sweet N']);
    expect(readPoster(tsv()).rows.filter((x) => x.section === 'Breakfast').map((x) => x.name)).toEqual(['Extreme Sausage® Sandwich^']);
  });
  it('a copy that agrees on every number keeps the first; a later disagreeing copy drops the name', () => {
    const kcal = (v: string): string => run(1365.3, LABEL_X[2] - 3.5 - 5.55, 11.1, v);
    expect(ALL).toContain(kcal('400'));
    const lines = replace(kcal('400'), [kcal('401')]);
    expect(parse(lines).items.map((i) => i.key)).not.toContain('jack-in-the-box-jr-jumbo-jack');
  });
  it('throws on a body that is not a one-page pdf-text TSV, changed column labels, a changed title, an unknown line, a run under no column, a heading out of order, no footer, and not one date', () => {
    expect(() => jitb.parse({ nutrition: '%PDF-1.3\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => jitb.parse({ nutrition: tsv().replace('pages=1', 'pages=2') })).toThrow(/2 pages, not 1/);
    expect(() => parse(replace(run(1492.1, LABEL_X[2], 40, HEADER[2], 1), [run(1492.1, LABEL_X[2], 40, 'Calories', 1)]))).toThrow(/column labels are not HEADER/);
    expect(() => parse(replace(TOP, [run(1588.6, 125.4, 1054.2, '2027 NUTRITION FACTS')]))).toThrow(/top line is "2027 NUTRITION FACTS"/);
    expect(() => parse([...ALL, run(1120.0, 65.4, 40, 'Limited Time')])).toThrow(/unknown line "Limited Time"/);
    expect(() => parse([...ALL, run(1140.7, 336.0, 3.7, '9')])).toThrow(/run "9" at x 336 sits under no column/);
    expect(() => parse(ALL.filter((l) => l !== heading(1290.0, SECTIONS[0][3])))).toThrow(/heading "Snacks & Sides" out of order/);
    expect(() => parse(ALL.filter((l) => l !== run(1100.0, 65.4, 60, FOOTERS[0]) && l !== run(1090.0, 65.4, 60, 'F - Fish')))).toThrow(/left table has no footer/);
    expect(() => jitb.sourceDate?.('nutrition', tsv([...ALL, run(120.0, 665.3, 300, 'and is effective as of December 2026.')]))).toThrow(/2 "effective as of" dates/);
    expect(() => parse([...ALL, ...row(1130.0, 'Two  Tacos^', 'SMW', '167 350 170 19 6 0.5 25 770 360 33 5 2 12'), ...row(1120.0, 'Two-Tacos', 'SMW', '1 350 170 19 6 0.5 25 770 360 33 5 2 12')])).toThrow(/jack-in-the-box-two-tacos comes from two names/);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; eight full-label spot checks', () => {
    expect(jitb.sources).toEqual([expect.objectContaining({ id: 'nutrition', kind: 'pdf', landingUrl: 'https://www.jackinthebox.com/menu', file: 'jack-in-the-box-us.tsv' })]);
    expect(jitb.sources[0].url).toMatch(/^https:\/\/cdn\.sanity\.io\/files\/j2jr32rk\/content-production\/5cbdb27f7f3cd5978732e01d566d4e11e064f0e4\.pdf$/);
    expect(jitb.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(jitb.route).toBe('pdf');
    expect(jitb.spotChecks).toHaveLength(8);
    for (const sc of jitb.spotChecks) expect(sc.observed.addedSugarG).toBeNull();
    for (const sc of jitb.spotChecks) expect(sc.where).toMatch(/: a PARSE check, not a second source$/);
  });
});
