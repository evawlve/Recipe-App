import cfa from '../adapters/chick-fil-a-us';

// A small synthetic page in the chain's shape (never a copy of the real one): the interactivity JSON the adapter reads.
const fields = (serving: string, kcal: number) => [
  { label: 'Serving Size', value: serving }, { label: 'Calories', value: kcal }, { label: 'Fat (g)', value: 0 },
  { label: 'Sat. Fat (g)', value: 0 }, { label: 'Trans Fat (g)', value: 0 }, { label: 'Cholesterol (mg)', value: 0 },
  { label: 'Sodium (mg)', value: 10 }, { label: 'Carbohydrates (g)', value: 50 }, { label: 'Fiber (g)', value: 0 },
  { label: 'Sugar (g)', value: 48 }, { label: 'Protein (g)', value: 0 },
];
const row = (title: string, slug: string, serving: string, kcal: number, subItems: unknown[] = []) => ({
  title, link: `https://www.example.test/menu/beverages/${slug}`, fields: fields(serving, kcal), sub_items: subItems,
});
const page = (menus: unknown[]) => '<script type="application/json" id="wp-script-module-data-@wordpress/interactivity">'
  + JSON.stringify({ state: { 'nutrition-allergens-table-store': { tableData: { nutrition: menus } } } }) + '</script>';

describe('chick-fil-a-us parse', () => {
  it('leaves out every row whose name says Gallon (one 340 g serving printed, no servings per gallon), and nothing else', () => {
    const gallonParent = {
      ...row('Gallon Beverages', 'x', '340g', 190, [
        row('Gallon Chick-fil-A&reg; Lemonade', 'gallon-chick-fil-a-lemonade', '340g', 190),
        row('Gallon Sunjoy&reg; (1/2 Sweet Tea, 1/2 Lemonade)', 'gallon-12-sweet-tea-12-lemonade', '340g', 160),
        row('Bag of Ice', 'bag-of-ice', '28g', 0),
      ]),
      link: 'https://order.example.test/load-dot-com?itemTag=GALLONS',
    };
    const { items } = cfa.parse({ nutrition: page([
      { menu: 'Drinks', items: [row('Chick-fil-A&reg; Lemonade', 'chick-fil-a-lemonade', '340g', 220), gallonParent] },
      { menu: 'Catering Drinks', items: [row('Seasonal Gallon Beverages', 'seasonal-gallon-beverages', '340g', 210)] },
    ]) });
    expect(items.map((i) => i.key).sort()).toEqual(['bag-of-ice', 'chick-fil-a-lemonade']);
    expect(items.find((i) => i.key === 'chick-fil-a-lemonade')).toMatchObject({ name: 'Chick-fil-A Lemonade', servingG: 340 });
  });
});
