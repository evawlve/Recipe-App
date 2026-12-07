/**
 * Spanish staple names -> their English form, before retrieval, the cache keys and the LLM stages
 * (s459 ES-BARE-STAPLE; MEDIA-LUNA is one member).
 *
 * MECHANISM. Retrieval is name-based against a corpus indexed in English, and the US OFF ingest
 * carries Spanish product names. A Spanish staple that reaches retrieval UNTRANSLATED therefore wins
 * a same-named branded record instead of the food:
 *   media luna  -> OFF "Luna" (a LUNA bar, 48 g / 188 kcal); the whole pool is Luna products
 *   sal         -> OFF "Manteiga com Sal" (salted butter, 74 kcal)
 *   cafe        -> OFF "Cafe" (462 kcal/100 g)
 *   cerveza     -> OFF "Cerveza" (8.5 kcal/100 g, 30 kcal a can)
 *   vino tinto  -> OFF "Spanish Style Chorizo al Vino Tinto" (379 kcal)
 * It reaches retrieval untranslated by two routes, and the normalize LLM cannot close either:
 *   1. isSpanishLine() is FALSE, so the line never gets the Spanish prompt: `media luna` (a WEAK
 *      marker and a noun outside its lexicon), bare SHARED nouns `sal` / `cafe` (deliberately never
 *      Spanish alone: they are English menu words), `vino tinto` (no marker). The English prompt keeps
 *      the name (AiNormalizeCache `media luna` -> `media luna`) or the gate skips the model because
 *      the quick gather found the same-named record.
 *   2. isSpanishLine() is TRUE and the Spanish prompt still keeps the Spanish noun as
 *      `normalized_name` (AiNormalizeCache `ES:cerveza` -> `cerveza`, `ES:una cerveza` -> `cerveza`).
 * So this is deterministic, like rewriteRegionalDishWords(): a closed table, applied at that function's
 * seats (preflight parsed.name, normalizeIngredientName(), the normalize and simplify LLM inputs) plus
 * baseName in mapIngredientWithFallback() (the segmenter's normalizedForm). It MOVES keys (FoodMapping
 * and AiNormalizeCache `media luna` -> `croissant`) and needs no RULES_VERSION bump: nothing stale sits
 * at a new key (the C70 row 4 precedent in validated-mapping-helpers.ts).
 *
 * TWO TIERS, both accent-folded and case-insensitive:
 *   - WHOLE NAMES: rewritten only when the whole name is the word, optionally after one Spanish
 *     article (`una cerveza` -> `beer`). `sal`, `cafe`, `vino` are also English menu words, so a
 *     longer name (`cafe latte`, `chorizo al vino tinto`) is never touched. `cafe con leche` is its own
 *     member and maps to itself: the entry only folds the accent and drops the article (s473 S2).
 *   - PHRASES: `media luna` / `medialuna` and plurals have no English reading at all, so they are
 *     rewritten wherever they stand (`media luna de chocolate` -> `croissant de chocolate`); a
 *     leading article before one is dropped. detectBrandInQuery() scans the line through
 *     maskSpanishStaplePhrases(), so `luna` inside the phrase is not the Luna Bar brand; `luna bar`,
 *     `luna protein bar` and bare `luna` contain no phrase and keep the brand.
 *     Known residual (s459 rf-staple): a longer name becomes code-mixed (`media luna de jamon y queso`
 *     -> `croissant de jamon y queso`) and the English normalize keeps it, so it can still miss the
 *     ham-and-cheese croissant; on the route it was a Luna bar before (measured), so it is not worse.
 *
 * s473 S2 COMPOSITE: four whole composite names. Live (deploy 60, cold) the Spanish normalize keeps each as typed or cuts it
 * to its dish word, and the served record is another food: `arroz con frijoles` -> rice pudding, `medio pan de elote` -> a corn
 * sauce, `una torta de jamon` -> a plain roll (`torta`), `un cafe con leche` -> a 50 g restaurant record (the article moves the
 * normalize key; plain `cafe con leche` is right). Their English names, probed cold: rice and beans 120 g / 190 kcal,
 * cornbread 113 g / 410 kcal, ham sandwich 100 g / 377 kcal. NOT here: `pan con mantequilla` and `cereal con leche` (one English
 * item is wrong: `bread with butter` -> a buttered-top bread 14 g; two foods need the segmenter, not this table).
 * s475 S2f DISH NAMES: two whole dish names, the same route (an `ES:` row keeps the name), each served another food on
 * deploy 61: `dos enchiladas de pollo` -> a chicken consomme 100 g / 25 kcal, `2 huevos revueltos` -> an AI-generated
 * "Huevos Revueltos" 300 g / 456 kcal. English, live: FoodMapping `chicken enchilada` -> OFF Morrisons "Chicken Enchiladas"
 * (152 kcal/100 g), `egg scrambled` -> a whole scrambled egg, 122 g / 202 kcal for two.
 * s476 S2 USAGE: Diego's usage calls (2026-12-01): bare `platano` is a banana (not a plantain), `sopa de arroz` is Mexican
 * rice (the side dish, not a rice soup). Deploy 62 served each another food: `platano` -> FS "Plantains" 148 g / 181 kcal,
 * `sopa de arroz` -> OFF "Arroz sopa mani" (a canned peanut-rice drink) 360 g / 230 kcal. English, live: FoodMapping `banana`
 * -> FDC "Bananas, raw" (89 kcal/100 g, 118 g / 105 kcal), `mexican rice` -> FS "Mexican Rice" (82 kcal/100 g, a cup 243 g /
 * 199 kcal). Whole names only, so `platano macho`, `platanos fritos` and `sopa de fideo` keep theirs (`licuado de platano` is its
 * own member since s483).
 * s479 CALDO-CUP: `caldo de pollo` -> `chicken soup` (Diego 2026-12-01: the soup dish, a cup about 75 kcal), with its plain twin
 * `sopa de pollo`. Live before (deploy 64, 2026-12-02, cold): `una taza de caldo de pollo` -> OFF Campbell's "Caldo De Pollo" (a
 * broth) 240 g / 8 kcal, `una taza de sopa de pollo` -> OFF Maggi's dry noodle pack 120 g / 420 kcal. The entry was dropped
 * before deploy 63 because `chicken soup` then won OFF Lew's & Son (a cup 232 kcal); SOUP_DISH_QUERY in simple-rerank.ts owns why, and
 * the fix. Bare `caldo`, `consome de pollo` and `un plato de caldo de pollo` (`plato` is no unit) keep theirs.
 * Known residual: the parser strips every unit, so `un sobre de sopa de pollo` (a dry packet, 41 g / 144 kcal) becomes a packet of the
 * served soup (English twin 85 g / 26 kcal). No such line has been logged.
 * Never `licuado de platano` -> `banana smoothie`: the one English record, OFF "Banana Smoothie", carries a protein-shake panel
 * (1.35 g carbs, 7.5 g protein per 100 g), so a licuado would bill 2.7 g of carbs. s483 maps it to `banana milk` (below).
 * s481 ES-ANSWER: SEAT 2, the whole-name tier read on the normalize model's ANSWER (rewriteSpanishStapleAnswer()). The seats
 * above read what the user typed, so a wrapper the parser does not strip hides a member: `un plato de caldo de pollo`
 * (`plato` is no unit and no article) reaches the Spanish normalize whole, the model answers `caldo de pollo` (AiNormalizeCache
 * `ES:un plato de caldo de pollo`, 2026-11-09), and that answer went to retrieval untranslated: Campbell's "Caldo De Pollo" (a
 * broth) 240 g / 8 kcal on deploy 67. Same shape as the zero-calorie seat 2 (`un vaso de agua` -> `agua`). The answer is
 * rewritten only when it IS a member (whole name, one optional article) and the user's own line holds that member's words,
 * so a model translation INTO a member the user never typed is left alone. Two members join with it, each the served record
 * on deploy 67 against its English twin probed cold the same day: `quesadilla de queso` (OFF "Queso Quesadilla", a cheese,
 * 28 g / 100 kcal; `cheese quesadilla` 167 g / 540 kcal) and `enchiladas rojas` (StarLite plant-based "Chick'n" enchiladas
 * 55.5 g / 79 kcal; `red enchiladas` 128 g / 230 kcal). `una orden de enchiladas rojas` reaches its member only through seat 2.
 * NOT here (s481): `champurrado` (no English name; `chocolate atole` is a dry mix on the 100 g floor). `caldo de res` (`beef
 * vegetable soup` is 21 kcal/100 g, under a soup's band) and `licuado de platano` joined in s483 ES-DISH (below).
 * s483 ES-DISH: four more members, the same route (the Spanish normalize keeps the name or answers a word that floors).
 * Deploy 76 (2026-12-07), each line's served record against its English twin replayed offline on frozen pools (Mac, pin
 * 9562780e, read-only): `frijoles` -> `pinto beans` (the model's `beans` is OFF "Beans" on the 100 g floor; `pinto beans`
 * bills a real serving, and its warm key `bean pinto` is FDC 175200, cooked), `pozole rojo` -> `pozole` (La Costena "Pozole
 * Rojo" bills its 100 g label serving; `pozole` is a bowl, 245 g), `caldo de res` -> `mexican beef soup` (a Knorr bouillon,
 * 60 g / 9 kcal; the twin is a served-soup record, fs_2987), `licuado de platano` -> `banana milk` (a plantain product on the floor;
 * the twin is a banana milk drink, 240 g / 137 kcal; `banana smoothie` stays refused, above). Through seat 2 they also catch
 * `un plato de pozole rojo` and `una taza de frijoles de la olla` (the model answers `frijoles`). Three more from a 40-line
 * sweep of everyday Mexican home lines, each served another food today: `tostada(s) de pollo` -> `chicken tostada(s)` (OFF
 * "Pollo", plain chicken), `tacos de barbacoa` -> `barbacoa tacos` (the meat on the 100 g floor). NOT here: `enchiladas
 * verdes` (`green enchiladas` wins a frozen entree whose label serving is two enchiladas, 210 g, so `dos enchiladas verdes`
 * would bill four, 420 g / 920 kcal: a per-enchilada record first), `atole de avena` (dry oats today, but `oatmeal` in any
 * English target is rewritten to dry `rolled oats` by normalization-rules.ts when the model is skipped: a cooked-oats row),
 * `champurrado`
 * (every English twin is a dry mix on the floor or a thinner hot cocoa: a record row), `avena` (`un tazon de avena` reaches the
 * model whole and it answers English `oats`: a vessel-unit and cooked-state row, not a name).
 * Pure and idempotent (the one output that is also an input, `cafe con leche`, maps to itself). Text with no match is returned byte-identical.
 * Deliberately NOT here, each measured cold on deploy 44 (s459 pd-luna): `pan` / `un pan` (a "Pan"
 * bread record, 375 kcal/100 g: the right food), `te` / `un te` (a Tea record), `cuernito` (also a
 * pasta and a pork-rind word in Mexico), `corona` (a brand, served warm as Corona Extra).
 * The class is sized (s459 rf-staple, 102 Spanish staples): 45 reach retrieval untranslated, and all
 * but the table's members resolve to the right food through a Spanish-labelled US record (`queso`,
 * `jamon`, `helado`, `tocino`, `elote`, ...), so translating them would move right answers. Seen and
 * NOT added: `ron` (today "Rons" 286 kcal, but English `rum` itself resolves to a rum cake, 398 kcal: not better).
 * s462 STAPLE2: bare `dulce` is candy (Diego's ruling 2026-11-17; it was "seen and not added" as ambiguous) and `chocolate caliente`
 * is hot chocolate. Deploy 49 cold: `dulce` / `un dulce` -> OFF "n'dulce" 1,000 g / 3,214 kcal, `2 dulces` -> "Dulces Enchilados"
 * 227 g / 907 kcal, `chocolate caliente` -> a "Chocolate Caliente Mexicano" mix whose density bills `una taza de chocolate caliente`
 * at 559 kcal. Whole names only, so `dulce de leche`, `pan dulce`, `papa dulce` and `chocolate caliente con malvaviscos` keep their
 * names; no member detects a brand (detectBrandInQuery() on each), so the phrase tier's mask is not needed.
 */

/** Whole-name table: folded lowercase Spanish name -> English name. */
export const SPANISH_STAPLE_WHOLE_NAMES: Readonly<Record<string, string>> = {
    'sal': 'salt',
    'cafe': 'coffee',
    'cerveza': 'beer',
    'cervezas': 'beers',
    'vino': 'wine',
    'vinos': 'wine',      // not `wines`: that retrieves a red-wines simmer sauce (s459 rf-staple)
    'vino tinto': 'red wine',
    'vino blanco': 'white wine',
    'vino rosado': 'rose wine',
    // s459 rf-staple: the same mechanism, measured on a 102-word staple vocabulary (Mac full-mapper
    // replay, cold, stack 8426e9d9): each one's same-named US record is a DIFFERENT food today.
    'pina': 'pineapple',     // FS "Pina Colada" 133 g / 230 kcal
    'papa': 'potato',        // OFF "Papas" chips, 100 g / 606 kcal
    'te verde': 'green tea', // OFF "VERDE" 100 g / 21 kcal
    // s462 STAPLE2 (Diego 2026-11-17: bare `dulce` = candy). Deploy 49 cold, each one's same-named record is another food.
    'dulce': 'candy',                       // OFF "n'dulce" 1,000 g / 3,214 kcal
    'dulces': 'candy',                      // OFF "Dulces Enchilados" 227 g / 907 kcal
    'chocolate caliente': 'hot chocolate',  // OFF "Chocolate Caliente Mexicano" (a mix: a cup bills 559 kcal)
    // s473 S2 COMPOSITE: whole Spanish composite names the Spanish normalize keeps as typed (AiNormalizeCache `ES:` rows,
    // 11-01/11-09), so retrieval wins a Spanish-named record on the shared tokens. Deploy 60 cold (2026-11-30).
    'arroz con frijoles': 'rice and beans',  // OFF "Arroz con leche" (rice pudding) 85 g / 143 kcal
    'pan de elote': 'cornbread',             // OFF "Salsa De Elote" (a sauce), flat 100 g default
    'torta de jamon': 'ham sandwich',        // nf `torta` (jamon dropped) -> OFF "Torta (Roll)" 135 g / 360 kcal
    'cafe con leche': 'cafe con leche',      // fold only: `un café con leche` keyed `ES:un cafe con leche` -> FS Cheesecake Factory 50 g
    // s475 S2f DISH NAMES: deploy 61 (2026-11-30), the served record today.
    'enchiladas de pollo': 'chicken enchiladas', // OFF "Consome de Pollo" 100 g / 25 kcal
    'huevos revueltos': 'scrambled eggs',        // AiGeneratedFood "Huevos Revueltos" 300 g / 456 kcal for two eggs
    // s476 S2 USAGE (Diego 2026-12-01): deploy 62, the served record today.
    'platano': 'banana',              // FS "Plantains" 148 g / 181 kcal
    'platanos': 'bananas',            // the plural: `ES:platano` reads plantain, and no row holds the plural
    'sopa de arroz': 'mexican rice',  // OFF "Arroz sopa mani" (a canned drink) 360 g / 230 kcal
    // s479 CALDO-CUP (Diego 2026-12-01): deploy 64, a cup today.
    'caldo de pollo': 'chicken soup', // OFF Campbell's "Caldo De Pollo" (a broth) 240 g / 8 kcal
    'sopa de pollo': 'chicken soup',  // OFF Maggi "Sopa sabor pollo fideos" (a dry pack) 120 g / 420 kcal
    // s481 ES-ANSWER: deploy 67 (2026-12-05), the served record today; English twin probed cold the same day.
    'quesadilla de queso': 'cheese quesadilla', // OFF "Queso Quesadilla" (a cheese) 28 g / 100 kcal; twin 167 g / 540 kcal
    'enchiladas rojas': 'red enchiladas',       // StarLite plant-based "Enchiladas Chick'n Rojas" 55.5 g / 79 kcal; twin 128 g / 230 kcal
    // s483 ES-DISH: deploy 76 (2026-12-07), the served record today; English twin from the offline frozen-pool replay (Mac, 9562780e).
    'frijoles': 'pinto beans',            // `beans` (the model's answer): OFF "Beans" on the 100 g floor; twin OFF pinto beans 126 g, warm key `bean pinto` = FDC 175200 cooked
    'pozole rojo': 'pozole',              // OFF La Costena "Pozole Rojo" 100 g / 87 kcal; twin OFF Juanita's "Pozole" 245 g / 331 kcal (FoodMapping `pozole`)
    'caldo de res': 'mexican beef soup',  // OFF Knorr "Caldo con sabor a res" (a bouillon) 60 g / 9 kcal; twin fs_2987 (a served soup)
    'licuado de platano': 'banana milk',  // OFF "Platano del Campo" (a plantain) on the 100 g floor; twin OFF "banana milk" 240 g / 137 kcal
    // s483 ES-DISH, the next batch (`more-lines`): each one's served record today is another food; twin replayed the same way.
    'tostada de pollo': 'chicken tostada',    // OFF "Pollo" (plain chicken) 200 g; twin fs_2246149 (a tostada)
    'tostadas de pollo': 'chicken tostadas',  // the same OFF "Pollo"; twin fs_2246149, billed per tostada
    'tacos de barbacoa': 'barbacoa tacos',    // OFF "Barbacoa" (the meat) on the 100 g floor for three; twin fs_55157298, billed per taco
};

const ARTICLE = '(?:(?:un|una|unos|unas|el|la|los|las)\\s+)?';
const wholeKeys = Object.keys(SPANISH_STAPLE_WHOLE_NAMES)
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/ /g, '\\s+'))
    .join('|');
const WHOLE_NAME = new RegExp(`^\\s*${ARTICLE}(${wholeKeys})\\s*$`, 'i');
/** The phrase tier: `media luna` / `medias lunas` / `medialuna(s)` (and `media-luna`) -> croissant(s), plural by the `luna` token. */
const PHRASE = /\b(?:medias?[\s-]+lunas?|medialunas?)\b/i;
const PHRASE_ALL = /\b(?:medias?[\s-]+(lunas?)|media(lunas?))\b/gi;
const LEADING_ARTICLE_BEFORE_PHRASE = /^\s*(?:un|una|unos|unas)\s+(?=(?:medias?[\s-]+lunas?|medialunas?)\b)/i;

function fold(text: string): string {
    return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * The PHRASE tier alone, on raw text (no fold, no article drop): what detectBrandInQuery() scans, so
 * `luna` inside `media luna` is never read as the Luna Bar brand. Without it the brand survives the
 * rewrite: on the segmenter path preserveDroppedBrand() prepends it (`luna croissant` -> a Luna bar,
 * measured in the s459 pd-luna replay), and every path hands it to rerank as targetBrand.
 */
export function maskSpanishStaplePhrases(text: string): string {
    if (!text || !PHRASE.test(text)) return text;
    return text.replace(PHRASE_ALL, (_m: string, a?: string, b?: string) =>
        ((a ?? b ?? '').toLowerCase().endsWith('s') ? 'croissants' : 'croissant'));
}

/** The rewrite. See the module header for the tiers, the measured members and the exclusions. */
export function rewriteSpanishStapleNames(text: string): string {
    if (!text) return text;
    const folded = fold(text);
    const whole = folded.match(WHOLE_NAME);
    if (whole) {
        const english = SPANISH_STAPLE_WHOLE_NAMES[whole[1].toLowerCase().replace(/\s+/g, ' ')];
        if (english) return english;
    }
    if (!PHRASE.test(folded)) return text;
    return folded
        .replace(LEADING_ARTICLE_BEFORE_PHRASE, '')
        .replace(PHRASE_ALL, (_m: string, a?: string, b?: string) =>
            ((a ?? b ?? '').toLowerCase().endsWith('s') ? 'croissants' : 'croissant'));
}

/**
 * SEAT 2 (s481 ES-ANSWER): the whole-name tier on the normalize model's answer (normalized_name or canonical_base).
 * `answer` is rewritten only when it is a member (one optional article) AND `line`, the user's own line, holds the
 * member's words (folded, whole words); otherwise it is returned byte-identical. The phrase tier is not read here:
 * it already rewrites the line wherever the phrase stands, so the model never sees one. See the module header.
 */
export function rewriteSpanishStapleAnswer(answer: string, line: string): string {
    if (!answer) return answer;
    const whole = fold(answer).match(WHOLE_NAME);
    if (!whole) return answer;
    const key = whole[1].toLowerCase().replace(/\s+/g, ' ');
    const english = SPANISH_STAPLE_WHOLE_NAMES[key];
    if (!english) return answer;
    const typed = new RegExp(`(?:^|[^a-z0-9])${key.replace(/ /g, '\\s+')}(?:$|[^a-z0-9])`);
    return typed.test(fold(line || '').toLowerCase()) ? english : answer;
}
