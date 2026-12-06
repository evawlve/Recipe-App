import pj, { parsePage } from '../adapters/papa-johns-us';

// A small synthetic page in the chain's shape (never a copy of the real one): an <h5 class="h3"> per pizza, its description,
// a "Serving Size Information" table and a "Nutritional Facts Information" table.
type Col = { crust: string; span?: number };
const head = (crusts: Col[], sizeRow: string, sizes: string[]) =>
  `<tr><th>Crust Type</th>${crusts.map((c) => `<th${c.span ? ` colspan="${c.span}"` : ''}>${c.crust}</th>`).join('')}</tr>` +
  `<tr><th>${sizeRow}</th>${sizes.map((s) => `<th>${s}</th>`).join('')}</tr>`;
const row = (label: string, cells: string[]) => `<tr><th>${label}</th>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
const facts = (cols: string[][], sat = 'Saturated Fat') =>
  ['Total Calories', 'Calories from Fat', 'Total Fat', sat, 'Trans Fat', 'Cholesterol', 'Sodium', 'Total Carbohydrate', 'Dietary Fiber', 'Sugars', 'Protein']
    .map((label, i) => row(label, cols.map((c) => c[i]))).join('');
// kcal, cal-from-fat, fat, sat, trans, chol, sodium, carbs, fiber, sugar, protein (Atwater-consistent enough: 4/4/9)
const v = (kcal: number, extra: Partial<Record<number, string>> = {}) => {
  const base = [`${kcal}`, '90', '8g', '3.5g', '0g', '20mg', '500mg', '25g', '1g', '3g', '10g'];
  return base.map((x, i) => (i in extra ? (extra[i] as string) : x));
};
const pizza = (name: string, desc: string, crusts: Col[], sizeRow: string, sizes: string[], servings: string[], cols: string[][], sat?: string) =>
  `<h5 class="h3">${name}</h5><p>${desc}</p>` +
  `<table aria-label="Serving Size Information">${head(crusts, sizeRow, sizes)}${row('Serving Size', servings)}</table>` +
  `<table aria-label="Nutritional Facts Information">${head(crusts, sizeRow, sizes)}${facts(cols, sat)}</table>`;
const slices = (n: number) => `1 slice<br>${n} slices per pizza`;
const one = (name: string, crust = 'Original Crust', kcal = 300, desc = 'A pizza.') =>
  pizza(name, desc, [{ crust }], 'Crust Size', ['Large'], [slices(8)], [v(kcal)]);

// Every name the adapter leaves out BY NAME must be on the page, or parse throws (stale-entry rule).
const leftOutByName: [string, string][] = [
  ['Butter Chicken', pizza('Butter Chicken', 'Available in Canada only. Butter chicken.', [{ crust: 'Original Crust' }], 'Crust Size', ['Large'], [slices(8)], [v(300)])],
  ['Pizza My Heart (Canada)', pizza('Pizza My Heart (Canada)', 'Heart.', [{ crust: 'Original Crust' }], 'Crust Size', ['Large'], ['1 Slice'], [v(300)])],
  ['Heart Shaped Pizza', pizza('Heart Shaped Pizza', 'Comes unsliced.', [{ crust: 'Original Crust' }], 'Crust Size', ['Large'], ['1 Slice'], [v(300)])],
  ['Pan Crust Pizza', `<h5 class="h3">Pan Crust Pizza</h5><p>Only available in medium.</p><table aria-label="Serving Size Information">${head([{ crust: 'Pan Crust' }], 'Crust Size', ['14"'])}${row('Serving Size', [slices(8)])}</table>` +
    `<table aria-label="Nutritional Facts Information">${head([{ crust: 'Pan Crust' }], 'Crust Size', ['Large'])}${facts([v(300)])}</table>`],
  ['Fiery Buffalo Chicken', pizza('Fiery Buffalo Chicken', 'Hot.', [{ crust: 'Original Crust' }, { crust: 'Epic Stuffed Crust' }], 'Pizza Size', ['Medium', 'N/A'], [slices(8), slices(8)], [v(220), v(320, { 7: '40mg' })])],
  ['Pepperoni, Sausage & Six Cheese', pizza('Pepperoni, Sausage &amp; Six Cheese', 'Meaty.', [{ crust: 'Original Crust' }, { crust: 'Gluten Free' }], 'Pizza Size', ['Medium', 'N/A'], [slices(8), slices(8)], [v(280), Array<string>(11).fill('')])],
];

const page = (extra = '', drop = '') =>
  `<html><h5 class="h3">Nutritional Details</h5><p>Title.</p>` +
  pizza('Pepperoni Pizza&reg;', 'Classic.', [{ crust: 'Original Crust', span: 3 }, { crust: 'Thin Crust' }],
    'Pizza Size', ['Pizza for One', 'Medium', 'Extra Large', 'N/A'], [slices(4), slices(8), slices(10), slices(8)],
    [v(230), v(230, { 3: '4.5', 9: '5g', 10: '11g' }), v(330), v(210, { 6: '' })], 'Saturated Fat (g)') +
  // the Jack O' Lantern shape: a serving table with no header rows, a nutrition table with a crust and no size
  `<h5 class="h3">Jack O&#39; Lantern Pizza</h5><p>Spooky.</p><table aria-label="Serving Size Information">${row('Serving Size', ['1 serving (93g)<br>8 servings per pizza'])}</table>` +
  `<table aria-label="Nutritional Facts Information"><tr><th>Crust Type</th><th>Thin Crust Pizza</th></tr>${facts([v(240)])}</table>` +
  one('Garlic Epic Stuffed Crust Pizza', 'Garlic Epic Stuffed Crust Pizza', 370) +
  one('Papa Dippa (No Longer Available)') + one('Cheesy Burger (no longer available)') +
  leftOutByName.filter(([n]) => n !== drop).map(([, h]) => h).join('') + extra + '</html>';

describe('papa-johns-us parse', () => {
  const { items, left } = parsePage(page());
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('one item per column: colspan-expanded crusts, sizes (Extra Large = xl, N/A = none), the 1/N serving, printed names', () => {
    expect([...byKey.keys()].sort()).toEqual([
      'papa-johns-garlic-epic-stuffed-crust-pizza-large', 'papa-johns-jack-o-lantern-pizza-thin',
      'papa-johns-pepperoni-pizza-original-medium', 'papa-johns-pepperoni-pizza-original-pizza-for-one',
      'papa-johns-pepperoni-pizza-original-xl', 'papa-johns-pepperoni-pizza-thin', 'papa-johns-pepperoni-sausage-and-six-cheese-original-medium',
      'papa-johns-fiery-buffalo-chicken-original-medium',
    ].sort());
    expect(byKey.get('papa-johns-pepperoni-pizza-original-pizza-for-one')?.variant).toBe('crust=original;serving=1/4 pizza;size=pizza for one');
    expect(byKey.get('papa-johns-pepperoni-pizza-original-xl')?.variant).toBe('crust=original;serving=1/10 pizza;size=xl');
    expect(byKey.get('papa-johns-pepperoni-pizza-thin')?.variant).toBe('crust=thin;serving=1/8 pizza');
    expect(byKey.get('papa-johns-pepperoni-pizza-original-medium')?.name).toBe('Pepperoni Pizza');
  });

  it('maps the row labels onto the panel: a bare number in its row unit, a blank cell null, no added sugar, no fat calories', () => {
    expect(byKey.get('papa-johns-pepperoni-pizza-original-medium')?.panel).toEqual({
      kcal: 230, fatG: 8, satFatG: 4.5, transFatG: 0, cholesterolMg: 20, sodiumMg: 500, carbsG: 25, fiberG: 1, sugarG: 5, addedSugarG: null, proteinG: 11,
    });
    expect(byKey.get('papa-johns-pepperoni-pizza-thin')?.panel.sodiumMg).toBeNull();
    expect(byKey.get('papa-johns-pepperoni-pizza-original-medium')?.servingG).toBeNull();
  });

  it('reads printed grams, and leaves the crust out when the crust header is the pizza\'s own name', () => {
    const jack = byKey.get('papa-johns-jack-o-lantern-pizza-thin');
    expect(jack).toMatchObject({ name: "Jack O' Lantern Pizza", servingG: 93, variant: 'crust=thin;serving=1/8 pizza' });
    expect(byKey.get('papa-johns-garlic-epic-stuffed-crust-pizza-large')?.variant).toBe('serving=1/8 pizza;size=large');
  });

  it('leaves out, by named rule, what the page itself marks: discontinued, Canada, no per-pizza count, two sizes, blank, another unit', () => {
    expect(left).toEqual({
      discontinued: ['Papa Dippa (No Longer Available)', 'Cheesy Burger (no longer available)'],
      canada: ['Butter Chicken', 'Pizza My Heart (Canada)'],
      'no-per-pizza': ['Heart Shaped Pizza'],
      'size-conflict': ['Pan Crust Pizza'],
      'blank-column': ['Pepperoni, Sausage & Six Cheese|Gluten Free'],
      'unit-error': ['Fiery Buffalo Chicken|Epic Stuffed Crust'],
    });
  });

  it('throws when a named left-out entry is stale, or the page prints a label, crust or unit no rule knows', () => {
    expect(() => parsePage(page('', 'Pan Crust Pizza'))).toThrow('LEFT_OUT "Pan Crust Pizza" is not on the page');
    expect(() => parsePage(page('', 'Fiery Buffalo Chicken'))).toThrow('SOURCE_ERRORS Fiery Buffalo Chicken|Epic Stuffed Crust is not on the page');
    expect(() => parsePage(page(one('Mystery', 'Deep Dish Crust')))).toThrow(/unknown crust "Deep Dish Crust"/);
    expect(() => parsePage(page(pizza('Odd', 'x', [{ crust: 'Thin Crust' }], 'Crust Size', ['Large'], [slices(8)], [v(200)]).replace('Sugars', 'Added Sugars')))).toThrow(/row label "Added Sugars"/);
    expect(() => parsePage(page(pizza('Odd', 'x', [{ crust: 'Thin Crust' }], 'Crust Size', ['Large'], [slices(8)], [v(200, { 6: '0.5g' })])))).toThrow(/Odd\|Thin Crust prints a number in another unit/);
    expect(() => parsePage(page(pizza('Pepperoni Pizza', 'Again.', [{ crust: 'Original Crust' }], 'Crust Size', ['Medium'], [slices(8)], [v(230)]))))
      .toThrow('two columns make papa-johns-pepperoni-pizza-original-medium');
  });

  it('is the html-table adapter of one page with no printed date and full-panel spot checks', () => {
    expect(pj).toMatchObject({ chain: 'papa-johns-us', chainName: "Papa John's", country: 'US', route: 'html-table' });
    expect(pj.sources).toEqual([expect.objectContaining({ id: 'nutrition', kind: 'html-table', file: 'papa-johns-us.html' })]);
    expect(pj.sourceDate).toBeUndefined();
    expect(pj.spotChecks).toHaveLength(8);
    for (const sc of pj.spotChecks) expect(sc.observedAt).toBe('2026-12-06');
    expect(() => pj.parse({ nutrition: page() })).not.toThrow();
  });
});
