import cheesecake, { HEADER, HEADINGS, OMELETTE_FILLINGS, dispose, readGuide } from '../adapters/cheesecake-factory-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// A small synthetic guide in the shape of pdf-text.ts's TSV of The Cheesecake Factory's nutrition PDF (never a copy of the real
// one). Every one of the 74 headings is printed, in order, across pages 2-9; a few hold rows. Cells: kcal, fat kcal, fat, sat fat,
// trans fat, chol, sodium, carbs, fiber, sugar, protein (and, for a shareable, kcal per serving).
const LABEL_X = [205.3, 228.5, 247.5, 266.5, 285.8, 306.0, 328.9, 349.6, 367.4, 385.0, 403.0, 422.7];
const run = (page: number, y: string, x: number, w: number, r: 0 | 1, text: string): string => [page, y, x.toFixed(1), w.toFixed(1), r, text].join('\t');
const P = '400 180 20 8 0.5 60 900 40 3 6 20';
type Row = [string, string];
const ROWS: Record<string, Row[]> = {
  'ALL DAY BRUNCH COCKTAILS': [['Bloody Mary', '360 25 4 0.5 0 5 1180 51 23 30 6'], ['Bloody Mary (UT)', '300 25 4 0.5 0 5 1180 40 20 25 6']],
  'ISLAND FAVORITES (HI)': [['Maui Mule', '310 0 0 0 0 0 10 47 1 44 0']],
  'NON-ALCOHOLIC SPECIALTY SODAS': [['Cherry-Licious Soda', '380 140 15 10 0.5 55 15 36 0 53 1'], ['Paradise Punch', '120 0 0 0 0 0 3 31 0 29 0']],
  APPETIZERS: [['Avocado Eggrolls - Serves 2-4', '930 430 48 10 0 15 1300 111 14 38 14 230'], ['Small Lettuce Wraps', '500 150 16 4 0 60 1270 65 5 46 27 130']],
  SOUPS: [['Cup of Soup', '310-390']],
  GLAMBURGERS: [['French Fries', '530 210 23 4 0 0 1250 76 5 13 6'], ['Classic Burger', '1280 740 83 30 3 255 2520 69 4 23 61']],
  ADDITIONS: [['Avocado', '160 130 14 2 0 0 5 8 6 0 2']],
  'SALAD DRESSINGS & CONDIMENTS (Per Tbl.)': [['Ranch Dressing', '70 60 7 1.5 0 5 100 1 0 1 0']],
  'LUNCH PASTA': [['Louisiana Chicken Pasta', '1380 720 80 43 2.5 310 2790 113 7 11 53']],
  'LUNCH SOUP AND SALAD': [['Small Green Salad', '260 220 25 2 0 0 250 9 3 5 2']],
  'LUNCH SALADS': [['Small Green Salad', '260 220 25 2 0 0 250 9 3 5 2']],
  SPECIALTIES: [['Chicken Madeira', '1300 660 73 35 2 415 2390 72 9 11 89'], ['Shrimp Platter (PR)', P]],
  PASTA: [['Louisiana Chicken Pasta', '2270 1180 132 67 4 555 4660 176 10 17 98']],
  'FACTORY CREATE AN OMELETTE': [['Plain Omelette', '630 530 60 17 1 670 790 2 0 1 22'],
    ...OMELETTE_FILLINGS.map((n): Row => [n, '20 0 0 0 0 0 10 4 1 3 1']), ['California Omelette', '1090 810 91 42 2.5 810 1570 13 4 4 55']],
  CHEESECAKES: [['Original', '830 530 59 37 2 265 510 63 1 51 12'], ['Godiva Chocolate Cheesecake', '1400 950 105 66 3 380 260 110 8 96 15']],
  'CHEESECAKES AND DESSERTS': [['Pumpkin', '1040 710 79 48 2.5 330 500 76 2 60 10'], ['Hot Fudge', '280 180 20 13 0 40 20 27 3 19 3']],
  'SKINNYLICIOUS SMALL PLATES & APPETIZERS': [['Avocado Eggrolls', '930 430 48 10 0 15 1300 111 14 38 14']],
  'KIDS’ MENU': [['Kids’ Roadside Sliders', '360 150 16 6 1 60 750 30 0 6 22']],
  'HAPPY HOUR MENU': [['“Happy Hour” Burger', '1140 630 70 31 3 230 3180 72 3 26 54'], ['Margarita', '210 0 0 0 0 0 125 25 0 23 0']],
  'SELECTED WELL DRINKS': [['Well Vodka', '90 0 0 0 0 0 0 2 0 2 0'], ['Coke', '35 0 0 0 0 0 0 10 0 10 0']],
  'GLUTEN FREE APPETIZER SALADS': [['Caesar Salad', '720 590 66 14 0 50 930 19 7 9 12']],
  'GLUTEN FREE LUNCH SPECIALS': [['Lunch Cobb Salad', '1160 900 100 20 1 265 1590 22 7 12 43']],
  'GLUTEN FREE GLAMBURGERS': [['Green Salad', '160 140 16 1.5 0 0 170 5 1 3 1']],
  'GLUTEN FREE SALADS': [['Caesar Salad', '1070 890 99 22 0 75 1410 25 9 12 18']],
  'GLUTEN FREE KIDS’ MENU': [['Kids’ Grilled Chicken', '460 180 19 11 0.5 145 1600 38 5 1 33']],
};
const SUBHEAD_AFTER: Record<string, string> = { 'LUNCH SOUP AND SALAD': 'Lunch Soup and Salad' };
const ROW_STEP = 5.9;
const PAGES_OF = [2, 3, 4, 5, 6, 7, 8, 9];

/** Lays the guide out: each heading on its own line, its rows below, ~20 lines a page. */
function build(rows: Record<string, Row[]> = ROWS, edition = 'Nutritional Guide 8.26'): string[] {
  const out: string[] = [];
  const lines: { text?: string; row?: Row }[] = [];
  for (const h of HEADINGS) {
    lines.push({ text: h });
    if (SUBHEAD_AFTER[h]) lines.push({ text: SUBHEAD_AFTER[h] });
    for (const r of rows[h] ?? []) lines.push({ row: r });
  }
  // a heading printed twice gets its rows twice; the second FACTORY CREATE AN OMELETTE is the gluten-free one
  let i = 0;
  for (const page of PAGES_OF) {
    out.push(...HEADER.map((t, j) => run(page, '712.4', LABEL_X[j], 40, 1, t)));
    out.push(run(page, '29.1', 225.9, 2.9, 0, '1'), run(page, '11.9', 35.6, 50, 0, '©2026 TCF Co. LLC'));
    if (page === 2) out.push(run(2, '731.6', 135.8, 187.4, 0, 'Nutritional Guide'));
    if (page === 9) out.push(run(9, '26.8', 362.1, 60, 0, edition));
    let y = 700;
    const per = Math.ceil(lines.length / PAGES_OF.length);
    for (const l of lines.slice(i, i + per)) {
      const ys = y.toFixed(1);
      if (l.text) out.push(run(page, ys, 32, 100, 0, l.text));
      else if (l.row) {
        out.push(run(page, ys, 32, 100, 0, l.row[0]));
        l.row[1].split(' ').forEach((v, j) => out.push(run(page, ys, LABEL_X[j] - 8, 8, 0, v)));
      }
      y -= ROW_STEP;
    }
    i += per;
  }
  return out;
}
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=10 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = build()): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => cheesecake.parse({ nutrition: tsv(lines) });
const withRows = (heading: string, rows: Row[]) => build({ ...ROWS, [heading]: rows });

describe('cheesecake-factory-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));
  const comp = new Map(components.map((c) => [c.key, c]));

  it('reads each number column into its panel field under its own label; no grams, no added sugars; the edition is the source date', () => {
    expect(byKey.get('cheesecake-factory-chicken-madeira')).toMatchObject({
      name: 'Chicken Madeira', variant: null, servingG: null, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 1300, fatG: 73, satFatG: 35, transFatG: 2, cholesterolMg: 415, sodiumMg: 2390, carbsG: 72, fiberG: 9, sugarG: 11, proteinG: 89, addedSugarG: null },
    });
    expect(cheesecake.sourceDate?.('nutrition', tsv())).toBe('2026-08-01');
    // 23 distinct dishes + the two omelettes again under the gluten-free FACTORY CREATE AN OMELETTE
    expect(items).toHaveLength(25);
    expect(byKey.get('cheesecake-factory-plain-omelette-gluten-free')?.variant).toBe('diet=gluten free');
  });
  it('a shareable keeps the whole dish; " - Serves 2-4" leaves the name once the per-guest column checks; a 12th column alone is read, not checked', () => {
    expect(byKey.get('cheesecake-factory-avocado-eggrolls')).toMatchObject({ name: 'Avocado Eggrolls', variant: 'serves=2-4', panel: { kcal: 930, proteinG: 14 } });
    expect(byKey.get('cheesecake-factory-small-lettuce-wraps')?.variant).toBeNull();
    expect(byKey.get('cheesecake-factory-small-lettuce-wraps')?.panel.kcal).toBe(500);
    expect(() => parse(withRows('APPETIZERS', [['Avocado Eggrolls - Serves 2-4', '930 430 48 10 0 15 1300 111 14 38 14 300']]))).toThrow(/per serving 300 is not 930 \/ 4/);
    expect(() => parse(withRows('APPETIZERS', [['Avocado Eggrolls - Serves 2-4', '930 430 48 10 0 15 1300 111 14 38 14']]))).toThrow(/prints Serves but no per-serving column/);
  });
  it('leaves out regional rows and sections, the named source error and a printed range; the national row beside them stays', () => {
    const d = dispose(readGuide(tsv()));
    expect(d.left).toEqual({ range: ['Cup of Soup'], regional: ['Bloody Mary (UT)', 'Shrimp Platter (PR)'], 'regional-section': ['Maui Mule'], 'source-error': ['Cherry-Licious Soda'] });
    expect(byKey.has('cheesecake-factory-bloody-mary')).toBe(true);
    expect(byKey.has('cheesecake-factory-paradise-punch')).toBe(true);
    expect(() => parse(withRows('NON-ALCOHOLIC SPECIALTY SODAS', [['Cherry-Licious Soda', '380 140 15 10 0.5 55 15 70 0 53 2']]))).toThrow(/source error "Cherry-Licious Soda" now passes 4\/4\/9/);
  });
  it('lunch, kids, happy hour and the gluten-free block are menu variants with key suffixes; the plain row keeps no variant', () => {
    expect(byKey.get('cheesecake-factory-louisiana-chicken-pasta')).toMatchObject({ variant: null, panel: { kcal: 2270 } });
    expect(byKey.get('cheesecake-factory-louisiana-chicken-pasta-lunch')).toMatchObject({ variant: 'menu=lunch', panel: { kcal: 1380 } });
    expect(byKey.get('cheesecake-factory-kids-roadside-sliders-kids')).toMatchObject({ name: 'Kids’ Roadside Sliders', variant: 'menu=kids' });
    expect(byKey.get('cheesecake-factory-happy-hour-burger-happy-hour')).toMatchObject({ name: '“Happy Hour” Burger', variant: 'menu=happy hour' });
    expect(byKey.get('cheesecake-factory-coke-happy-hour')?.variant).toBe('menu=happy hour');
    expect(byKey.get('cheesecake-factory-caesar-salad-gluten-free')).toMatchObject({ variant: 'diet=gluten free', panel: { kcal: 1070 } });
    expect(byKey.get('cheesecake-factory-caesar-salad-gluten-free-appetizer')).toMatchObject({ variant: 'diet=gluten free;portion=appetizer', panel: { kcal: 720 } });
    expect(byKey.get('cheesecake-factory-lunch-cobb-salad-gluten-free-lunch')?.variant).toBe('diet=gluten free;menu=lunch');
    expect(byKey.get('cheesecake-factory-kids-grilled-chicken-gluten-free-kids')?.variant).toBe('diet=gluten free;menu=kids');
  });
  it('additions, dressings, omelette fillings, burger sides and cheesecake add-ons are component portions; the omelettes after the fillings are items', () => {
    expect(comp.get('cheesecake-factory-avocado')?.portions.map((p) => [p.label, p.panel.kcal])).toEqual([['salad addition', 160], ['omelette filling', 20], ['omelette filling, gluten free', 20]]);
    expect(comp.get('cheesecake-factory-ranch-dressing')?.portions.map((p) => p.label)).toEqual(['1 tbsp']);
    expect(comp.get('cheesecake-factory-french-fries')?.portions.map((p) => p.label)).toEqual(['burger side']);
    expect(comp.get('cheesecake-factory-green-salad')?.portions.map((p) => p.label)).toEqual(['burger side, gluten free']);
    expect(comp.get('cheesecake-factory-hot-fudge')).toMatchObject({ name: 'Hot Fudge', removalKeys: [], portions: [{ label: 'cheesecake add-on', grams: null, panel: { kcal: 280 } }] });
    expect(components).toHaveLength(OMELETTE_FILLINGS.length + 4);
    expect(byKey.has('cheesecake-factory-plain-omelette')).toBe(true);
    expect(byKey.has('cheesecake-factory-california-omelette-gluten-free')).toBe(true);
    expect(byKey.has('cheesecake-factory-classic-burger')).toBe(true);
    const shuffled = [['Plain Omelette', '630 530 60 17 1 670 790 2 0 1 22'], ['Ham', '60 15 1.5 0.5 0 30 610 0 0 0 12'], ['Bacon', '140 110 13 4.5 0 25 230 0 0 1 5']] as Row[];
    expect(() => parse(withRows('FACTORY CREATE AN OMELETTE', shuffled))).toThrow(/omelette filling "Ham" follows "Plain Omelette", not "Bacon"/);
  });
  it('a cheesecake row is named for its heading and is one slice as printed: no fraction is invented', () => {
    expect(byKey.get('cheesecake-factory-original-cheesecake')).toMatchObject({ name: 'Original Cheesecake', variant: null, panel: { kcal: 830 } });
    expect(byKey.get('cheesecake-factory-pumpkin-cheesecake')?.name).toBe('Pumpkin Cheesecake');
    expect(byKey.get('cheesecake-factory-godiva-chocolate-cheesecake')?.name).toBe('Godiva Chocolate Cheesecake');
    expect(byKey.has('cheesecake-factory-hot-fudge-cheesecake')).toBe(false);
    expect(items.filter((i) => /serving=/.test(i.variant ?? ''))).toEqual([]);
  });
  it('alcohol rows, and only they, are atwaterExempt', () => {
    expect(items.filter((i) => i.atwaterExempt).map((i) => [i.key, i.atwaterExempt]).sort()).toEqual([
      ['cheesecake-factory-bloody-mary', 'alcohol'], ['cheesecake-factory-margarita-happy-hour', 'alcohol'], ['cheesecake-factory-well-vodka-happy-hour', 'alcohol'],
    ]);
  });
  it('a dish printed twice on one key folds when its numbers agree and throws when they differ', () => {
    expect(byKey.get('cheesecake-factory-small-green-salad-lunch')?.panel.kcal).toBe(260);
    expect(dispose(readGuide(tsv())).folded).toBe(2);
    expect(() => parse(withRows('LUNCH SALADS', [['Small Green Salad', '270 220 25 2 0 0 250 9 3 5 2']]))).toThrow(/item cheesecake-factory-small-green-salad-lunch comes from two different rows/);
  });
  it('throws on a body that is not a pdf-text TSV, moved labels, a value under another label, an unknown line, a heading out of order, a lost page number and two editions', () => {
    const all = build();
    expect(() => cheesecake.parse({ nutrition: '%PDF-1.7\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse(all.map((l) => l.replace('\tSodium (mg)', '\tSalt (mg)')))).toThrow(/page 2 column labels are not HEADER/);
    const madeira = all.find((l) => l.endsWith('\tChicken Madeira'))!;
    const y = madeira.split('\t')[1];
    const shifted = all.map((l) => (l.split('\t')[1] === y && l.endsWith('\t35') ? l.replace(/\t\d+\.\d\t8\.0\t0\t35$/, `\t${(LABEL_X[4] - 8).toFixed(1)}\t8.0\t0\t35`) : l));
    expect(() => parse(shifted)).toThrow(/"Chicken Madeira" value "35" sits under "Trans Fat \(g\)", not "Saturated Fat \(g\)"/);
    expect(() => parse(all.map((l) => (l.endsWith('\tBowls') ? l : l.endsWith('\tLunch Soup and Salad') ? l.replace('Lunch Soup and Salad', 'Dinner Specials') : l)))).toThrow(/"Dinner Specials" .* neither the next heading/);
    expect(() => parse(all.map((l) => (l.endsWith('\tBEERS') ? l.replace('BEERS', 'BEER') : l)))).toThrow(/"BEER" .* neither the next heading "BEERS"/);
    expect(() => parse(all.filter((l) => !l.startsWith('3\t29.1\t')))).toThrow(/page 3 has 0 page-number runs, not 1/);
    expect(() => cheesecake.sourceDate?.('nutrition', tsv([...all, run(8, '26.8', 362.1, 60, 0, 'Nutritional Guide 9.26')]))).toThrow(/2 edition runs, not 1/);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; eight full-label spot checks, one a build', () => {
    expect(cheesecake.chainName).toBe('Cheesecake Factory');
    expect(cheesecake.sources).toEqual([expect.objectContaining({ id: 'nutrition', kind: 'pdf', url: 'https://www.thecheesecakefactory.com/media/631/download?inline=', file: 'cheesecake-factory-us.tsv' })]);
    expect(cheesecake.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(cheesecake.spotChecks).toHaveLength(8);
    for (const sc of cheesecake.spotChecks) expect(Object.values(sc.observed).filter((v) => v === null)).toEqual([null]);
    expect(cheesecake.spotChecks.filter((sc) => sc.addParts.length > 0).map((sc) => sc.id)).toEqual(['original-cheesecake-hot-fudge-sum']);
  });
});
