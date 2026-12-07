/**
 * Normalize unit tokens to standard categories
 */

export type NormalizedUnit =
  | { kind: 'mass'; unit: string }
  | { kind: 'volume'; unit: string }
  | { kind: 'count'; unit: string }
  | { kind: 'multiplier'; factor: number }
  | { kind: 'unknown'; raw: string };

/**
 * COUNT NOUNS: a food that is also its own unit.
 *
 * DELIBERATELY NOT MEMBERS OF THE UNIT MAP BELOW. They were added to it once,
 * on 2026-08-26, on the theory that `3 chicken wings` needed unit=wing to reach
 * a count rung. Measured, that theory is wrong twice over: the wings fix comes
 * entirely from getDefaultCountServing()'s singular fallback (32 of the 33
 * count-default changes on the 4,102-line corpus, all `<x> wings` -> 34 g), and
 * membership bought ZERO winner improvements while causing regressions in two
 * separate arms — 8 corpus lines (`tortilla soup` -> unit=tortilla name=`soup`
 * at 45 g; `biscuits and gravy` -> `and gravy`) and, once a positional guard
 * had covered those, golden `n-serv-35`/`n-tot-05` (`13 tortilla chips` -> 13
 * tortillas of "Chips", 195 g / 1,131 kcal against a 28-70 g band, because
 * there the quantity IS explicit and the guard could not fire).
 *
 * The list survives because it scopes the singular fallback in
 * servings/default-count-grams.ts, which is the change that actually works.
 */
export const COUNT_NOUN_SINGULAR: Record<string, string> = {
  wing: 'wing', wings: 'wing',
  nugget: 'nugget', nuggets: 'nugget',
  tortilla: 'tortilla', tortillas: 'tortilla',
  patty: 'patty', patties: 'patty',
  fillet: 'fillet', fillets: 'fillet',
  biscuit: 'biscuit', biscuits: 'biscuit',
  roll: 'roll', rolls: 'roll',
  pc: 'piece', pcs: 'piece',
};

export const COUNT_NOUN_UNITS = new Set(Object.keys(COUNT_NOUN_SINGULAR));

// S202 (route 25): units a quantity HEDGE (`-ish`) or an abbreviating period may trail. ONE list, also read by
// ingredient-line.ts's stripQuantityHedges().
export const HEDGEABLE_UNIT_SOURCE = 'g|gr|gms?|grams?|oz|ounces?|lbs?|pounds?|kgs?|kilos?|ml|cups?|tbsp|tsp';
const HEDGED_UNIT_RE = new RegExp(`^(${HEDGEABLE_UNIT_SOURCE})(?:[-\\s]?ish|\\.)$`);

/**
 * C6970 D29 -- Spanish unit words, and the tokens after which ingredient-line.ts's consumePartitiveOf() also
 * skips a `de`/`del` connector. Punch #170 layer 1.
 *
 * MEASURED 2026-10-13 (organic, S418 report 5 class A): `2 cucharadas de cream de cacahuate` read the unit
 * word as part of the food name and resolved to off_00073123 at 1,176 g / 6,915 kcal (label serving 588 g x 2).
 *
 * REACH: digit-led lines only (1 of 20 distinct organic Spanish-unit lines); numeral-led lines
 * (`una taza de arroz`) were unchanged by construction until ingredient-line.ts's rewriteSpanishNumeral() learned
 * `dos..diez`/`media` (#630) and then `un/una/uno` (s459 ES-ART) before a word in this set. NOT members of this set: the
 * numerals `un/una/dos/media` (quantities; the part of backend #422 that regressed and HELD it) and `pieza(s)`.
 * `gramo(s)`, `gr`, `grs`, `kilogramo(s)` are already mass units; they are listed here only so `100 gramos de
 * pollo` also drops its `de`. `g` is deliberately NOT in the set (not Spanish): `100 g de pollo` is unchanged.
 * s459 ES-UNITSET-KILO: the kilo, the pound (`libra`) and the ounce (`onza`). `kilo(s)` were already mass units
 * (S202 route 37) but not here, so `un kilo y medio de pollo` kept the article and the fraction in the name and `1 kilo de
 * pollo` kept its `de`; `libra(s)`, `onza(s)` were no unit at all (`2 libras de pollo` read 2 of `libras de pollo`).
 * The set's four parse consumers then apply as for `taza`: the article (`una libra` = 1), `y medio`, the word fraction
 * (`tres cuartos de libra de carne`) and the dropped `de`. `un cuarto de libra con queso` (McDonald's) keeps its name: the
 * word-fraction rule needs `de <word>` after the unit. `kilo(s)` is also English, so spanish-detect.ts does NOT count it as
 * a Spanish marker (ENGLISH_UNIT_WORDS there): `a kilo of pasta` stays English.
 * KNOWN COST, pinned in spanish-kilo-libra-units.test.ts: a chain after `cuarto de libra de` reads as the food
 * (`[un] cuarto de libra de mcdonalds` = 0.25 lb of `mcdonalds`, 0 MEL events). `16 onzas de agua` is 16 oz of bare `agua`,
 * which bills water at 0 kcal since #710 (WATER-PRODUCT; deploy 46 cold: 473 g / 0 kcal, s461 pd-litro C02).
 * s461 ES-UNITSET-LITRO: the litre, volume `l` (as `liter`). `litro(s)` was no unit at all: `2 litros de leche` read 2 of `litros
 * de leche` and billed 500 g, `dos litros de refresco` 240 g (deploy 46 cold); with it, each reads as its twin `2 liters leche`
 * (2,000 g). It was held out of ES-UNITSET-KILO only while bare `agua` resolved to a 414 kcal/100 g cracker record; #710 made
 * `agua` water. The trailing bottle size stays in the name (`una botella de 1 litro de agua`, `coca cola 2 litros`).
 * s462 ES-SOBRE: the packet, COUNT unit `packet` (as `packet`). `sobre(s)` was no unit at all: `un sobre de avena` read the whole
 * line as the name and billed a 156 g / 607 kcal default serving, `un sobre de catsup` 100 g / 112 kcal (deploy 49 cold); with it,
 * each reads as its twin `1 packet avena` and the packet seats bill it (#711 dose, #717 food cap). `sobre` is also the preposition
 * `on`: it is a unit only where a unit word can stand (after a count, or leading: `sobre de azúcar`), never mid-line (`huevos
 * sobre pan tostado`). KNOWN COST: `2 sobres de café` reads `café` = coffee (ES-BARE-STAPLE), so it bills brewed coffee 20 g /
 * 0 kcal where an instant sachet is ~2 g / 5 kcal, exactly as English `2 packets of coffee` does (PKT-COFFEE).
 * s481 VASO-DE: the glass, `vaso(s)`, COUNT unit `glass` (as `glass`). `vaso` was no unit at all: `un vaso de leche` read the whole
 * line as the name (`1 vaso de leche` kept `vaso de leche`), so the query carried the vessel. With it, each reads as its English twin
 * `1 glass of leche`: unit `glass`, the `de` dropped, and the serving layer estimates the glass per drink exactly as it does for
 * `1 glass of milk` (an unknown-unit estimate keyed on `glass`, isEstimableUnknownUnit; no gram number here). The set's consumers
 * then apply as for `taza`: the article (`un vaso`), the numerals (`dos vasos`, `medio vaso` = 0.5), `y medio`, and the word fraction
 * (`tres cuartos de vaso de leche`). Plain water bills zeroCalorieResult()'s default glass (237 g, no `glass` cell). NOT `vasito`.
 * s483 ES-VESSELS: `tazón`/`tazon`/`tazones` -> COUNT unit `bowl`, `plato(s)` -> `plate`, `puño(s)`/`puno(s)` -> `handful` (as
 * `puñado`). Each was no unit at all: `un tazon de avena` sent the whole line to the normalize model, `un plato
 * de arroz con pollo` billed the 100 g floor, `dos platos de arroz` read qty 1. With it, each reads as its English twin (`1 bowl of
 * avena`, `2 plates of arroz`): the `de` dropped, and the serving layer bills the vessel exactly as it does in English (bowl,
 * handful: the AMBIGUOUS_UNITS per-food estimate; plate: the unknown-unit estimate, isEstimableUnknownUnit; floors in
 * UNIT_MIN_GRAMS: bowl 25 g, plate 50 g, handful 10 g). No gram number is added here. NOT `platito` or `plato hondo` (a size the
 * parse cannot carry: `un plato hondo de pozole` reads 1 plate of `hondo de pozole`, the shape `un vaso grande de leche` has), and
 * not `copa`, `pieza`/`trozo`/`pedazo`/`rodaja`, `porción`, `orden`, `paquete`, `cuchara` (queued, each with its reason), and
 * not `bolsa(s)`: English `a bag of chips` bills a 150-200 g bag, and which bag `una bolsa de papitas` means is unmeasured (queued).
 */
export const SPANISH_UNIT_TOKENS: ReadonlySet<string> = new Set([
  'cucharada', 'cucharadas', 'cucharadita', 'cucharaditas', 'taza', 'tazas', 'mililitro', 'mililitros',
  'rebanada', 'rebanadas', 'lata', 'latas', 'botella', 'botellas',
  'puñado', 'puñados', 'punado', 'punados',
  'gramo', 'gramos', 'gr', 'grs', 'kilogramo', 'kilogramos',
  'kilo', 'kilos', 'libra', 'libras', 'onza', 'onzas',
  'litro', 'litros',
  'sobre', 'sobres',
  'vaso', 'vasos',
  'tazón', 'tazon', 'tazones', 'plato', 'platos',
  'puño', 'puños', 'puno', 'punos',
]);

export function normalizeUnitToken(tok: string): NormalizedUnit {
  const token = tok.toLowerCase().trim().replace(HEDGED_UNIT_RE, '$1');

  // Mass units
  const massUnits: Record<string, string> = {
    'g': 'g', 'gram': 'g', 'grams': 'g',
    // S202 (route 25): gram abbreviations (`gr` is the Spanish one). Exact tokens only. NOT `gs` (Girl Scout); `gr` as grain is a named cost.
    'gms': 'g', 'gm': 'g', 'grm': 'g', 'grms': 'g', 'gr': 'g', 'grs': 'g', 'gramos': 'g', 'gramo': 'g',
    'oz': 'oz', 'ounce': 'oz', 'ounces': 'oz',
    'lb': 'lb', 'lbs': 'lb', 'pound': 'lb', 'pounds': 'lb',
    'kg': 'kg', 'kilogram': 'kg', 'kilograms': 'kg',
    // S202 (route 37): `a kilo` / `half a kilo` / Spanish `kilogramo`. Exact tokens only.
    'kilo': 'kg', 'kilos': 'kg', 'kgs': 'kg', 'kilogramo': 'kg', 'kilogramos': 'kg',
    // s459 ES-UNITSET-KILO: Spanish pound and ounce (see SPANISH_UNIT_TOKENS). Exact tokens only.
    'libra': 'lb', 'libras': 'lb', 'onza': 'oz', 'onzas': 'oz',
    // British spellings (C70 S239): exact tokens only.
    'gramme': 'g', 'grammes': 'g', 'kilogramme': 'kg', 'kilogrammes': 'kg'
  };
  Object.setPrototypeOf(massUnits, null); // s483 PROTO-KEY: a user word never reads an inherited key

  if (massUnits[token]) {
    return { kind: 'mass', unit: massUnits[token] };
  }

  // Volume units
  const volumeUnits: Record<string, string> = {
    'tsp': 'tsp', 'tsps': 'tsp', 'teaspoon': 'tsp', 'teaspoons': 'tsp',
    'tbsp': 'tbsp', 'tbsps': 'tbsp', 'tablespoon': 'tbsp', 'tablespoons': 'tbsp',
    'cup': 'cup', 'cups': 'cup',
    'ml': 'ml', 'milliliter': 'ml', 'milliliters': 'ml',
    'floz': 'floz', 'fl oz': 'floz', 'fluid ounce': 'floz', 'fluid ounces': 'floz',
    'l': 'l', 'liter': 'l', 'liters': 'l',
    'litre': 'l', 'litres': 'l', 'millilitre': 'ml', 'millilitres': 'ml',
    'pint': 'pint', 'pints': 'pint',
    'quart': 'quart', 'quarts': 'quart',
    'gallon': 'gallon', 'gallons': 'gallon',
    // C6970 D29: Spanish unit words (see SPANISH_UNIT_TOKENS). Exact tokens only.
    'cucharada': 'tbsp', 'cucharadas': 'tbsp',
    'cucharadita': 'tsp', 'cucharaditas': 'tsp',
    'taza': 'cup', 'tazas': 'cup',
    'mililitro': 'ml', 'mililitros': 'ml',
    // s461 ES-UNITSET-LITRO: the Spanish litre (see SPANISH_UNIT_TOKENS). Exact tokens only.
    'litro': 'l', 'litros': 'l',
  };
  Object.setPrototypeOf(volumeUnits, null); // s483 PROTO-KEY: a user word never reads an inherited key

  if (volumeUnits[token]) {
    return { kind: 'volume', unit: volumeUnits[token] };
  }

  // Count units (food-specific)
  const countUnits: Record<string, string> = {
    'piece': 'piece', 'pieces': 'piece',
    'bar': 'bar', 'bars': 'bar',
    'scoop': 'scoop', 'scoops': 'scoop',
    'slice': 'slice', 'slices': 'slice',
    'egg': 'egg', 'eggs': 'egg',
    'can': 'can', 'cans': 'can',
    'block': 'block', 'blocks': 'block', // For tofu, cheese blocks, etc.
    'cube': 'cube', 'cubes': 'cube',
    'packet': 'packet', 'packets': 'packet',  // For sweeteners, seasonings, etc.
    'package': 'package', 'packages': 'package',  // For packaged goods (spinach, etc.)
    'sachet': 'sachet', 'sachets': 'sachet',  // Alternative for packet
    'pouch': 'pouch', 'pouches': 'pouch',
    'stick': 'stick', 'sticks': 'stick',  // For butter, gum, etc.
    'container': 'container', 'containers': 'container',
    'envelope': 'envelope', 'envelopes': 'envelope',  // For gelatin, yeast packets
    'serving': 'serving', 'servings': 'serving',  // Generic serving unit
    'box': 'box', 'boxes': 'box',
    'bag': 'bag', 'bags': 'bag',
    'sleeve': 'sleeve', 'sleeves': 'sleeve',  // For crackers, cookies
    'tub': 'tub', 'tubs': 'tub',  // For yogurt, spreads
    'carton': 'carton', 'cartons': 'carton',  // For eggs, milk
    'jar': 'jar', 'jars': 'jar',
    'bottle': 'bottle', 'bottles': 'bottle',
    'tray': 'tray', 'trays': 'tray',
    // Size descriptors for whole produce (triggers AI backfill for realistic weights)
    'small': 'small', 'medium': 'medium', 'large': 'large', 'whole': 'whole',
    // Produce-specific units (bunch, head, stalk, etc.)
    'bunch': 'bunch', 'bunches': 'bunch',  // For spinach, kale, herbs, grapes
    'head': 'head', 'heads': 'head',  // For lettuce, cabbage, garlic
    'stalk': 'stalk', 'stalks': 'stalk',  // For celery, lemongrass
    'sprig': 'sprig', 'sprigs': 'sprig',  // For herbs (thyme, rosemary)
    'clove': 'clove', 'cloves': 'clove',  // For garlic
    'leaf': 'leaf', 'leaves': 'leaf',  // For herbs, bay leaves
    'ear': 'ear', 'ears': 'ear',  // For corn
    'rib': 'rib', 'ribs': 'rib',  // For celery ribs
    'bulb': 'bulb', 'bulbs': 'bulb',  // For fennel, garlic
    'crown': 'crown', 'crowns': 'crown',  // For broccoli
    'floret': 'floret', 'florets': 'floret',  // For broccoli, cauliflower
    'strip': 'strip', 'strips': 'strip', // For bell peppers, bacon
    'spray': 'spray', 'sprays': 'spray', // For cooking spray, oil sprays
    'squirt': 'squirt', 'squirts': 'squirt',
    'breast': 'breast', 'breasts': 'breast', // For chicken breast
    'thigh': 'thigh', 'thighs': 'thigh', // For chicken thigh
    // Portion units (Cluster A pt2 Defect 4, Jul 2026): previously unrecognized,
    // so "1 handful almonds" parsed as a unitless count of "handful almonds"
    // and billed ONE almond's seed weight. As count units they route to the
    // ambiguous-serving estimator, which has portion floors for them.
    'handful': 'handful', 'handfuls': 'handful',
    'bowl': 'bowl', 'bowls': 'bowl',
    'plate': 'plate', 'plates': 'plate',
    // s459 AL-b: a pour. Without it `a shot of tequila` kept its article and the whole phrase as the name (qty 1, unit null),
    // while `1 shot of gin` already read unit `shot` through the unknown-unit partitive path and billed 44 g. A COUNT unit, not
    // a fixed volume: the serving layer estimates it per drink (isEstimableUnknownUnit), so an espresso shot (~30 ml) and a
    // spirit shot (~44 ml) each keep their own size. `double`/`triple` stay out (see rewriteDoublePortion() in ingredient-line.ts).
    'shot': 'shot', 'shots': 'shot',
    'jigger': 'jigger', 'jiggers': 'jigger',
    // C6970 D29: Spanish count units. NOT `pieza` (out of scope).
    'rebanada': 'slice', 'rebanadas': 'slice',
    'lata': 'can', 'latas': 'can',
    'botella': 'bottle', 'botellas': 'bottle',
    'puñado': 'handful', 'puñados': 'handful', 'punado': 'handful', 'punados': 'handful',
    // s483 ES-VESSELS: the bowl, the plate, the fist-handful (see SPANISH_UNIT_TOKENS). Each reads the English unit its twin parses to.
    'tazón': 'bowl', 'tazon': 'bowl', 'tazones': 'bowl', 'plato': 'plate', 'platos': 'plate',
    'puño': 'handful', 'puños': 'handful', 'puno': 'handful', 'punos': 'handful',
    // s462 ES-SOBRE: the packet (see SPANISH_UNIT_TOKENS). Exact tokens only.
    'sobre': 'packet', 'sobres': 'packet',
    // s481 VASO-DE: the glass (see SPANISH_UNIT_TOKENS). Both forms read `glass`, the unit `1 glass of milk` already parses to.
    'vaso': 'glass', 'vasos': 'glass',
  };
  Object.setPrototypeOf(countUnits, null); // s483 PROTO-KEY: a user word never reads an inherited key

  if (countUnits[token]) {
    return { kind: 'count', unit: countUnits[token] };
  }

  // Small volume units (pinch, dash, drop, second, etc.)
  const smallVolumeUnits: Record<string, string> = {
    'pinch': 'pinch', 'pinches': 'pinch',
    'dash': 'dash', 'dashes': 'dash',
    // Micro liquid units
    'drop': 'drop', 'drops': 'drop',     // 1 drop ≈ 0.05ml (e.g., drops of tabasco, liquid stevia)
    // Cooking spray duration — "0.4 second spray" is ~0.25ml of oil
    'second': 'second', 'seconds': 'second',
  };
  Object.setPrototypeOf(smallVolumeUnits, null); // s483 PROTO-KEY: a user word never reads an inherited key

  if (smallVolumeUnits[token]) {
    return { kind: 'volume', unit: smallVolumeUnits[token] };
  }

  // Multipliers
  const multipliers: Record<string, number> = {
    'half': 0.5,
    'quarter': 0.25,
    'third': 1 / 3,
    '½': 0.5,
    '¼': 0.25,
    '⅓': 1 / 3
  };
  Object.setPrototypeOf(multipliers, null); // s483 PROTO-KEY: a user word never reads an inherited key

  if (multipliers[token]) {
    return { kind: 'multiplier', factor: multipliers[token] };
  }

  // Unknown unit
  return { kind: 'unknown', raw: token };
}

// Simple conversion factors relative to a base unit (ml for volume, g for mass)
const VOLUME_IN_ML: Record<string, number> = {
  'ml': 1,
  'tsp': 4.92,
  'tbsp': 14.79,
  'floz': 29.57,
  'cup': 240, // Standard US cup for simplicity in this context
  'pinch': 0.3,
  'dash': 0.6,
  'drop': 0.05,    // 1 drop (medicine dropper / sauce) ≈ 0.05ml
  'second': 0.25,  // 1 second of cooking spray ≈ 0.25ml → ~0.23g oil
  'l': 1000,
  'pint': 473.176,
  'quart': 946.353,
  'gallon': 3785.41
};
Object.setPrototypeOf(VOLUME_IN_ML, null); // s483 PROTO-KEY: a user word never reads an inherited key

const MASS_IN_G: Record<string, number> = {
  'g': 1,
  'oz': 28.35,
  'lb': 453.6,
  'kg': 1000
};
Object.setPrototypeOf(MASS_IN_G, null); // s483 PROTO-KEY: a user word never reads an inherited key

export function convertUnit(qty: number, fromUnit: string, toUnit: string): number | null {
  const normFrom = normalizeUnitToken(fromUnit);
  const normTo = normalizeUnitToken(toUnit);

  if (normFrom.kind !== normTo.kind) return null;

  if (normFrom.kind === 'volume' && normTo.kind === 'volume') {
    const fromFactor = VOLUME_IN_ML[normFrom.unit];
    const toFactor = VOLUME_IN_ML[normTo.unit];
    if (fromFactor && toFactor) {
      return qty * (fromFactor / toFactor);
    }
  }

  if (normFrom.kind === 'mass' && normTo.kind === 'mass') {
    const fromFactor = MASS_IN_G[normFrom.unit];
    const toFactor = MASS_IN_G[normTo.unit];
    if (fromFactor && toFactor) {
      return qty * (fromFactor / toFactor);
    }
  }

  return null;
}
