import qdoba, { HEADER, PAGES, PLACEHOLDER, SOURCE_ERRORS, TITLE, buildMenu } from '../adapters/qdoba-us';

// A small synthetic guide in the shape of pdf-text.ts's TSV of the QDOBA PDF (never a copy of the real one).
// Cells: serving, kcal, kcal from fat, fat, sat fat, trans fat, chol, carbs, fiber, sugar, protein, sodium, potassium.
const LABEL_X = [211.5, 250.4, 288.5, 326.7, 369.3, 416.2, 458.7, 496.9, 536.9, 578.9, 621.0, 663.0, 705.0, 751.2];
const run = (page: number, y: number, x: number, w: number, r: 0 | 1, text: string): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
// Each number is 8 wide and centred 2 pt left of its label's x, as in the guide; the allergen code sits at x 200.
const row = (p: number, y: number, name: string, cells: string, allergen = '-', shift = 0): string[] => [
  run(p, y, 9, 120, 0, name), run(p, y, 200, 6, 0, allergen),
  ...cells.split(' ').map((v, i) => run(p, y, LABEL_X[i + 1] - 2 - 4 + shift, 8, 0, v)),
];
const head = (p: number, y: number, text: string, flOz = false): string[] => [run(p, y, 9, 100, 0, text), ...(flOz ? [run(p, y, 240, 20, 0, 'Fl. oz.')] : [])];
const page = (p: number, lines: string[]): string[] => [
  ...HEADER.map((t, i) => run(p, 532.7, LABEL_X[i], 40, 1, t)), run(p, 538.5, 41.2, 90, 0, TITLE), run(p, 24.7, 775.2, 12, 0, `${p}of${PAGES}`), ...lines,
];
const L = {
  bacon1: (p = 1, y = 500) => row(p, y, 'Bacon (Select Locations) (1 oz.)', '28 120 80 8 3.5 0 35 1 0 0 9 430 0'),
  bacon2: () => row(1, 490, 'Bacon (Select Locations) (2 oz.)', '57 230 150 17 7 0 70 2 0 0 19 860 0'),
  vinCa: () => row(1, 480, 'Citrus Vinaigrette (1.5 oz.) (CANADA)', '43 210 190 21 3 0 0 5 0 5 0 0 0'),
  vinUs: () => row(1, 470, 'Citrus Vinaigrette (1.5 oz.) (US)', '43 100 70 8 0.5 0 0 7 0 5 0 330 0'),
  tortilla: (p = 1, y = 460) => row(p, y, 'Flour Tortilla (5.5")', '24 70 15 1.5 0.5 0 0 12 0 0 2 170 20', 'WG'),
  potatoes: () => row(1, 450, 'Seasoned Potatoes (2 oz.)', '57 100 0 0 0 0 0 12 1 1 1 240 130', 'WG'),
  queso4: () => row(1, 440, 'Three Cheese Queso (4 oz.)', '113 170 150 17 11 0 40 5 0 2 6 670 90', 'M'),
  queso2: () => row(1, 430, 'Three Cheese Queso (2 oz.)', '57 80 80 8 5 0 20 3 0 1 3 340 50', 'M'),
  bowl: () => row(1, 400, 'Chicken Queso Bowl', '468 750 290 33 15 0.5 140 74 1 4 43 1820 1040', 'M'),
  salad: () => row(1, 390, 'Impossible™ Taco Salad *select locations only*', '400 510 210 23 10 0 30 46 5 4 31 1200 1370', 'SM'),
  tacos: () => row(1, 380, 'Street Style Chicken Tacos (3) Flour', '311 550 250 28 8 0 100 48 5 5 29 1720 880', 'MWG'),
  mini: () => [run(2, 500, 9, 120, 0, `Mini Bowl ${PLACEHOLDER}`), run(2, 500, 200, 6, 0, '-'), ...LABEL_X.slice(1).map((x) => run(2, 500, x - 6, 8, 0, '-'))],
  tinga: () => row(2, 470, 'Chicken Tinga (3.5 oz)', '99 190 90 10 3 0 75 3 0 1 16 480 410'),
  fundido: () => row(2, 460, 'Queso Fundido w/ Chips', '364 930 530 59 24 1 85 86 1 5 24 1630 280', 'EMWG*'),
  coke: () => row(3, 500, 'Coca-Cola (Lrg)', '30 360 0 0 0 0 0 100 0 100 0 120 0'),
  lemonade: () => row(3, 490, 'Minute Maid Lemonade(HFCS) Reg', '20 280 0 0 0 0 0 72 0 70 0 35 60'),
  dasani: () => row(3, 460, 'Dasani Water (16.9 fl. oz.)', '16.9 0 0 0 0 0 0 0 0 0 0 0 0'),
  milk: () => row(4, 520, 'Milk, White lowfat 1% (8 fl. oz.)/ Fed Standards', '8 100 20 2.5 1.5 0 10 12 0 12 8 105 370', 'M'),
  brownieCa: () => row(4, 490, 'Double Chocolate Brownie (CANADA)', '72 320 160 18 9 0 60 38 0 26 4 100 0', 'SEMWGTP'),
  brownieUs: () => row(4, 480, 'Double Chocolate Brownie (US)', '91 390 170 19 4 0 0 49 3 36 6 150 180', 'SEMWGTP'),
  kit: () => [run(4, 450, 9, 300, 0, 'Create Your Own QDOBA Kit – Choice of protein (Feeds 4-6) (cal. 1170 - 2090)')],
  burrito: () => [run(4, 430, 9, 300, 0, 'Burrito - served with choice of tortilla, rice, beans (cal 610 - 640)')],
};
const GUIDE = (): string[] => [
  ...page(1, [...head(1, 520, 'Ingredients for Entrées'), ...L.bacon1(), ...L.bacon2(), ...L.vinCa(), ...L.vinUs(), ...L.tortilla(), ...L.potatoes(), ...L.queso4(), ...L.queso2(),
    ...head(1, 410, 'Signature Eats®'), ...L.bowl(), ...L.salad(), ...L.tacos()]),
  ...page(2, [...head(2, 510, 'Small Bites'), ...L.mini(), ...head(2, 480, 'Limited Time Offerings'), ...L.tinga(), ...L.fundido(),
    ...head(2, 440, 'Ingredients for Kids Items'), ...L.tortilla(2, 430)]),
  ...page(3, [...head(3, 520, 'Fountain Beverages (fl. oz)', true), ...L.coke(), ...L.lemonade(), ...head(3, 470, 'Bottled Beverages (fl.oz)', true), ...L.dasani()]),
  ...page(4, [...L.milk(), ...head(4, 500, 'Dessert'), ...L.brownieCa(), ...L.brownieUs(),
    ...head(4, 460, 'Create Your Own QDOBA Kit Calorie Ranges**'), ...L.kit(), ...head(4, 440, 'Menu Board Entrée Calorie Ranges**'), ...L.burrito()]),
  ...page(5, [run(5, 509, 9, 60, 0, 'Allergen Key'), run(5, 501, 9, 40, 0, 'S = Soy')]),
];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=5 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = GUIDE()): string => `${HEAD}\n${lines.join('\n')}\n`;
const without = (drop: string[]): string[] => GUIDE().filter((l) => !drop.includes(l));
const swap = (from: string[], to: string[]): string[] => GUIDE().flatMap((l) => (l === from[0] ? to : from.includes(l) ? [] : [l]));

describe('qdoba-us parse', () => {
  const { items, components, counts } = buildMenu(tsv());
  const item = (k: string) => items.find((i) => i.key === k);
  const comp = (k: string) => components.find((c) => c.key === k);

  it('reads every rule once: counts and left-out rows', () => {
    expect(counts).toEqual({ rows: 21, items: 9, components: 5, portions: 6, folded: 1, canada: 2, placeholder: 1, catering: 1, range: 1, sourceErrors: 2 });
    expect(items.map((i) => i.key).sort()).toEqual([
      'qdoba-chicken-queso-bowl', 'qdoba-coca-cola-large', 'qdoba-dasani-water-16-9oz', 'qdoba-double-chocolate-brownie', 'qdoba-impossible-taco-salad',
      'qdoba-milk-white-lowfat-1-8oz-fed', 'qdoba-minute-maid-lemonade-hfcs-regular', 'qdoba-queso-fundido-w-chips', 'qdoba-street-style-chicken-tacos-3-flour',
    ]);
  });

  it('fluid-ounce rows: servingG null, sizes from (Lrg), " Reg", (N fl. oz.) and the milk standards', () => {
    expect(item('qdoba-coca-cola-large')).toMatchObject({ name: 'Coca-Cola', variant: 'size=large', servingG: null });
    expect(item('qdoba-minute-maid-lemonade-hfcs-regular')).toMatchObject({ name: 'Minute Maid Lemonade(HFCS)', variant: 'size=regular', servingG: null });
    expect(item('qdoba-dasani-water-16-9oz')).toMatchObject({ name: 'Dasani Water', variant: 'size=16.9oz', servingG: null });
    expect(item('qdoba-milk-white-lowfat-1-8oz-fed')).toMatchObject({ name: 'Milk, White lowfat 1%', variant: 'size=8oz;standards=fed', servingG: null });
    expect(item('qdoba-chicken-queso-bowl')).toMatchObject({ servingG: 468, variant: null });
  });

  it('CANADA rows leave the menu, the (US) mark leaves the name, select locations is regional, LTO dishes are limited', () => {
    expect(item('qdoba-double-chocolate-brownie')).toMatchObject({ name: 'Double Chocolate Brownie', servingG: 91 });
    expect(item('qdoba-double-chocolate-brownie')?.panel.kcal).toBe(390);
    expect(comp('qdoba-citrus-vinaigrette')?.portions).toEqual([expect.objectContaining({ label: '1.5 oz', grams: 43 })]);
    expect(comp('qdoba-citrus-vinaigrette')?.portions[0].panel.kcal).toBe(100);
    expect(item('qdoba-impossible-taco-salad')).toMatchObject({ name: 'Impossible Taco Salad', availability: 'regional' });
    expect(item('qdoba-queso-fundido-w-chips')).toMatchObject({ availability: 'limited' });
    expect(item('qdoba-street-style-chicken-tacos-3-flour')).toMatchObject({ name: 'Street Style Chicken Tacos (3)', variant: 'tortilla=flour', servingG: 311 });
  });

  it('components: two portions of one ingredient, an equal reprint folds, an LTO portion row, SOURCE_ERRORS left out', () => {
    expect(comp('qdoba-bacon')).toMatchObject({ name: 'Bacon', removalKeys: ['bacon'] });
    expect(comp('qdoba-bacon')?.portions.map((p) => [p.label, p.grams])).toEqual([['1 oz', 28], ['2 oz', 57]]);
    expect(comp('qdoba-flour-tortilla')?.portions.map((p) => p.label)).toEqual(['5.5 inch']);
    expect(comp('qdoba-chicken-tinga')?.portions.map((p) => p.label)).toEqual(['3.5 oz']);
    expect(comp('qdoba-three-cheese-queso')?.portions.map((p) => p.label)).toEqual(['2 oz']);
    expect(comp('qdoba-seasoned-potatoes')).toBeUndefined();
    expect(SOURCE_ERRORS).toEqual(['qdoba-seasoned-potatoes|2 oz', 'qdoba-three-cheese-queso|4 oz']);
  });

  it('one portion label printed with two panels throws', () => {
    expect(() => buildMenu(tsv(swap(L.tortilla(2, 430), row(2, 430, 'Flour Tortilla (5.5")', '24 80 15 1.5 0.5 0 0 12 0 0 2 170 20', 'WG'))))).toThrow(/qdoba-flour-tortilla portion "5.5 inch" comes from two rows/);
  });

  it('each left-out rule throws when it reads nothing (stale)', () => {
    expect(() => buildMenu(tsv(without([...L.vinCa(), ...L.brownieCa()])))).toThrow(/COUNTRY rule read no CANADA row/);
    expect(() => buildMenu(tsv(without(L.mini())))).toThrow(/PLACEHOLDER rule read no row/);
    expect(() => buildMenu(tsv(without(L.kit())))).toThrow(/CATERING rule read no row/);
    expect(() => buildMenu(tsv(without(L.burrito())))).toThrow(/RANGE rule read no row/);
    expect(() => buildMenu(tsv(without(L.potatoes())))).toThrow(/1 SOURCE_ERRORS rows read, 2 listed/);
  });

  it('an unknown line, a range line with no calories, and a cell off its column all throw', () => {
    expect(() => buildMenu(tsv([...GUIDE(), run(1, 300, 400, 40, 0, 'stray')]))).toThrow(/unknown line "stray" on page 1/);
    expect(() => buildMenu(tsv(swap(L.burrito(), [run(4, 430, 9, 300, 0, 'Burrito - served with tortilla')])))).toThrow(/prints no calorie range/);
    expect(() => buildMenu(tsv(swap(L.bowl(), row(1, 400, 'Chicken Queso Bowl', '468 750 290 33 15 0.5 140 74 1 4 43 1820 1040', 'M', 3))))).toThrow(/sits under no number column/);
  });

  it('adapter identity, sources, sourceDate and full-label spot checks', () => {
    expect(qdoba).toMatchObject({ chain: 'qdoba-us', chainName: 'QDOBA', country: 'US', route: 'pdf' });
    expect(qdoba.sources).toEqual([expect.objectContaining({ id: 'nutrition', kind: 'pdf', landingUrl: 'https://www.qdoba.com/nutrition', file: 'qdoba-us.tsv' })]);
    expect(qdoba.sourceDate?.('nutrition', tsv())).toBe('2026-01-01');
    expect(qdoba.spotChecks).toHaveLength(8);
    for (const s of qdoba.spotChecks) {
      expect(s.observedAt).toBe('2026-12-06');
      expect(s.observed.addedSugarG).toBeNull();
      expect(Object.values(s.observed).filter((v) => v === null)).toHaveLength(1);
    }
    expect(qdoba.spotChecks.filter((s) => s.itemKey === null).map((s) => s.addParts[0].portionLabel)).toEqual(['3.5 oz', '4 oz']);
  });
});
