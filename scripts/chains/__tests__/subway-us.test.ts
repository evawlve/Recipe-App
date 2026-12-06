import subway, { GROUP_RULES, HEADER, NOTES, SOURCE_ERRORS, readGuide } from '../adapters/subway-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// A small synthetic guide in the shape of pdf-text.ts's TSV of the Subway PDF (never a copy of the real one).
// Cells: serving g, kcal, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugars, added sugars, protein, vit A, vit C, calcium, iron.
const LABEL_X = [285.3, 303.4, 321.6, 339.7, 357.8, 375.9, 394.0, 412.2, 430.3, 448.4, 466.5, 484.7, 502.8, 520.9, 539.0, 557.2];
const run = (page: number, y: number, x: number, w: number, r: 0 | 1, text: string): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
const head = (y: number, text: string, note?: string): string[] => [run(PAGE, y, 52.3, 60, 0, text), ...(note ? [run(PAGE, y + 0.2, 271.9, 200, 0, note)] : [])];
// The name prints 0.2 pt below its numbers; each number is 6.5 wide and centred 5.35 left of its label's x, as in the guide.
const row = (y: number, name: string, cells: string, shift = 0): string[] => [
  run(PAGE, y, 52.3, 60, 0, name),
  ...cells.split(' ').map((v, i) => run(PAGE, y + 0.2, LABEL_X[i] - 5.35 - 3.25 + shift, 6.5, 0, v)),
];
let PAGE = 1;
const at = (p: number, lines: () => string[]): string[] => { PAGE = p; return lines(); };
const STEAK = '192 510 25 9 1 85 1320 43 2 5 3 28 10 6 10 20';
const ROWS = {
  steak: () => row(590, '6" Steak Philly', STEAK),
  freshHam: () => row(560, '6" Black Forest Ham', '219 280 5 1 0 30 850 42 4 7 5 19 30 15 2 15'),
  kids: () => row(540, 'Black Forest Ham', '137 180 3 1 0 15 480 28 3 4 3 11 20 10 2 10'),
  wrap: () => row(500, 'Turkey & Ham **', '318 620 28 7 0 80 1810 56 3 5 2 36 20 6 20 30'),
  bowl: () => row(470, 'Meatball Marinara with MVP Parmesan Vinaigrette®', '541 850 63 24 1 115 2250 36 8 14 6 40 90 60 45 25'),
  egg: () => row(430, '6" Egg & Cheese', '174 440 22 6 0 250 810 42 2 3 2 18 8 0 8 20'),
  pizza: () => row(400, 'Cheese', '293 700 22 9 1 50 1370 95 4 8 3 29 30 8 40 35'),
  slider: () => row(380, 'Ham & Jack (includes Pepper Jack Cheese)**', '71 160 4 2 0 20 550 21 <1 2 2 10 0 0 4 8'),
  wrapBread: () => row(340, '9" Wrap (Pocket)', '52 150 3 1 0 0 340 26 <1 0 0 4 0 0 6 10'),
  banana: () => row(310, 'Banana Peppers (3 rings)', '4 0 0 0 0 0 65 0 0 0 0 0 0 6 0 0'),
  steakPart: () => row(280, 'Steak (no cheese)', '71 110 5 2 0 55 450 2 0 1 1 17 0 0 0 6'),
  pepperoni: () => row(270, 'Pepperoni, (3 slices)', '18 80 7 3 0 20 290 1 0 0 0 3 0 4 0 2'),
};
const DOUBLE = 'Double values for footlong nutrition information (one footlong=two 6" servings)';
const GUIDE = (): string[] => [
  ...at(1, () => [
    run(1, 716.0, 292.6, 200.9, 0, 'U.S. NUTRITION INFORMATION'), run(1, 706.1, 368.1, 49.9, 0, 'October 2026'),
    run(1, 631.5, 52.3, 202.8, 0, '2,000 calories a day is used for general nutrition advice, but calorie needs vary.'),
    ...HEADER.map((t, i) => run(1, 630.0, LABEL_X[i], 40, 1, t)),
    ...head(620, 'SANDWICHES'), ...head(611, '6" Sandwiches', DOUBLE), ...head(603, 'Cheesesteaks'), ...ROWS.steak(),
    ...head(570, 'Fresh Fit®', 'Values include multigrain bread and all the fresh vegetables'), ...ROWS.freshHam(),
    ...head(550, "Kids' Mini Sub", 'Values include mini multigrain bread and all the fresh vegetables'), ...ROWS.kids(),
    ...head(520, 'WRAPS'), ...head(515, 'Wraps', 'Values include 12" wrap, cheese, select fresh vegetables and footlong meat portion'), ...head(508, 'Local Favorites **'), ...ROWS.wrap(),
    ...head(490, 'PROTEIN BOWLS'), ...head(480, 'PROTEIN BOWLS'), ...ROWS.bowl(),
  ]),
  ...at(3, () => [
    ...head(450, 'BREAKFAST & PIZZA & SLIDERS'), run(3, 444.0, 271.9, 200, 0, 'Values include 6" Artisan Flatbread, egg and American cheese. Double values for footlong nutrition information'),
    ...head(440, 'Egg Patty on 6" Artisan Flatbread **'), run(3, 436.0, 271.9, 100, 0, '(one footlong=two 6" servings)'), ...ROWS.egg(),
    ...head(410, '8" Pizza**'), ...ROWS.pizza(), ...head(390, 'Sliders'), ...ROWS.slider(),
    ...head(360, 'BREADS & INGREDIENTS'), ...head(350, 'Breads', DOUBLE), ...ROWS.wrapBread(),
    ...head(320, 'Vegetables', 'Amount on 6" sandiwch or wrap'), ...ROWS.banana(),
    ...head(290, 'Individual Proteins', 'Amount on 6" sub or salad, double values for footlong or wrap'), ...ROWS.steakPart(), ...ROWS.pepperoni(),
  ]),
  ...at(4, () => [run(4, 578.0, 52.3, 100, 0, '**At participating locations.'), run(4, 569.6, 52.3, 3, 0, '1')]),
];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=4 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = GUIDE()): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => subway.parse({ nutrition: tsv(lines) });
const swap = (from: string[], to: string[]): string[] => GUIDE().flatMap((l) => (l === from[0] ? to : from.includes(l) ? [] : [l]));
const on = <T>(p: number, f: () => T): T => { PAGE = p; return f(); };

describe('subway-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));
  const comp = new Map(components.map((c) => [c.key, c]));

  it('reads each number column into its panel field (the printed grams, added sugars included, "<1" as null); the printed month is the date', () => {
    expect(byKey.get('subway-6-inch-steak-philly')).toMatchObject({
      name: '6-Inch Steak Philly', variant: null, servingG: 192, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 510, fatG: 25, satFatG: 9, transFatG: 1, cholesterolMg: 85, sodiumMg: 1320, carbsG: 43, fiberG: 2, sugarG: 5, addedSugarG: 3, proteinG: 28 },
    });
    expect(byKey.get('subway-6-inch-steak-philly')).not.toHaveProperty('availability');
    expect(byKey.get('subway-ham-and-jack-slider')).toMatchObject({ name: 'Ham & Jack Slider', variant: null, servingG: 71, panel: { kcal: 160, fiberG: null }, availability: 'regional' });
    expect(items).toHaveLength(8);
    expect(subway.sourceDate?.('nutrition', tsv())).toBe('2026-10-01');
    expect(subway.sourceDate?.('nutrition', tsv(GUIDE().filter((l) => !l.endsWith('\tOctober 2026'))))).toBeNull();
  });
  it('a 6" serving reads "6-Inch"; Fresh Fit and kids are their own keys; a wrap, a bowl, a breakfast bread and the 8" pizza carry their dish word; "**" is regional', () => {
    expect(byKey.get('subway-6-inch-black-forest-ham-fresh-fit')).toMatchObject({ name: '6-Inch Black Forest Ham', variant: 'menu=fresh fit', panel: { kcal: 280 } });
    expect(byKey.get('subway-black-forest-ham-mini-sub-kids')).toMatchObject({ name: 'Black Forest Ham Mini Sub', variant: 'menu=kids', panel: { kcal: 180 } });
    expect(byKey.get('subway-turkey-and-ham-wrap')).toMatchObject({ name: 'Turkey & Ham Wrap', variant: 'style=wrap', availability: 'regional' });
    expect(byKey.get('subway-meatball-marinara-protein-bowl-with-mvp-parmesan-vinaigrette')).toMatchObject({ name: 'Meatball Marinara Protein Bowl with MVP Parmesan Vinaigrette', variant: 'style=protein bowl' });
    expect(byKey.get('subway-6-inch-egg-and-cheese-on-artisan-flatbread')).toMatchObject({ name: '6-Inch Egg & Cheese on Artisan Flatbread', variant: 'bread=artisan flatbread', availability: 'regional' });
    expect(byKey.get('subway-cheese-pizza')).toMatchObject({ name: 'Cheese Pizza', variant: 'size=8 inch', servingG: 293, availability: 'regional' });
    expect(items.some((i) => /footlong/i.test(i.name))).toBe(false);
  });
  it('the ingredient rows are components with one printed portion: a count leaves the name and is the label; removal keys drop the parentheses', () => {
    expect(components).toHaveLength(4);
    expect(comp.get('subway-9-inch-wrap-pocket')).toMatchObject({ name: '9-Inch Wrap (Pocket)', removalKeys: ['9-inch wrap'], portions: [{ label: '1 bread', grams: 52, sourceId: 'nutrition', panel: { kcal: 150, fiberG: null } }] });
    expect(comp.get('subway-banana-peppers')).toMatchObject({ name: 'Banana Peppers', removalKeys: ['banana peppers'], portions: [{ label: '3 rings', grams: 4 }] });
    expect(comp.get('subway-steak-no-cheese')).toMatchObject({ name: 'Steak (no cheese)', removalKeys: ['steak'], portions: [{ label: '6 inch sandwich', grams: 71 }] });
    expect(comp.get('subway-pepperoni')).toMatchObject({ name: 'Pepperoni', portions: [{ label: '3 slices', grams: 18 }] });
    expect(Object.values(GROUP_RULES).filter((r) => r.kind === 'component')).toHaveLength(6);
    expect(SOURCE_ERRORS.size).toBe(0);
    expect(NOTES.has(DOUBLE)).toBe(true);
    expect(readGuide(tsv()).legend).toBe(true);
  });
  it('throws on a body that is not a pdf-text TSV, a moved header, a rotated run past page 1, a number under no column, a missing number, an unknown line, more saturated than total fat, two panels on one key, a 6" group row without 6", and "**" without its legend', () => {
    const all = GUIDE();
    expect(() => subway.parse({ nutrition: '%PDF-1.7\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse(all.map((l) => (l === run(1, 630.0, LABEL_X[1], 40, 1, 'Calories') ? run(1, 630.0, LABEL_X[1], 40, 1, 'Energy') : l)))).toThrow(/the page 1 header is not HEADER/);
    expect(() => parse([...all, run(2, 630.0, 285.3, 40, 1, 'Serving Size (g)')])).toThrow(/a rotated run outside page 1/);
    expect(() => parse(swap(on(1, ROWS.steak), on(1, () => row(590, '6" Steak Philly', STEAK, 9))))).toThrow(/"6" Steak Philly" \(page 1\) cell "192" sits under no column/);
    expect(() => parse(all.filter((l) => l !== on(1, ROWS.steak)[5]))).toThrow(/"6" Steak Philly" \(page 1\) has no number under "Trans Fat \(g\)\*"/);
    expect(() => parse([...all, run(3, 300.5, 52.3, 60, 0, 'Party Platters')])).toThrow(/unknown line "Party Platters" on page 3/);
    expect(() => parse(swap(on(1, ROWS.kids), on(1, () => row(540, 'Black Forest Ham', '137 180 3 9 0 15 480 28 3 4 3 11 20 10 2 10'))))).toThrow(/more saturated or trans fat than total fat/);
    expect(() => parse([...all, ...on(1, () => row(585, '6" Steak Philly', '192 520 25 9 1 85 1320 43 2 5 3 28 10 6 10 20'))])).toThrow(/subway-6-inch-steak-philly comes from two rows with different panels/);
    expect(() => parse(swap(on(1, ROWS.steak), on(1, () => row(590, 'Steak Philly', STEAK))))).toThrow(/"Steak Philly" under 6" Sandwiches is not printed as a 6" serving/);
    expect(() => parse(all.filter((l) => !l.endsWith('\t**At participating locations.')))).toThrow(/carries "\*\*" but the legend is not printed/);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; eight full-label spot checks', () => {
    expect(subway.sources).toEqual([expect.objectContaining({ id: 'nutrition', kind: 'pdf', url: 'https://media.subway.com/dam/urn:aaid:aem:f20a4541-8c88-496b-940d-4aa8318cae26/original/as/us-nutrition-en.pdf', landingUrl: 'https://www.subway.com/en-us/menunutrition/nutrition', file: 'subway-us.tsv' })]);
    expect(subway.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(subway.route).toBe('pdf');
    expect(subway.chainName).toBe('Subway');
    expect(subway.spotChecks).toHaveLength(8);
    for (const sc of subway.spotChecks) expect(sc.where).toMatch(/: a PARSE check, not a second source$/);
  });
});
