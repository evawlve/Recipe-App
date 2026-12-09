import { SPANISH_UNIT_TOKENS } from '../parse/unit';

/**
 * isSpanishLine(): a conservative, deterministic "is this a Spanish food line" detector.
 *
 * Brief: C6970-D30-SPANISH-TRANSLATE (backend punch #170 layer 2), design = MGR s412 refute r2
 * (lexicon and rule below are the refuter's FINAL LEXICON). Evidence: the s422 read (99 Spanish
 * lines in the 60-day MappingEventLog, 48 sensible; 0 Spanish noun keys in FoodMapping against
 * `egg` 2,071 uses).
 *
 * What it is for: a TRUE line (a) always reaches the `normalize` LLM call and (b) gets the
 * Spanish-only prompt clause and the `ES:` AiNormalizeCache namespace, so its normalizedForm is
 * the English food name and it shares the curated English cache universe. A FALSE POSITIVE turns
 * an English line into an extra LLM call that may translate it, so the rule is built to be FALSE
 * on English: every English word that is also a Spanish food word lives in SHARED, which never
 * counts alone.
 *
 * Reads the RAW trimmed line (the parser has already stripped the Spanish unit and quantity words
 * from `baseName`, which is what this rule needs to see).
 *
 * To add a word, edit an array below; the logic does not change. A new entry must keep the
 * census at 0 English TRUE (gate c0 of the PR that introduced this file).
 */

/** Quantity/measure/function words. SPANISH_UNIT_TOKENS (parse/unit.ts) is unioned in below. A listed diminutive of a
 * STRONG or SHARED noun counts as that noun beside a non-weak marker (s483 ES-DIMINUTIVE, SPANISH_DIMINUTIVES). */
export const SPANISH_MARKER_WORDS: readonly string[] = [
  'un', 'una', 'unos', 'unas', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'media', 'medio', 'mitad',
  'sin', 'con', 'del', 'tazon', 'vaso', 'vasos', 'vasito', 'pieza', 'piezas', 'orden', 'plato',
  'bolsa', 'paquete', 'porcion', 'porciones',
];

/** Markers that never license a SHARED noun (`media noche sandwich`, `del taco`). */
export const WEAK_FOR_SHARED_MARKERS: readonly string[] = ['media', 'del', 'con', 'sin'];

/** English menu words: never a noun and never a marker (dropped before matching). */
export const SPANISH_EXCLUDED_WORDS: readonly string[] = [
  'queso', 'salsa', 'taco', 'tacos', 'tortilla', 'tortillas', 'burrito', 'burritos', 'chile', 'chiles',
  'jalapeno', 'jalapenos', 'guacamole', 'pico', 'gallo', 'churro', 'churros', 'horchata', 'nacho', 'nachos',
  'quesadilla', 'quesadillas', 'enchilada', 'enchiladas', 'tamal', 'tamale', 'tamales', 'carnitas', 'carne',
  'asada', 'pastor', 'chorizo', 'fajita', 'fajitas', 'tostada', 'tostadas', 'elote', 'elotes', 'ceviche',
  'flan', 'leches', 'mole', 'pozole', 'menudo', 'birria', 'barbacoa', 'agua', 'fresca', 'margarita',
  'mojito', 'sangria', 'paella', 'gazpacho', 'empanada', 'empanadas', 'arepa', 'arepas', 'pupusa', 'pupusas',
];

/** Whole English phrases removed before tokenising (they contain a STRONG noun). */
export const SPANISH_ENGLISH_MENU_PHRASES: readonly string[] = [
  'dulce de leche', 'tres leches', 'pollo tropical', 'pollo loco', 'pollo campero', 'cafe au lait', 'pico de gallo',
];

/** Spanish-only food words (never an English word). */
export const SPANISH_STRONG_NOUNS: readonly string[] = [
  'huevo', 'huevos', 'pollo', 'arroz', 'frijol', 'frijoles', 'leche', 'jugo', 'naranja', 'manzana', 'manzanas',
  'platano', 'platanos', 'aguacate', 'aguacates', 'atun', 'pescado', 'camaron', 'camarones', 'res', 'cerdo',
  'puerco', 'pavo', 'bistec', 'pechuga', 'sopa', 'caldo', 'ensalada', 'verduras', 'verdura', 'zanahoria',
  'zanahorias', 'papas', 'tomate', 'tomates', 'jitomate', 'cebolla', 'cebollas', 'ajo', 'lechuga', 'espinaca',
  'espinacas', 'pepino', 'calabaza', 'calabacita', 'calabacitas', 'maiz', 'champinones', 'champinon', 'chicharos',
  'lentejas', 'avena', 'galleta', 'galletas', 'bizcocho', 'dulces', 'caramelo', 'helado', 'nieve', 'yogur',
  'mantequilla', 'aceite', 'azucar', 'miel', 'pimienta', 'harina', 'fideos', 'fideo', 'espagueti', 'nuez',
  'nueces', 'almendra', 'almendras', 'cacahuate', 'cacahuates', 'mani', 'fresa', 'fresas', 'uva', 'uvas',
  'sandia', 'durazno', 'duraznos', 'pera', 'peras', 'toronja', 'cereza', 'cerezas', 'mora', 'moras',
  'arandanos', 'refresco', 'gaseosa', 'cerveza', 'licuado', 'batido', 'malteada', 'bolillo', 'telera',
  'hamburguesa', 'proteina', 'vainilla', 'dona', 'donas',
];

/** Words that are ALSO English: count only with a non-weak MARKER, never toward STRONG >= 2 or the bare rule. */
export const SPANISH_SHARED_NOUNS: readonly string[] = [
  'pan', 'pasta', 'cereal', 'chocolate', 'mango', 'mangos', 'papaya', 'quinoa', 'coco', 'melon', 'te', 'sal',
  'crema', 'torta', 'tortas', 'cafe', 'vino', 'yogurt', 'pastel', 'pimiento', 'pimientos', 'jamon', 'papa',
  'dulce', 'pina', 'brocoli', 'garbanzos', 'sandwich', 'pizza', 'limon', 'limones',
];

/** An English token anywhere on the line blocks the bare-noun rule (`1 cup of arroz`). */
export const SPANISH_ENGLISH_ANCHORS: readonly string[] = [
  'a', 'an', 'the', 'of', 'with', 'and', 'or', 'on', 'in', 'plus', 'cup', 'cups', 'tbsp', 'tsp', 'tablespoon',
  'tablespoons', 'teaspoon', 'teaspoons', 'oz', 'ounce', 'ounces', 'lb', 'slice', 'slices', 'bowl', 'plate',
  'serving', 'servings', 'side', 'piece', 'pieces', 'glass', 'can', 'bottle', 'scoop', 'handful', 'large',
  'small', 'medium', 'half', 'chicken', 'rice', 'cheese', 'beef', 'pork', 'egg', 'eggs', 'bread', 'milk',
  'wrap', 'burrito', 'tacos', 'style', 'bar',
];

/** SPANISH_UNIT_TOKENS members that are also English words: never a marker (`a kilo of pasta`). s459 ES-UNITSET-KILO. */
export const ENGLISH_UNIT_WORDS: readonly string[] = ['kilo', 'kilos'];

const MARKERS: ReadonlySet<string> = new Set([
  ...SPANISH_MARKER_WORDS,
  ...Array.from(SPANISH_UNIT_TOKENS).map(fold).filter((t) => !ENGLISH_UNIT_WORDS.includes(t)),
]);
const WEAK: ReadonlySet<string> = new Set(WEAK_FOR_SHARED_MARKERS);
const EXCLUDED: ReadonlySet<string> = new Set(SPANISH_EXCLUDED_WORDS);
const STRONG: ReadonlySet<string> = new Set(SPANISH_STRONG_NOUNS);
const SHARED: ReadonlySet<string> = new Set(SPANISH_SHARED_NOUNS);
const ANCHORS: ReadonlySet<string> = new Set(SPANISH_ENGLISH_ANCHORS);
/** s483 TORTILLITA: the words that may sit right before `tortillita(s)` for it to count (isSpanishLine()). */
const MENU_DIMINUTIVE_LEADS: ReadonlySet<string> = new Set(['una', 'unas', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'de']);
/**
 * s483 TORTILLITA: the EXCLUDED menu words whose listed diminutive may count. Not `agua`: `una aguita fresca` would read as
 * plain water instead of the agua fresca it bills today, and `una aguita (de jamaica)` already bills the right drink (refute-es12).
 */
const MENU_DIMINUTIVE_BASES: ReadonlySet<string> = new Set(['tortilla', 'tortillas']);

function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{Mn}/gu, '');
}

function tokens(line: string): string[] {
  let s = fold(line.toLowerCase()).replace(/[^a-z0-9\s]/g, ' ');
  s = ` ${s.split(/\s+/).filter(Boolean).join(' ')} `;
  for (const p of SPANISH_ENGLISH_MENU_PHRASES) s = s.split(` ${p} `).join(' ');
  return s.split(/\s+/).filter(Boolean);
}

/**
 * s483 ES-DIMINUTIVE: Mexican Spanish names a food by its diminutive (`un cafecito`, `tres tortillitas`, `una sopita de
 * fideo`, `un caldito de pollo`), and every Spanish word list here is written in the base form. So the line read as no
 * Spanish at all (`un tecito de manzanilla`), or the diminutive itself went to retrieval and won a different product
 * (`Tortillitas` chips, `Manzanita Sol`, plantain chips for `un platanito`, dry noodles for `una sopita de fideo`).
 *
 * An explicit list, never a suffix rule (refute-es3): the `-ito/-ita` rule its seat sketched also rewrote `coquita` (a
 * Coke) to coconut, `sopecitos` (sopes) to soup, `piquito` (a little bit) to `pico`, `puerquitos` (the piloncillo cookie) to
 * pork, `churritos` (the snack) to churros and `quince pollitos` (chicks) to 1.7 kg of chicken. A word joins only when its
 * diminutive names the same food or unit as its base. Left out on purpose: `taquito(s)` (also the rolled fried food),
 * `platanitos` (the plantain-chip snack; `un platanito` is a banana), `pollito(s)`, `papitas` (chips), `pancita` (tripe soup),
 * `tortitas` (patties), `platito`/`tazoncito` (sizes ES-VESSELS left out), `quesito`, `cucharita`, `poquito`, `pedacito`.
 * Keys are accent-folded; the value is the base word the lists hold.
 */
const SPANISH_DIMINUTIVES: ReadonlyMap<string, string> = new Map([
  ['cafecito', 'cafe'], ['cafecitos', 'cafe'], ['tecito', 'te'], ['tecitos', 'te'], ['pancito', 'pan'], ['pancitos', 'pan'],
  ['panecito', 'pan'], ['panecitos', 'pan'], ['bolillito', 'bolillo'], ['bolillitos', 'bolillo'], ['tacita', 'taza'],
  ['tacitas', 'tazas'], ['cervecita', 'cerveza'], ['cervecitas', 'cerveza'], ['juguito', 'jugo'], ['juguitos', 'jugo'],
  ['aguita', 'agua'], ['aguitas', 'agua'], ['tortillita', 'tortilla'], ['tortillitas', 'tortillas'], ['frijolito', 'frijol'],
  ['frijolitos', 'frijoles'], ['huevito', 'huevo'], ['huevitos', 'huevos'],
  ['sopita', 'sopa'], ['sopitas', 'sopa'], ['caldito', 'caldo'], ['calditos', 'caldo'], ['platanito', 'platano'],
  ['manzanita', 'manzana'], ['manzanitas', 'manzanas'], ['lechita', 'leche'], ['arrocito', 'arroz'], ['jamoncito', 'jamon'],
  ['fresita', 'fresa'], ['fresitas', 'fresas'], ['uvita', 'uva'], ['uvitas', 'uvas'], ['licuadito', 'licuado'],
  ['heladito', 'helado'], ['nievecita', 'nieve'], ['punito', 'puno'], ['punitos', 'punos'], ['punadito', 'punado'],
  ['rebanadita', 'rebanada'], ['rebanaditas', 'rebanadas'], ['sobrecito', 'sobre'], ['sobrecitos', 'sobres'],
  ['pechuguita', 'pechuga'], ['pechuguitas', 'pechuga'], ['camaroncito', 'camaron'], ['camaroncitos', 'camarones'],
  ['lentejitas', 'lentejas'], ['ensaladita', 'ensalada'],
]);

/**
 * s485 HUEVITOS: listed diminutives that count as a STRONG noun on their own, with no marker (isSpanishLine()). A digit
 * count is not a marker, so `2 huevitos fritos`, `3 huevitos fritos` and bare `huevitos fritos` read as not Spanish while
 * `dos huevitos fritos` did. Both gates downstream read that: the s485 BRAND-WORD adjective rule (brand-detector.ts) kept
 * `fritos` as the chip brand, and the parser did not fold `huevitos` to `huevos`, so the staple table never saw
 * `huevos fritos`. Live on deploy 82, `2 huevitos fritos` billed fs_71870258 (320 g), a record with no egg word. Every
 * `huevito` line in MappingEventLog carried a marker (`unos huevitos`, `dos huevitos estrellados`), except that one probe.
 * A list, never a rule: `frijolitos` and `manzanita soda` stay not Spanish alone.
 * Never beside a SHARED noun (`2 huevitos de chocolate`): folded, that line names `huevos de chocolate`, which live billed
 * another chocolate product (off_2570361001698) where the unfolded line bills a chocolate-egg one (off_7861223807745).
 */
const SPANISH_STRONG_DIMINUTIVES: ReadonlySet<string> = new Set(['huevito', 'huevitos']);

/** The base word of a listed diminutive (SPANISH_DIMINUTIVES), else null. */
export function foldSpanishDiminutive(word: string): string | null {
  return SPANISH_DIMINUTIVES.get(fold(word.toLowerCase())) ?? null;
}

/** Product names that start with a listed diminutive the brand detector does not know: never folded. */
const DIMINUTIVE_BRAND_PHRASES: ReadonlySet<string> = new Set(['manzanita sol']);

/** `words` with each listed diminutive folded (foldSpanishDiminutive()), same length; a word starting a brand phrase is kept. */
export function foldSpanishDiminutives(words: readonly string[]): string[] {
  return words.map((t, i) => {
    const next = words[i + 1];
    if (next !== undefined && DIMINUTIVE_BRAND_PHRASES.has(fold(`${t} ${next}`.toLowerCase()))) return t;
    return foldSpanishDiminutive(t) ?? t;
  });
}

/**
 * `alsoStrong` (folded lowercase, one word): counted as a STRONG noun for this call only. The parser passes the plural
 * Spanish-only noun after `once`/`quince` (s481 ES-PLURALS: `once naranjas`). Absent (every mapper caller), the rule is unchanged.
 */
export function isSpanishLine(line: string, alsoStrong?: string): boolean {
  if (!line) return false;
  const t = tokens(line).filter((x) => !EXCLUDED.has(x));
  const markers = new Set(t.filter((x) => MARKERS.has(x)));
  const hasShared = t.some((x) => SHARED.has(x));
  const strong = new Set(t.filter((x) => STRONG.has(x) || (!hasShared && SPANISH_STRONG_DIMINUTIVES.has(x)) || (alsoStrong !== undefined && x === alsoStrong)));
  const strongMarker = Array.from(markers).some((m) => !WEAK.has(m));
  // s483 ES-DIMINUTIVE: a listed diminutive of a STRONG or SHARED noun counts, but ONLY beside a non-weak marker (`un
  // cafecito`, `unos frijolitos`): alone it never makes a line Spanish (`manzanita soda`, `platanitos` stay English).
  // SPANISH_STRONG_DIMINUTIVES (`huevitos`) are the exception: they count as STRONG above, on a line with no SHARED noun.
  const dims = foldSpanishDiminutives(t);
  if (strongMarker && dims.some((x, i) => x !== t[i] && (STRONG.has(x) || SHARED.has(x)))) return true;
  // s483 TORTILLITA: `tortillita(s)` (its base `tortilla` is an EXCLUDED menu word) counts only right after a Spanish count,
  // `una(s)` or `de` (`tres tortillitas`, `una bolsa de tortillitas`) on a line with no English anchor; `30 gr tortillitas`,
  // `dos equis tortillitas` and `tres tortillitas with butter` stay English. A non-anchor English word does not block it
  // (`tres tortillitas chips` reads Spanish). Measure diminutives (`tacita`) never count.
  if (strongMarker && !t.some((x) => ANCHORS.has(x))
    && dims.some((x, i) => x !== t[i] && MENU_DIMINUTIVE_BASES.has(x) && i > 0 && MENU_DIMINUTIVE_LEADS.has(t[i - 1]))) return true;
  if (markers.size > 0 && strong.size > 0) return true;
  if (strongMarker && hasShared) return true;
  if (strong.size >= 2) return true;
  return strong.size >= 1 && !t.some((x) => ANCHORS.has(x));
}
