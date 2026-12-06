import cava, { FURNITURE, SOURCE_ERRORS, readGuide } from '../adapters/cava-us';

// A small synthetic guide in the shape of pdf-text.ts's TSV of the CAVA PDF (never a copy of the real one).
// Cells: kcal, kcal from fat, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein.
const COLS = [188.5, 225.2, 261.5, 298.6, 336.25, 373.8, 411.5, 448.9, 485.7, 522.05, 561.9];
const run = (page: number, y: number, x: number, w: number, text: string): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), 0, text].join('\t');
const labels = (page: number, y: number): string[] => [
  ...([[220.0, 10.4, 'Cal.'], [254.5, 14.0, 'Total'], [293.2, 10.8, 'Sat.'], [323.5, 16.7, 'Trans.'], [340.8, 8.2, 'fat'], [401.0, 21.0, 'Sodium'],
    [441.6, 14.6, 'Carb.'], [478.5, 14.3, 'Fiber'], [514.0, 16.1, 'Sugar'], [551.8, 20.1, 'Protein']] as [number, number, string][]).map(([x, w, t]) => run(page, y, x, w, t)),
  ...(page === 1 ? [run(page, y - 2.8, 31.8, 22.0, 'Recipe')] : []),
  run(page, y - 2.8, 183.3, 10.4, 'Cal.'), run(page, y - 2.8, 360.2, 14.2, 'Chol.'), run(page, y - 2.8, 375.0, 12.4, '(mg)'),
  ...([[213.8, 13.5, 'from'], [227.8, 8.8, 'Fat'], [253.2, 8.8, 'Fat'], [262.5, 7.4, '(g)'], [290.3, 8.8, 'Fat'], [299.6, 7.4, '(g)'], [332.6, 7.4, '(g)'],
    [405.3, 12.4, '(mg)'], [445.2, 7.4, '(g)'], [482.0, 7.4, '(g)'], [518.3, 7.4, '(g)'], [558.2, 7.4, '(g)']] as [number, number, string][]).map(([x, w, t]) => run(page, y - 5.5, x, w, t)),
];
const cells = (page: number, y: number, v: string): string[] => v.split(' ').map((t, i) => run(page, y, COLS[i] - 4, 8, t));
const row = (page: number, y: number, name: string, v: string): string[] => [run(page, y, 31.9, 80, name), ...cells(page, y, v)];
const head = (page: number, y: number, text: string): string => run(page, y, 31.3, 60, text);
const BOWL = '830 440 49 12 0 155 2010 62 12 12 41';
const ROWS = {
  bowl: () => row(1, 640, 'Harissa Avocado Bowl', BOWL),
  pita: () => row(1, 610, 'Spicy Chicken + Avocado', '930 430 48 11 0 155 2290 80 13 13 48'),
  chicken: () => row(1, 580, 'Grilled Chicken', '250 120 13 3 0 150 670 3 1 0 28'),
  kidsChicken: () => row(1, 550, 'Kids Chicken', '120 60 7 1.5 0 75 330 1 1 0 14'),
  kidsChips: () => row(1, 536, 'Kids Pita Chips', '140 40 4 0.5 0 0 310 20 2 1 5'),
  crisps: () => row(1, 506, 'Pita Crisps', '70 70 11 1.5 0 0 25 6 0 0 1'),
  feta: () => [run(1, 478.1, 64.3, 3.4, '®'), ...row(1, 476, 'Crazy Feta', '70 50 6 3 0 15 230 1 0 0 4')],
  cookie: () => [run(1, 449.9, 31.7, 64.4, 'Whisked! Salted Dark'), ...cells(1, 446, '240 120 13 7 0 35 115 31 3 17 4'), run(1, 442.1, 31.7, 65.7, 'Chocolate Oat Cookie')],
  lemonKids: () => row(1, 410, 'Classic Lemonade - Kids (12 oz)', '200 0 0 0 0 0 0 52 0 50 0'),
  lemonSmall: () => row(1, 396, 'Classic Lemonade - Small (16 oz)', '260 0 0 0 0 0 0 69 0 66 0'),
  lemonCa: () => row(1, 382, 'Classic Lemonade (CA) - Large (22oz)', '290 0 0 0 0 0 0 75 0 71 0'),
  bottled: () => row(1, 368, 'Maine Root Soda (Bottled)', '145 0 0 0 0 0 35 35 0 35 0'),
};
const GUIDE = (): string[] => [
  run(1, 754.1, 131.2, 253.1, 'NUTRITION AND ALLERGEN GUIDE'), run(1, 695.4, 498.6, 85.3, 'See page 4 for Allergen Guide.'),
  ...labels(1, 678.6),
  head(1, 655, 'CURATED BOWLS'), ...ROWS.bowl(), head(1, 625, 'CURATED PITAS'), ...ROWS.pita(),
  head(1, 595, 'MAINS'), ...ROWS.chicken(), head(1, 565, 'KIDS MEAL'), ...ROWS.kidsChicken(), ...ROWS.kidsChips(),
  head(1, 521, 'TOPPINGS'), ...ROWS.crisps(), head(1, 491, 'DIPS + SPREADS'), ...ROWS.feta(),
  head(1, 461, 'SIDES'), ...ROWS.cookie(), head(1, 425, 'DRINKS*'), ...ROWS.lemonKids(), ...ROWS.lemonSmall(), ...ROWS.lemonCa(), ...ROWS.bottled(),
  run(2, 756.6, 27.0, 78.6, 'Allergen Guide'), run(2, 700.0, 27.0, 50.0, 'Harissa Avocado Bowl'),
];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=2 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = GUIDE()): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => cava.parse({ nutrition: tsv(lines) });
const without = (drop: string[]): string[] => GUIDE().filter((l) => !drop.includes(l));

describe('cava-us parse', () => {
  const { items, components } = parse();
  const item = (key: string) => items.find((i) => i.key === key);

  it('reads bowls, pitas (with the dish word), sides and sized drinks as items, the wrapped cookie joined', () => {
    expect(items.map((i) => i.key).sort()).toEqual([
      'cava-classic-lemonade-ca-large', 'cava-classic-lemonade-kids', 'cava-classic-lemonade-small', 'cava-harissa-avocado-bowl',
      'cava-maine-root-soda-bottled', 'cava-spicy-chicken-avocado-pita', 'cava-whisked-salted-dark-chocolate-oat-cookie',
    ]);
    expect(item('cava-spicy-chicken-avocado-pita')?.name).toBe('Spicy Chicken + Avocado Pita');
    expect(item('cava-whisked-salted-dark-chocolate-oat-cookie')?.panel).toMatchObject({ kcal: 240, fatG: 13, sugarG: 17, proteinG: 4, addedSugarG: null });
    expect(item('cava-harissa-avocado-bowl')?.panel).toMatchObject({ kcal: 830, fatG: 49, satFatG: 12, cholesterolMg: 155, sodiumMg: 2010, carbsG: 62 });
    expect(items.every((i) => i.servingG === null && i.parts.length === 0)).toBe(true);
  });

  it('takes a drink size out of the name into the variant; a (CA) mark is regional and stays in the key', () => {
    expect(item('cava-classic-lemonade-kids')).toMatchObject({ name: 'Classic Lemonade', variant: 'menu=kids' });
    expect(item('cava-classic-lemonade-small')).toMatchObject({ name: 'Classic Lemonade', variant: 'size=small' });
    expect(item('cava-classic-lemonade-ca-large')).toMatchObject({ name: 'Classic Lemonade (CA)', variant: 'size=large', availability: 'regional' });
    expect(item('cava-maine-root-soda-bottled')).toMatchObject({ variant: null });
    expect(item('cava-classic-lemonade-small')?.availability).toBeUndefined();
  });

  it('makes the builder rows components, a kids row a kids portion of its component, and drops the mark beside a name', () => {
    const c = (key: string) => components.find((x) => x.key === key);
    expect(components.map((x) => x.key).sort()).toEqual(['cava-crazy-feta', 'cava-grilled-chicken', 'cava-kids-pita-chips']);
    expect(c('cava-grilled-chicken')?.portions.map((p) => [p.label, p.grams, p.panel.kcal])).toEqual([['serving', null, 250], ['kids', null, 120]]);
    expect(c('cava-kids-pita-chips')?.portions.map((p) => p.label)).toEqual(['kids']);
    expect(c('cava-crazy-feta')).toMatchObject({ name: 'Crazy Feta', removalKeys: ['crazy feta'] });
  });

  it('leaves a SOURCE_ERRORS row out and throws when that row is no longer printed', () => {
    expect(SOURCE_ERRORS.has('Pita Crisps')).toBe(true);
    expect(components.some((x) => x.name === 'Pita Crisps')).toBe(false);
    expect(() => parse(without(ROWS.crisps()))).toThrow('SOURCE_ERRORS row "Pita Crisps" is not in the guide');
  });

  it('throws on a catering or family row nobody decided, an unknown line, a cell under no column, and a missing allergen page', () => {
    const extra = (lines: string[]) => [...GUIDE().slice(0, -2), ...lines, ...GUIDE().slice(-2)];
    expect(() => parse(extra(row(1, 340, 'Catering Bowl Kit', BOWL)))).toThrow('decide it in LEFT_OUT');
    expect(() => parse(extra([run(1, 340, 31.9, 50, 'A stray note')]))).toThrow('unknown line');
    const shifted = [run(1, 340, 31.9, 50, 'Drift'), ...cells(1, 340, BOWL).map((l, i) => (i === 4 ? run(1, 340, 345, 8, '0') : l))];
    expect(() => parse(extra(shifted))).toThrow('sits under no column');
    expect(() => parse(GUIDE().slice(0, -2))).toThrow('the allergen guide never starts');
  });

  it('reads only the nutrition pages and every page-1 furniture line is known', () => {
    expect(readGuide(tsv()).every((r) => r.page === 1)).toBe(true);
    expect(FURNITURE.has('See page 4 for Allergen Guide.')).toBe(true);
    expect(() => parse([run(1, 760, 131, 80, 'An unknown title'), ...GUIDE()])).toThrow('unknown line above the labels');
  });

  it('is one pdf source with no printed date and at least 6 spot checks', () => {
    expect(cava.sources.map((s) => [s.id, s.kind, s.file])).toEqual([['nutrition', 'pdf', 'cava-us.tsv']]);
    expect(cava.sourceDate?.('nutrition', tsv())).toBeNull();
    expect(cava.spotChecks.length).toBeGreaterThanOrEqual(6);
  });
});
