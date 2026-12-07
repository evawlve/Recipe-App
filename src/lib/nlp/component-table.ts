/**
 * The generic-component table behind `applyComponentSubtraction()` (s447a, R2 class C).
 *
 * WHAT IT IS. One USDA panel and ONE fixed portion per removable component
 * (`a cobb salad without the egg` -> the `egg` row). `per100g` is calories /
 * protein / carbs / fat / fiber / sugar / sodium, where SODIUM IS GRAMS per 100 g
 * (the wire's unit; USDA publishes milligrams, so 124 mg is written 0.124).
 *
 * WHERE THE NUMBERS COME FROM (s480 COMPONENTS-USDA). USDA FoodData Central, SR
 * Legacy, public domain: every panel is the record named by `fdcId`, read from the
 * bulk file `FoodData_Central_sr_legacy_food_json_2018-04.json`, nutrients 1008 /
 * 1003 / 1005 / 1004 / 1079 / 2000 / 1093. All seven are declared in that file for
 * all sixteen records, so a 0 here is USDA's zero. Never fill a value from our own
 * `FdcFood` table: it stores no sodium, writes an undeclared nutrient as 0, and is a
 * subset (seven of these records are not in it, box read 2026-12-03). No other
 * provider's name, panel or serving may be added here.
 *
 * PORTIONS. `grams` is a USDA portion weight of the same record; the comment on a
 * row says which one when it is not the plain "1 slice" kind. Two
 * tablespoons of sour cream or whipped cream are 1/8 of USDA's CUP weight (its tbsp
 * entries, 12 g and 3 g, are lighter than 1/16 of its own cups). 1/4 cup of drained
 * pinto beans is a quarter of the cup in USDA's sibling record 173797, because
 * 174286 lists only a whole can.
 *
 * CARRIERS. A carrier is a dish whose generic record ALWAYS includes the
 * component (a cobb salad has egg; a waffle record does not have syrup). The
 * subtraction fires only when the dish (the head, or the winner's `foodName`)
 * names a carrier, or when the winner's `foodName` itself names the component.
 * `syrup` and `brown sugar` carry NOTHING on purpose: the measured live winners
 * `a waffle without syrup` -> OFF Waffles and `oatmeal without the brown sugar`
 * -> Rolled Oats are plain foods, and cutting them would be wrong. Carrier lists
 * are a first cut and grow by addendum.
 *
 * KNOWN LIMITS (reasoning, not measurement): `mayo` is one tablespoon of regular
 * mayonnaise, so a light-mayo sandwich loses too much, unless its panel holds less
 * fat than the spoon (`not_in_panel`); `hollandaise` is deliberately absent (a
 * not-in-table skip); `sauce`, `dressing`, `rice`, `chicken`, `meat`, `bread`,
 * `cream` are absent by design. A component outside the table keeps today's behaviour.
 */

export type ComponentPanel = {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  /** grams per 100 g */
  sodium: number;
};

export type ComponentRow = {
  /** USDA FoodData Central id (SR Legacy); on the wire `fdc_<id>` */
  fdcId: number;
  /** USDA's own description */
  name: string;
  portionLabel: string;
  /** grams of ONE portion */
  grams: number;
  carriers: string[];
  per100g: ComponentPanel;
};

const p = (
  calories: number, protein: number, carbs: number, fat: number,
  fiber: number, sugar: number, sodium: number,
): ComponentPanel => ({ calories, protein, carbs, fat, fiber, sugar, sodium });

export const COMPONENT_TABLE: Record<string, ComponentRow> = {
  egg: {
    fdcId: 173424, name: 'Egg, whole, cooked, hard-boiled',
    portionLabel: '1 large', grams: 50,
    carriers: ['cobb', 'benedict', 'mcmuffin'],
    per100g: p(155, 12.6, 1.12, 10.6, 0, 1.12, 0.124),
  },
  bacon: {
    fdcId: 167914, name: 'Pork, cured, bacon, cooked, baked',
    // 2 x USDA "slice cooked" 8.1 g
    portionLabel: '2 slices', grams: 16.2,
    carriers: ['club', 'blt', 'cobb'],
    per100g: p(548, 35.7, 1.35, 43.3, 0, 0, 2.19),
  },
  mayo: {
    fdcId: 171009, name: 'Salad dressing, mayonnaise, regular',
    portionLabel: '1 tbsp', grams: 13.8,
    carriers: ['sub', 'club', 'sandwich', 'burger', 'wrap', 'blt', 'tuna', 'chicken salad'],
    per100g: p(680, 0.96, 0.57, 74.8, 0, 0.57, 0.635),
  },
  cheese: {
    fdcId: 170853, name: 'Cheese, pasteurized process, American, fortified with vitamin D',
    portionLabel: '1 slice (3/4 oz)', grams: 21,
    carriers: ['cheeseburger', 'quesadilla', 'melt', 'cheesesteak', 'nachos'],
    per100g: p(366, 18.1, 4.78, 30.7, 0, 2.26, 1.67),
  },
  syrup: {
    fdcId: 169578, name: 'Syrups, table blends, pancake',
    // 2 x USDA "tbsp" 20 g
    portionLabel: '2 tbsp', grams: 40,
    // Carries nothing: a waffle / pancake record is the plain food.
    carriers: [],
    per100g: p(234, 0, 61.5, 0, 0, 21.5, 0.082),
  },
  butter: {
    fdcId: 173410, name: 'Butter, salted',
    portionLabel: '1 pat', grams: 5,
    carriers: ['mcmuffin'],
    per100g: p(717, 0.85, 0.06, 81.1, 0, 0.06, 0.643),
  },
  'sour cream': {
    fdcId: 171257, name: 'Cream, sour, cultured',
    // 1/8 of USDA "cup" 230 g
    portionLabel: '2 tbsp', grams: 28.75,
    carriers: ['burrito', 'taco', 'nachos', 'baked potato', 'bowl', 'quesadilla'],
    per100g: p(198, 2.44, 4.63, 19.4, 0, 3.41, 0.031),
  },
  bean: {
    fdcId: 174286, name: 'Beans, pinto, canned, drained solids',
    // 1/4 of "cup" 169 g in sibling record 173797
    portionLabel: '1/4 cup, drained', grams: 42.25,
    // NOT chili: a chili record is its own recipe.
    carriers: ['burrito', 'bowl', 'nachos', 'tostada'],
    per100g: p(114, 6.99, 20.2, 0.9, 5.5, 0.54, 0.239),
  },
  'brown sugar': {
    fdcId: 168833, name: 'Sugars, brown',
    // 3 x USDA "tsp packed" 4.6 g
    portionLabel: '1 tbsp, packed', grams: 13.8,
    // Carries nothing: Rolled Oats never had the sugar.
    carriers: [],
    per100g: p(380, 0.12, 98.1, 0, 0, 97, 0.028),
  },
  spread: {
    fdcId: 171402, name: 'Salad dressing, thousand island, commercial, regular',
    portionLabel: '1 tbsp', grams: 16,
    carriers: ['burger', 'cheeseburger', 'double double', 'animal style'],
    per100g: p(379, 1.09, 14.6, 35.1, 0.8, 15.2, 0.962),
  },
  onion: {
    fdcId: 170000, name: 'Onions, raw',
    portionLabel: '1 medium slice', grams: 14,
    carriers: ['burger', 'cheeseburger', 'hamburger', 'sandwich', 'sub', 'hot dog', 'taco', 'salad'],
    per100g: p(40, 1.1, 9.34, 0.1, 1.7, 4.24, 0.004),
  },
  pickle: {
    fdcId: 168558, name: 'Pickles, cucumber, dill or kosher dill',
    // 2 x USDA "slice" 7 g
    portionLabel: '2 slices', grams: 14,
    carriers: ['burger', 'cheeseburger', 'hamburger', 'sandwich', 'sub'],
    per100g: p(12, 0.5, 2.41, 0.3, 1, 1.07, 0.809),
  },
  lettuce: {
    fdcId: 169248, name: 'Lettuce, iceberg (includes crisphead types), raw',
    portionLabel: '1 large leaf', grams: 15,
    carriers: ['burger', 'cheeseburger', 'hamburger', 'sandwich', 'sub', 'wrap', 'taco'],
    per100g: p(14, 0.9, 2.97, 0.14, 1.2, 1.97, 0.01),
  },
  bun: {
    fdcId: 172796, name: 'Rolls, hamburger or hotdog, plain',
    portionLabel: '1 roll', grams: 44,
    carriers: ['hot dog', 'hamburger', 'burger', 'cheeseburger', 'sausage'],
    per100g: p(279, 9.77, 50.1, 3.91, 1.8, 7.28, 0.494),
  },
  'whipped cream': {
    fdcId: 170860, name: 'Cream, whipped, cream topping, pressurized',
    // 1/8 of USDA "cup" 60 g
    portionLabel: '2 tbsp', grams: 7.5,
    carriers: ['frappuccino', 'sundae', 'hot chocolate', 'mocha'],
    per100g: p(257, 3.2, 12.5, 22.2, 0, 8, 0.008),
  },
  tomato: {
    fdcId: 170457, name: 'Tomatoes, red, ripe, raw, year round average',
    portionLabel: '1 medium slice', grams: 20,
    carriers: ['burger', 'cheeseburger', 'hamburger', 'sandwich', 'sub', 'blt', 'wrap', 'salad'],
    per100g: p(18, 0.88, 3.89, 0.2, 1.2, 2.63, 0.005),
  },
};
Object.setPrototypeOf(COMPONENT_TABLE, null); // s483 PROTO-KEY: a user word never reads an inherited key

export const ALIASES: Record<string, string> = {
  eggs: 'egg',
  mayonnaise: 'mayo',
  beans: 'bean',
  onions: 'onion',
  pickles: 'pickle',
  whip: 'whipped cream',
  tomatoes: 'tomato',
  buns: 'bun',
  'american cheese': 'cheese',
  cheddar: 'cheese',
  swiss: 'cheese',
};
Object.setPrototypeOf(ALIASES, null); // s483 PROTO-KEY: a user word never reads an inherited key

/**
 * s459 RM-d: Spanish part words, read on the CLAUSE side only (`sin mayonesa`, `no queso`). Never used to match a winner's
 * name (`names()` / `namesNegated()` read ALIASES only), so an English record named `Pan Pizza` or `Queso Dip` is untouched.
 * An absence word (`azucar`, `grasa`, `lactosa`, `gluten`, `sal`, `gas`, `hueso`, `piel`) is deliberately NOT here: `sin X`
 * subtracts only when X resolves through this table (see itemRemovalClause()).
 */
export const CLAUSE_ALIASES_ES: Record<string, string> = {
  mayonesa: 'mayo',
  queso: 'cheese',
  crema: 'sour cream',
  'crema agria': 'sour cream',
  'crema batida': 'whipped cream',
  cebolla: 'onion',
  cebollas: 'onion',
  tomate: 'tomato',
  tomates: 'tomato',
  jitomate: 'tomato',
  jitomates: 'tomato',
  lechuga: 'lettuce',
  pepinillo: 'pickle',
  pepinillos: 'pickle',
  frijol: 'bean',
  frijoles: 'bean',
  tocino: 'bacon',
  huevo: 'egg',
  huevos: 'egg',
  pan: 'bun',
  mantequilla: 'butter',
};
Object.setPrototypeOf(CLAUSE_ALIASES_ES, null); // s483 PROTO-KEY: a user word never reads an inherited key

function keyOf(token: string): string | null {
  if (COMPONENT_TABLE[token]) return token;
  return ALIASES[token] ?? CLAUSE_ALIASES_ES[token] ?? null;
}

/** The longest table key or alias matching a clause part's last 2, then last 1, tokens (s459: moved here from component-subtraction.ts). */
export function resolveComponentKey(part: string): string | null {
  if (/\band\b/.test(part)) return null; // "onions and pickles": never guess which one
  const t = part.split(' ');
  if (t.length >= 2) {
    const two = keyOf(t.slice(-2).join(' '));
    if (two) return two;
  }
  return keyOf(t[t.length - 1]);
}
