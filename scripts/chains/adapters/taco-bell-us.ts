/**
 * Taco Bell (US), ITEMS ONLY and KCAL ONLY: the chain's own menu category pages, https://www.tacobell.com/food/<category>,
 * whose Next.js page data (`<script id="__NEXT_DATA__">`) lists each category's products at `props.pageProps.products[]`
 * with the calories the page shows. Taco Bell publishes its other nutrients only through Nutritionix (the /nutrition/info
 * page links nutritionix.com, and each product's `nutritionInfo.url` is a Nutritionix label popup); D1 (Diego,
 * 2026-11-16) keeps those panels OUT because Taco Bell has a first-party source, so every field but kcal is null.
 *
 * Rules this adapter applies (mobile repo s473 row C1, 2026-11-30):
 *  R1 Eight category pages, one GET each (the harness budget is 8): breakfast, burritos, drinks, nachos, quesadillas,
 *     snacks-sweets, specialties, tacos. They hold 118 of the 121 single menu items the menu's 18 categories list on
 *     2026-11-30; the three left out (Cantina Chicken Bowl and Veggie Bowl, only on /food/bowls; Naked Chicken Chalupa,
 *     only on /food/featured) need a ninth and tenth page (C1b). Each page must say it is that category
 *     (`ctx.url` = /food/<id>), else throw.
 *  R2 No sourceDate and no generatedAt: the pages print no date (the `buildId` is a site version), so freshness falls
 *     back to the fetch date.
 *  R3 Keep productType "Standard", "Drink", and "Combo" with `isComboALC === true` (an a-la-carte item with a required
 *     choice: Nacho Fries, the Cantina Chicken tacos, burrito and rolled quesadilla, Chips and Nacho Supreme Dip). Drop
 *     every other Combo (meal boxes: "500-920" kcal ranges) and every PartyPack (its kcal is ONE taco's). Any other
 *     productType throws, so a new kind fails loudly.
 *  R4 kcal is the page's own `calories`, the label value as published, never `accurateCalorie` re-rounded (one drink,
 *     G2 Gatorade Fruit Punch Small, labels 40 where its 42.58 would round to 45). It must be a whole number >= 0, else
 *     throw (a range on a kept row is a throw).
 *  R5 A food row (not a drink) whose `accurateCalorie` is exactly "0" is NOT published and is left out (3 rows on
 *     2026-11-30: Creamy Sriracha Sauce, Jalapeño Peppers, Sriracha Chicken Crunchadilla): null is not zero, and a
 *     0 kcal crunchadilla is a placeholder, not a number. A drink at 0 (diet sodas, unsweetened tea, black coffee) stays.
 *  R6 A drink is one row per `variantOptions[]` entry, named by the variant's own name ("Pepsi - Large"), with variant
 *     "size=<small|medium|large|regular>"; any other drinkSize, or a drink with no variants, throws.
 *  R7 Key "taco-bell-" + slugify(cleanName); aliases [], parts [], components [] (the category pages carry no component
 *     kcal; product-page components are a later row); addedSugarG, servingG null. A product listed on two pages keeps
 *     the first page's sourceId; the same key with a different name or kcal throws.
 *  R8 Spot checks, kcal only: six product pages, read 2026-11-30 as the page data (`product.calories`) and as the
 *     rendered label, which agree on all six (Pepsi's 380 is in the server HTML; the other five are filled in by the
 *     page's script, read in a browser).
 * Nothing imports the menu file.
 */
import type { ChainItem } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter, SourceSpec } from '../lib/adapter';
import { decodeEntities, panelOf, slugify } from '../lib/text';

export const TACO_BELL_CATEGORIES = ['breakfast', 'burritos', 'drinks', 'nachos', 'quesadillas', 'snacks-sweets', 'specialties', 'tacos'] as const;

const SIZES = new Set(['SMALL', 'MEDIUM', 'LARGE', 'REGULAR']);

type Variant = { name: string; calories: string; drinkSize?: string };
type Product = {
  code: string;
  name: string;
  productType: string;
  isComboALC?: boolean | null;
  calories: string;
  accurateCalorie: string;
  variantOptions?: Variant[];
};

function cleanName(raw: string): string {
  return decodeEntities(raw).replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
}

function kcalOf(raw: string, where: string): number {
  if (!/^\d+$/.test(raw)) throw new Error(`taco-bell-us: ${where} calories "${raw}" is not a whole number`);
  return Number(raw);
}

export function readProducts(id: string, html: string): Product[] {
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) throw new Error(`taco-bell-us: ${id}: __NEXT_DATA__ not found`);
  const page = (JSON.parse(m[1]) as { props?: { pageProps?: { ctx?: { url?: string }; products?: Product[] } } }).props?.pageProps;
  if (page?.ctx?.url !== `/food/${id}`) throw new Error(`taco-bell-us: ${id}: the page is ${String(page?.ctx?.url)}, not /food/${id}`);
  const products = page.products;
  if (!Array.isArray(products) || products.length === 0) throw new Error(`taco-bell-us: ${id}: no products`);
  return products;
}

function rowsOf(p: Product): { name: string; variant: string | null; kcal: number }[] {
  const isDrink = p.productType === 'Drink';
  if (isDrink) {
    const vs = p.variantOptions ?? [];
    if (vs.length === 0) throw new Error(`taco-bell-us: drink ${p.code} has no variants`);
    return vs.map((v) => {
      if (!v.drinkSize || !SIZES.has(v.drinkSize)) throw new Error(`taco-bell-us: drink ${p.code} size "${String(v.drinkSize)}"`);
      return { name: cleanName(v.name), variant: `size=${v.drinkSize.toLowerCase()}`, kcal: kcalOf(v.calories, `drink ${p.code}`) };
    });
  }
  const keep = p.productType === 'Standard' || (p.productType === 'Combo' && p.isComboALC === true);
  if (!keep) {
    if (p.productType === 'Combo' || p.productType === 'PartyPack') return [];
    throw new Error(`taco-bell-us: product ${p.code} has productType "${p.productType}"`);
  }
  if (p.accurateCalorie === '0') return [];
  return [{ name: cleanName(p.name), variant: null, kcal: kcalOf(p.calories, `product ${p.code}`) }];
}

const SPOT: [string, string, number][] = [
  ['crunchwrap-supreme', 'specialties/crunchwrap-supreme', 530],
  ['crunchy-taco', 'tacos/crunchy-taco', 170],
  ['nachos-bellgrande', 'nachos/nachos-bellgrande', 730],
  ['bean-burrito', 'burritos/bean-burrito', 360],
  ['hash-brown', 'breakfast/hash-brown', 170],
  ['pepsi-large', 'drinks/pepsi', 380],
];

const sources: SourceSpec[] = TACO_BELL_CATEGORIES.map((c) => ({
  id: c, kind: 'html-json' as const, url: `https://www.tacobell.com/food/${c}`, landingUrl: 'https://www.tacobell.com/food', file: `${c}.html`,
}));

const adapter: ChainAdapter = {
  chain: 'taco-bell-us',
  chainName: 'Taco Bell',
  country: 'US',
  route: 'html-json',
  sources,
  parse(bodies) {
    const items = new Map<string, ChainItem>();
    for (const id of TACO_BELL_CATEGORIES) {
      for (const p of readProducts(id, bodies[id] ?? '')) {
        for (const r of rowsOf(p)) {
          const key = `taco-bell-${slugify(r.name)}`;
          const seen = items.get(key);
          if (seen) {
            if (seen.name !== r.name || seen.panel.kcal !== r.kcal || seen.variant !== r.variant) throw new Error(`taco-bell-us: item ${key} appears twice with different rows`);
            continue;
          }
          items.set(key, { key, name: r.name, aliases: [], variant: r.variant, servingG: null, panel: panelOf({ kcal: r.kcal }), sourceId: id, parts: [] });
        }
      }
    }
    return { items: [...items.values()], components: [] };
  },
  spotChecks: SPOT.map(([k, path, kcal]) => ({
    id: `${k}-pdp`, itemKey: `taco-bell-${k}`, removeComponentKeys: [], addParts: [],
    observed: panelOf({ kcal }), observedAt: '2026-11-30', where: `https://www.tacobell.com/food/${path}`,
  })),
};

export default adapter;
