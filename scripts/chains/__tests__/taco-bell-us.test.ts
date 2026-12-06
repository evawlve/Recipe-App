import tacoBell, { TACO_BELL_CATEGORIES, readProducts } from '../adapters/taco-bell-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// Small synthetic category pages in the shape of tacobell.com/food/<category> (never a copy of the real ones).
type P = Record<string, unknown>;
const food = (code: string, name: string, calories: string, over: P = {}): P =>
  ({ code, name, productType: 'Standard', isComboALC: null, calories, accurateCalorie: '166.0957', ...over });
const drink = (code: string, sizes: [string, string, string][]): P => ({
  code: `${code}Main`, name: 'unused', productType: 'Drink', calories: '0', accurateCalorie: '0',
  variantOptions: sizes.map(([name, size, calories]) => ({ name, drinkSize: size, calories, accurateCalorie: calories })),
});
const page = (id: string, products: P[], url = `/food/${id}`): string =>
  `<html><head></head><body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { ctx: { query: { category: id }, url }, products } }, page: '/food', buildId: '5.12.0',
  })}</script></body></html>`;

function bodies(over: Record<string, P[]> = {}): Record<string, string> {
  const base: Record<string, P[]> = {
    tacos: [
      food('1', 'Crunchy Taco', '170'),
      food('2', 'Cantina Chicken Crispy Taco', '320', { productType: 'Combo', isComboALC: true }),
      food('3', '3 Crunchy Tacos Combo', '500-920', { productType: 'Combo', isComboALC: false }),
      food('4', 'Taco Party Pack', '170', { productType: 'PartyPack', isComboALC: false }),
      food('5', 'Sriracha Chicken Crunchadilla', '0', { accurateCalorie: '0' }),
    ],
    drinks: [
      drink('10', [['Pepsi&reg; - Small', 'SMALL', '200'], ['Pepsi® - Large', 'LARGE', '380']]),
      drink('11', [['G2 Gatorade® Fruit Punch - Small', 'SMALL', '40']]),
      drink('12', [['Lipton® Unsweetened Iced Tea - Regular', 'REGULAR', '0']]),
    ],
    nachos: [food('20', 'Nachos BellGrande®', '730'), food('1', 'Crunchy Taco', '170')],
    'snacks-sweets': [food('30', 'Steak &amp; Jalapeño   Nacho Fries', '540')],
  };
  const all = { ...base, ...over };
  return Object.fromEntries(TACO_BELL_CATEGORIES.map((c) => [c, page(c, all[c] ?? [food(`9${c}`, `Filler ${c}`, '100')])]));
}

describe('taco-bell-us parse', () => {
  const { items, components } = tacoBell.parse(bodies());
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads the page calories as kcal and publishes no other field', () => {
    expect(byKey.get('taco-bell-crunchy-taco')?.panel).toEqual({
      kcal: 170, proteinG: null, carbsG: null, fatG: null, satFatG: null, transFatG: null,
      cholesterolMg: null, sodiumMg: null, fiberG: null, sugarG: null, addedSugarG: null,
    });
    expect(components).toEqual([]);
    for (const i of items) {
      expect(i.servingG).toBeNull();
      expect(i.parts).toEqual([]);
    }
  });
  it('keeps Standard, Drink and a-la-carte Combo rows, and drops the rest', () => {
    expect(byKey.has('taco-bell-cantina-chicken-crispy-taco')).toBe(true);
    expect(byKey.has('taco-bell-3-crunchy-tacos-combo')).toBe(false);
    expect(byKey.has('taco-bell-taco-party-pack')).toBe(false);
    expect(byKey.has('taco-bell-sriracha-chicken-crunchadilla')).toBe(false);
    expect(byKey.get('taco-bell-lipton-unsweetened-iced-tea-regular')?.panel.kcal).toBe(0);
  });
  it('takes the label value, not the accurate calories (a 42.58 drink labelled 40 stays 40)', () => {
    expect(byKey.get('taco-bell-g2-gatorade-fruit-punch-small')?.panel.kcal).toBe(40);
  });
  it('makes one row per drink size with a size variant, named by the variant', () => {
    expect(byKey.get('taco-bell-pepsi-small')).toMatchObject({ name: 'Pepsi - Small', variant: 'size=small', sourceId: 'drinks' });
    expect(byKey.get('taco-bell-pepsi-large')).toMatchObject({ variant: 'size=large', panel: { kcal: 380 } });
  });
  it('keeps a product listed on two pages once, under the first page', () => {
    expect(items.filter((i) => i.key === 'taco-bell-crunchy-taco')).toHaveLength(1);
    expect(byKey.get('taco-bell-crunchy-taco')?.sourceId).toBe('nachos');
    expect(byKey.get('taco-bell-steak-and-jalapeno-nacho-fries')?.name).toBe('Steak & Jalapeño Nacho Fries');
  });
  it('throws on a changed duplicate, an unknown type, a kcal range, an unknown size, the wrong page and a page without data', () => {
    expect(() => tacoBell.parse(bodies({ nachos: [food('1', 'Crunchy Taco', '180')] }))).toThrow(/appears twice/);
    expect(() => tacoBell.parse(bodies({ nachos: [food('7', 'X', '100', { productType: 'Bundle' })] }))).toThrow(/productType "Bundle"/);
    expect(() => tacoBell.parse(bodies({ nachos: [food('7', 'X', '500-920', { productType: 'Combo', isComboALC: true })] }))).toThrow(/not a whole number/);
    expect(() => tacoBell.parse(bodies({ drinks: [drink('13', [['Pepsi - Kids', 'KIDS', '100']])] }))).toThrow(/size "KIDS"/);
    expect(() => readProducts('tacos', page('tacos', [food('1', 'A', '1')], '/food/burritos'))).toThrow(/not \/food\/tacos/);
    expect(() => readProducts('tacos', '<html></html>')).toThrow(/__NEXT_DATA__ not found/);
  });
  it('collects eight first-party category pages and six kcal-only spot checks', () => {
    expect(tacoBell.sources.map((s) => s.url)).toEqual(TACO_BELL_CATEGORIES.map((c) => `https://www.tacobell.com/food/${c}`));
    expect(tacoBell.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(tacoBell.sources.every((s) => s.kind === 'html-json')).toBe(true);
    expect(tacoBell.spotChecks).toHaveLength(6);
    for (const sc of tacoBell.spotChecks) expect(Object.values(sc.observed).filter((v) => v !== null)).toEqual([sc.observed.kcal]);
  });
});
