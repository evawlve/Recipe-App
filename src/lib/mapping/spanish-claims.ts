/**
 * restoreSpanishClaims(): put a Spanish nutrition CLAIM back on the model's English answer when the
 * answer dropped it (s483 ES-CLAIM).
 *
 * The defect (s483 seat-esclaim, 2026-12-07): the Spanish normalize prompt asks for `sin azúcar ->
 * sugar free` (SPANISH_CLAUSE in ai-normalize.ts) and the model drops it by draw: 10 fresh draws per
 * line read `coca sin azúcar` -> `coca` 7/10, `una coca cola sin azúcar` -> `coca cola` 10/10,
 * `sprite sin azúcar` -> `sprite` 10/10, `fanta sin azúcar` 10/10, `pepsi sin azúcar` 9/10,
 * `yogur sin azúcar` 9/10, `un yogur griego sin azúcar` 10/10, `chocolate sin azúcar` 8/10,
 * `jugo de naranja sin azúcar` 10/10, `gelatina sin azúcar` 10/10, `cerveza sin alcohol` 1/10,
 * `una cerveza sin alcohol` 3/10. The answer is the retrieval query and the cache key, so the line
 * bills the regular product (`una coca cola sin azúcar` -> a regular cola, 355 g / 140 kcal).
 * restoreNutritionModifiers() (llm-output-guards.ts) is the same repair for ENGLISH words; it cannot
 * see a Spanish claim, so this module is its Spanish arm: a closed phrase table, the English
 * spelling the English path already honours, prepended in the order typed.
 *
 * ADDS ONLY, and only a claim the user's own line states (the `evidence`), and only when the answer
 * carries NO spelling of the same claim in either language (`unsweetened almond milk`, `skim milk`,
 * `diet coke`, `cerveza sin alcohol` are left alone). Never invents a claim.
 *
 * THE ADD-IN SPLIT. `sin azúcar` on a drink you sweeten yourself is an add-in absence (`café sin
 * azúcar` = plain coffee, right today 10/10), on a packaged product it is the product's claim
 * (`coca sin azúcar` = the sugar-free cola). The rule is a CLOSED PRODUCT HEAD list: a claim is
 * restored only when the answer or the line names a PRODUCT_HEADS word AND neither names an
 * ADDIN_HEADS word (`café con leche sin azúcar` names milk AND coffee: left alone). Every other head
 * keeps today's answer byte-identical, so an unknown head can never regress. r2 (s483 refute-esclaim): the
 * PRODUCT head must be in the ANSWER (`tacos` for `tacos con coca sin azúcar` stays `tacos`); a claim typed after
 * `con` / `y` / `with` belongs to the second food (`cereal con leche descremada`) and is not restored; `semi
 * descremada` is not skim; cow milk has no sugar claim to restore (`unsweetened milk` won a coconut milk, live
 * 2026-12-08); `unsweetened` goes only on a PLANT milk (`milk chocolate` is never `unsweetened milk chocolate`);
 * `zero alcohol` counts as the non-alcoholic claim. The ambiguous middle
 * (oats, licuado / smoothie, atole, agua de jamaica / agua de sabor, limonada, hot chocolate, bread)
 * is in ADDIN_HEADS by default: today's reading; see the s483 seat-esclaim digest §6.
 *
 * Deliberately NOT in the table: `light` / `ligero` (the model keeps `light` in 104 of 105 draws
 * that had it, and restoreNutritionModifiers() excludes `light` for a synonym_rewrites collision; s483 ES-LIGHT
 * re-spells it on a soda or a gelatina only, lightSugarAnswer() below);
 * `semidescremada` (the model answers `skim milk`, a WRONG claim, not a dropped one: a replacement,
 * not an add-only repair, queued); `integral`, `en agua`, `sin gluten` (types and preferences, not
 * nutrition claims, and kept or translated by the model); `cero` (an English-detected line; the
 * model keeps it 10/10).
 */

/** Accent-, case- and punctuation-folded tokens. */
function fold(text: string): string[] {
    return text
        .normalize('NFD')
        .replace(/\p{Mn}/gu, '')
        .toLowerCase()
        .split(/[^a-z0-9%]+/)
        .filter(Boolean);
}

type ClaimClass = 'sugar' | 'added_sugar' | 'alcohol' | 'fat_free' | 'lactose' | 'low_fat' | 'low_sodium' | 'low_sugar' | 'low_calorie' | 'low_carb';

/** Spanish phrase (folded tokens) -> the English claim the English path honours. Longest first within a class. */
const SPANISH_CLAIMS: ReadonlyArray<{ es: readonly string[]; en: string; cls: ClaimClass }> = [
    { es: ['sin', 'azucar', 'anadida'], en: 'no sugar added', cls: 'added_sugar' },
    { es: ['sin', 'azucar', 'anadido'], en: 'no sugar added', cls: 'added_sugar' },
    { es: ['sin', 'azucares', 'anadidos'], en: 'no sugar added', cls: 'added_sugar' },
    { es: ['sin', 'azucar'], en: 'sugar free', cls: 'sugar' },
    { es: ['sin', 'azucares'], en: 'sugar free', cls: 'sugar' },
    { es: ['sin', 'endulzar'], en: 'unsweetened', cls: 'sugar' },
    { es: ['de', 'dieta'], en: 'diet', cls: 'sugar' },
    { es: ['sin', 'alcohol'], en: 'non alcoholic', cls: 'alcohol' },
    { es: ['sin', 'grasa'], en: 'fat free', cls: 'fat_free' },
    { es: ['descremada'], en: 'skim', cls: 'fat_free' },
    { es: ['descremado'], en: 'skim', cls: 'fat_free' },
    { es: ['deslactosada'], en: 'lactose free', cls: 'lactose' },
    { es: ['deslactosado'], en: 'lactose free', cls: 'lactose' },
    { es: ['sin', 'lactosa'], en: 'lactose free', cls: 'lactose' },
    ...(['bajo', 'baja', 'bajos', 'bajas'] as const).flatMap((b) => [
        { es: [b, 'en', 'grasa'], en: 'low fat', cls: 'low_fat' as const },
        { es: [b, 'en', 'sodio'], en: 'low sodium', cls: 'low_sodium' as const },
        { es: [b, 'en', 'sal'], en: 'low sodium', cls: 'low_sodium' as const },
        { es: [b, 'en', 'azucar'], en: 'low sugar', cls: 'low_sugar' as const },
        { es: [b, 'en', 'calorias'], en: 'low calorie', cls: 'low_calorie' as const },
        { es: [b, 'en', 'carbohidratos'], en: 'low carb', cls: 'low_carb' as const },
    ]),
];

/** Any of these on the ANSWER means the claim is already there (same claim, any spelling, either language). */
const SAME_CLAIM: Readonly<Record<ClaimClass, ReadonlyArray<readonly string[]>>> = {
    sugar: [['sugar', 'free'], ['sugarfree'], ['zero', 'sugar'], ['no', 'sugar'], ['0', 'sugar'], ['unsweetened'], ['diet'], ['dieta'], ['zero'], ['cero'], ['sin', 'azucar'], ['added', 'sugar'], ['light'], ['lite']],
    added_sugar: [['no', 'sugar', 'added'], ['no', 'added', 'sugar'], ['sugar', 'free'], ['sugarfree'], ['zero', 'sugar'], ['unsweetened'], ['sin', 'azucar']],
    alcohol: [['non', 'alcoholic'], ['nonalcoholic'], ['alcohol', 'free'], ['zero', 'alcohol'], ['sin', 'alcohol'], ['0', '0'], ['na']],
    fat_free: [['fat', 'free'], ['nonfat'], ['non', 'fat'], ['skim'], ['skimmed'], ['0%'], ['sin', 'grasa'], ['descremada'], ['descremado']],
    lactose: [['lactose', 'free'], ['lactosefree'], ['sin', 'lactosa'], ['deslactosada'], ['deslactosado'], ['deslactosed'], ['lactaid']],
    low_fat: [['low', 'fat'], ['lowfat'], ['reduced', 'fat'], ['fat', 'free'], ['nonfat'], ['skim'], ['light'], ['lite'], ['en', 'grasa']],
    low_sodium: [['low', 'sodium'], ['reduced', 'sodium'], ['sodium', 'reduced'], ['less', 'sodium'], ['no', 'salt'], ['en', 'sodio'], ['en', 'sal']],
    low_sugar: [['low', 'sugar'], ['reduced', 'sugar'], ['less', 'sugar'], ['sugar', 'free'], ['en', 'azucar']],
    low_calorie: [['low', 'calorie'], ['low', 'cal'], ['light'], ['lite'], ['diet'], ['en', 'calorias']],
    low_carb: [['low', 'carb'], ['carb', 'balance'], ['keto'], ['en', 'carbohidratos']],
};

/** r2: a claim typed after a joiner belongs to the second food (`cereal con leche descremada`), never to the head. */
const JOINERS: ReadonlySet<string> = new Set(['con', 'y', 'e', 'with', 'and', 'w', 'mas', 'plus']);
/** r2: `sin azúcar` on a plant milk is its claim (`unsweetened almond milk`); on cow milk it names nothing (`unsweetened milk` won a coconut milk). */
const PLANT_MILK: ReadonlySet<string> = new Set([
    'almond', 'almonds', 'almendra', 'almendras', 'soy', 'soya', 'soybean', 'coconut', 'coco', 'rice', 'arroz', 'cashew',
    'hemp', 'macadamia', 'pea', 'oat', 'oats',
]);

/**
 * Packaged / manufactured products whose `sin azúcar` (etc.) is the product's claim. English answer words
 * and Spanish line words both count. Closed list: a head that is not here keeps today's answer.
 */
export const SPANISH_CLAIM_PRODUCT_HEADS: readonly string[] = [
    // sodas
    'coca', 'cola', 'coke', 'pepsi', 'sprite', 'fanta', 'squirt', '7up', 'manzanita', 'soda', 'sodas', 'refresco', 'refrescos', 'gaseosa',
    // s483 ES-LIGHT (refute-eslight): the plural a counted line keeps (`dos pepsis light` -> name `pepsis light`)
    'pepsis', 'cokes',
    // gelatin, yogurt, dairy
    'gelatina', 'gelatinas', 'gelatin', 'jello', 'jell', 'yogur', 'yogurt', 'yogurts', 'yoghurt', 'leche', 'milk', 'queso', 'cheese',
    'crema', 'cream', 'helado', 'helados', 'nieve', 'sorbet',
    // spreads, sweets, bakery products
    'mermelada', 'jam', 'jelly', 'preserves', 'marmalade', 'chicle', 'chicles', 'gum', 'galleta', 'galletas', 'cookie', 'cookies', 'chocolate',
    'chocolates', 'dulce', 'dulces', 'candy', 'candies', 'caramelos', 'jarabe', 'syrup', 'cajeta', 'cereal', 'mayonesa', 'mayo', 'mayonnaise',
    // s483 ES-CLAIM-2: the custard and the ice pop (`flan sin azúcar` -> answer `flan`, `paleta sin azúcar` -> `paleta`)
    // (not `popsicles`: `sugar free mango popsicles` won a 2-pop regular pack, 136 g, where `mango popsicles` won one pop, 88 g)
    'flan', 'flanes', 'paleta', 'paletas', 'popsicle',
    // packaged drinks, meats, tortillas
    'jugo', 'jugos', 'juice', 'nectar', 'cerveza', 'cervezas', 'beer', 'beers', 'vino', 'wine', 'bebida', 'drink', 'drinks', 'beverage', 'jamon', 'ham',
    'salchicha', 'salchichas', 'sausage', 'sausages', 'franks', 'tortilla', 'tortillas',
];

/**
 * Drinks and dishes you sweeten (or not) yourself: `sin azúcar` there is an add-in absence, and today's answer
 * (the plain drink) is kept. The ambiguous middle is listed here by default (digest §6, Diego's question).
 */
export const SPANISH_CLAIM_ADDIN_HEADS: readonly string[] = [
    'cafe', 'coffee', 'te', 'tea', 'capuchino', 'capuccino', 'cappuccino', 'latte', 'americano', 'espresso', 'expreso', 'cortado',
    'manzanilla', 'chamomile', 'tisana', 'infusion',
    // the ambiguous middle, default = add-in reading
    'avena', 'oats', 'oatmeal', 'atole', 'champurrado', 'licuado', 'licuados', 'smoothie', 'smoothies', 'batido', 'malteada', 'jamaica',
    'hibiscus', 'horchata', 'agua', 'water', 'limonada', 'lemonade', 'naranjada', 'caliente', 'hot', 'cocoa', 'pan', 'bread', 'bolillo',
];

/** Spanish-only product words: an answer holding one was not translated and is left as answered (r2). */
const SPANISH_ANSWER: ReadonlySet<string> = new Set([
    'gelatina', 'gelatinas', 'galleta', 'galletas', 'jugo', 'jugos', 'yogur', 'refresco', 'refrescos', 'cerveza', 'cervezas',
    'mermelada', 'chicle', 'chicles', 'helado', 'helados', 'leche', 'queso', 'crema', 'jamon', 'salchicha', 'salchichas',
    'mayonesa', 'dulce', 'dulces', 'cajeta', 'nieve', 'gaseosa', 'bebida', 'paleta', 'paletas', 'flan', 'flanes',
]);
/**
 * s483 ES-CLAIM-2: the Spanish answers that DO have an English spelling retrieval honours. When the model answers
 * the bare head (`gelatina`, `helado`, `paleta`), optionally `de <flavour>`, and the line states a SUGAR claim,
 * the answer becomes the English claim + flavour + head. Measured live on build MbNMJR9DE3zJWm5ytRYgQ
 * (2026-12-08): the answer `gelatina` won a one-word `Gelatina` powder at 10 g on 3 of 3 such probes while
 * `sugar free gelatin` drew 5 of 5 sugar-free gelatins in the pool; `helado` won a plain `Helado` while
 * `sugar free ice cream` won a sugar-free one; `paleta` won a plain `Paleta` on 3 of 3 while the twin
 * `sugar free popsicle` honoured the claim. Closed on purpose: a branded or longer Spanish answer
 * (`galletas marías`, `gelatina d'gari`, `jugo del valle`, `gelatina de leche`) is still left as answered,
 * because its English spelling lost the record the plain answer held (s483 refute-esclaim, r2b arm).
 */
const SPANISH_ANSWER_EN: Readonly<Record<string, string>> = {
    gelatina: 'gelatin', gelatinas: 'gelatin', helado: 'ice cream', helados: 'ice cream', paleta: 'popsicle', paletas: 'popsicle',
    flan: 'flan', flanes: 'flan',
};
const SPANISH_FLAVOUR_EN: Readonly<Record<string, string>> = {
    fresa: 'strawberry', limon: 'lime', uva: 'grape', naranja: 'orange', pina: 'pineapple', cereza: 'cherry', frambuesa: 'raspberry',
    durazno: 'peach', mango: 'mango', vainilla: 'vanilla', chocolate: 'chocolate', sandia: 'watermelon', mora: 'blackberry', coco: 'coconut',
};
/**
 * A bare gelatin takes `gelatin snack`: live on MbNMJR9DE3zJWm5ytRYgQ (2026-12-08) `sugar free gelatin` won a 333 kcal/100 g
 * sugar-free gelatin POWDER at a 64 g sibling serving (213 kcal) on 2 of 3 probes, while `sugar free gelatin snack` won a
 * prepared sugar-free cup (92 g, 5 kcal) on 2 of 2 and in the replay. A flavoured gelatin keeps `<flavour> gelatin`
 * (`sugar free strawberry gelatin` won a prepared 99 g record).
 */
const BARE_GELATIN = 'gelatin snack';
const ANSWER_ARTICLES: ReadonlySet<string> = new Set(['un', 'una', 'el', 'la', 'los', 'las']);

/** `gelatina` / `una gelatina de fresa` -> `gelatin` / `strawberry gelatin`; null for any other answer shape. */
function englishSpanishAnswer(cand: readonly string[]): string | null {
    const t = cand.filter((w, i) => !(i === 0 && ANSWER_ARTICLES.has(w)));
    const head = SPANISH_ANSWER_EN[t[0] ?? ''];
    if (!head) return null;
    if (t.length === 1) return head === 'gelatin' ? BARE_GELATIN : head;
    if (t.length === 3 && t[1] === 'de' && SPANISH_FLAVOUR_EN[t[2]]) return `${SPANISH_FLAVOUR_EN[t[2]]} ${head}`;
    return null;
}
/**
 * s483 ES-LIGHT: in Mexico `light` on a soda is the diet / zero-sugar soda (`pepsi light`, `refresco light`), and `gelatina
 * light` is the sugar-free gelatin (D'Gari light is sugar-free). The model keeps `light`, and retrieval reads it as a fat
 * word: live on build MbNMJR9DE3zJWm5ytRYgQ (2026-12-08, seat-eslight) `pepsi light` / `una pepsi light` won a regular
 * Pepsi on 6 of 6 probes (no diet record in the pool), `refresco light` a regular soda 6 of 6, `coke light` a regular Coke,
 * `gelatina light` a regular gelatin powder (10 g) 3 of 3; the paired replay of the line with the spellings below won a
 * 0-4 kcal diet record (`diet pepsi`, `diet soda`, `diet coke`) and the prepared sugar-free cup (`sugar free gelatin snack`).
 * CLOSED map, measured per word: `cola light` already wins a light cola and is not a key; `coca` is (refute-eslight: the
 * gate-skipped `una coca light` won a regular Coca-Cola, 330 g / 132 kcal, on 2 of 3 runs and live; `diet coke` won a Diet Coke
 * 3 of 3); `7up light` -> `diet 7up` won a
 * regular 7up in the replay (the brand-named records outrank the diet ones) and `sprite light` -> `diet sprite` a regular
 * Sprite, so both are left out; `diet manzanita sol` won a regular 2 L bottle; `squirt` is a unit word to the parser;
 * `fresca` is also an adjective.
 * Beer, dairy, meat, mayonnaise and ice cream keep `light` (a light / reduced-fat record wins there today).
 * Fires only when the LINE's head says light AND the answer, less one leading article and its light word, is exactly a
 * key (or a bare gelatina / gelatin answer); a soda key must name the same drink as a word on the line's head
 * (`una pepsi light` answered `light cola` is left as answered).
 */
// The plurals too (refute-eslight): `gelatinas lights` shares the cache key of `gelatina light` and, left as answered,
// saved a regular record under it.
const LIGHT_WORDS: ReadonlySet<string> = new Set(['light', 'lights', 'lite', 'ligero', 'ligera', 'ligeros', 'ligeras']);
const LIGHT_SODA_EN: Readonly<Record<string, string>> = {
    pepsi: 'diet pepsi', pepsis: 'diet pepsi', coke: 'diet coke', cokes: 'diet coke', coca: 'diet coke', soda: 'diet soda',
    sodas: 'diet soda', refresco: 'diet soda', refrescos: 'diet soda', gaseosa: 'diet soda',
};
const LIGHT_ARTICLES: ReadonlySet<string> = new Set(['un', 'una', 'el', 'la', 'a', 'an', 'the']);
const FLAVOUR_EN: ReadonlySet<string> = new Set(Object.values(SPANISH_FLAVOUR_EN));

/** The sugar-free spelling for a `light` soda / gelatina answer (see LIGHT_SODA_EN), else null. `head` = the line's head words. */
function lightSugarAnswer(head: readonly string[], cand: readonly string[]): string | null {
    if (!head.some((w) => LIGHT_WORDS.has(w))) return null;
    const t = cand.filter((w, i) => !(i === 0 && LIGHT_ARTICLES.has(w)));
    const rest = t.filter((w) => !LIGHT_WORDS.has(w));
    if (rest.length === 0 || t.length - rest.length > 1) return null;
    const soda = rest.length === 1 ? LIGHT_SODA_EN[rest[0]] : undefined;
    if (soda) return head.some((w) => LIGHT_SODA_EN[w] === soda) ? soda : null;
    if (!head.some((w) => w === 'gelatina' || w === 'gelatinas')) return null;
    if (rest.length === 1 && rest[0] === 'gelatin') return `sugar free ${BARE_GELATIN}`;
    // The model's English flavour answer (`gelatina de fresa light` -> `light strawberry gelatin`, 4 of 4 draws): the ES-CLAIM-2 spelling.
    if (rest.length === 2 && rest[1] === 'gelatin' && FLAVOUR_EN.has(rest[0])) return `sugar free ${rest[0]} gelatin`;
    const en = rest[0].startsWith('gelatina') ? englishSpanishAnswer(rest) : null;
    return en ? `sugar free ${en}` : null;
}
const SODA: ReadonlySet<string> = new Set(['coca', 'cola', 'coke', 'pepsi', 'pepsis', 'cokes', 'sprite', 'fanta', 'squirt', '7up', 'manzanita']);
const JUICE: ReadonlySet<string> = new Set(['jugo', 'jugos', 'juice', 'nectar']);
const PRODUCT: ReadonlySet<string> = new Set(SPANISH_CLAIM_PRODUCT_HEADS);
const ADDIN: ReadonlySet<string> = new Set(SPANISH_CLAIM_ADDIN_HEADS);

function phraseAt(tokens: readonly string[], phrase: readonly string[]): number {
    outer: for (let i = 0; i + phrase.length <= tokens.length; i++) {
        for (let j = 0; j < phrase.length; j++) if (tokens[i + j] !== phrase[j]) continue outer;
        return i;
    }
    return -1;
}

export interface SpanishClaimRepair {
    /** The repaired answer; equal to the trimmed input when nothing fired. */
    restored: string;
    /** Claim words added (English before the name, or `zero sugar` / `no sugar added` after it). Empty when nothing fired. */
    added: string[];
}

/**
 * Restore the Spanish claims `evidence` (the user's line) states that `candidate` (the model's answer)
 * dropped, put back on the answer (see the spelling rule inside).
 */
export function restoreSpanishClaims(evidence: string, candidate: string | null | undefined): SpanishClaimRepair {
    const base = (candidate ?? '').trim();
    if (!base || !evidence) return { restored: base, added: [] };
    const ev = fold(evidence);
    const cand = fold(base);
    if (ev.length === 0 || cand.length === 0) return { restored: base, added: [] };
    const words = [...ev, ...cand];
    // r2: the PRODUCT head must be in the ANSWER (the food the line bills), not only on the line: `tacos` for
    // `tacos con coca sin azúcar`, `quesadilla` for `quesadilla con queso bajo en grasa` stay as answered.
    if (!cand.some((w) => PRODUCT.has(w)) || words.some((w) => ADDIN.has(w))) return { restored: base, added: [] };
    const joinAt = ev.findIndex((w, i) => i > 0 && JOINERS.has(w));
    const headEnd = joinAt < 0 ? ev.length : joinAt;
    // r2: cow milk (the answer's last word is milk/leche and no plant word) has no sugar claim to restore.
    const cowMilk = ['milk', 'leche'].includes(cand[cand.length - 1]) && !cand.some((w) => PLANT_MILK.has(w));
    // s483 ES-LIGHT: Mexican `light` on a soda or a gelatina is the sugar-free product (lightSugarAnswer()).
    const light = lightSugarAnswer(ev.slice(0, headEnd), cand);
    if (light) return { restored: light, added: [light.startsWith('diet') ? 'diet' : 'sugar free'] };
    // s483 ES-CLAIM-2 (refute-esclaim2): the model echoes the claim in Spanish (`gelatina sin azucar` -> `gelatina sin
    // azucar` on 5 of 8 draws, which won an unflavoured gelatin powder, 23 g); same measured spelling as below, only when
    // the line's head says `sin azúcar`.
    const sinAzucar = phraseAt(ev.slice(0, headEnd), ['sin', 'azucar']) >= 0;
    if (sinAzucar && cand.length > 2 && cand[cand.length - 2] === 'sin' && cand[cand.length - 1] === 'azucar') {
        const echo = englishSpanishAnswer(cand.slice(0, -2));
        if (echo) return { restored: `sugar free ${echo}`, added: ['sugar free'] };
    }
    // ... or answers the English claim on the bare head (`sugar free gelatin`, `sugar free paleta`: NO winner in the replay).
    if (sinAzucar && cand.length > 2 && cand[0] === 'sugar' && cand[1] === 'free') {
        const tail = cand.slice(2);
        const sf = tail.length === 1 && tail[0] === 'gelatin' && ev.some((w) => w.startsWith('gelatin')) ? BARE_GELATIN : englishSpanishAnswer(tail);
        if (sf && sf !== tail.join(' ')) return { restored: `sugar free ${sf}`, added: ['sugar free'] };
    }

    const hits: { en: string; at: number; len: number; cls: ClaimClass }[] = [];
    for (const c of SPANISH_CLAIMS) {
        const at = phraseAt(ev, c.es);
        if (at < 0) continue;
        if (at >= headEnd) continue;
        // r2: `semi descremada` / `semi-descremada` is semi-skimmed (2%), not skim.
        if (c.cls === 'fat_free' && at > 0 && ev[at - 1] === 'semi') continue;
        if ((c.cls === 'sugar' || c.cls === 'added_sugar') && cowMilk) continue;
        // One claim per class, and a phrase inside a longer one that already matched (`sin azucar` in
        // `sin azucar anadida`) is that claim, not a second one.
        if (hits.some((h) => h.cls === c.cls || h.en === c.en || (at < h.at + h.len && h.at < at + c.es.length))) continue;
        if (SAME_CLAIM[c.cls].some((p) => phraseAt(cand, p) >= 0)) continue;
        hits.push({ en: c.en, at, len: c.es.length, cls: c.cls });
    }
    if (hits.length === 0) return { restored: base, added: [] };
    hits.sort((a, b) => a.at - b.at);
    // Spelling, measured on the s483 replay arms: a brand soda gets `zero sugar` after the name (`sugar free sprite` / `sugar free coca` admitted nothing, and the
    // records read `Sprite Zero Sugar`, `Coca-Cola Zero Sugar`); a juice gets `no sugar added` after the name
    // (`sugar free orange juice` won a with-sugar juice); a milk gets `unsweetened` (`sugar free soy milk` won a coffee
    // drink; the records read `Unsweetened Soy Milk`). Everything else: the English claim before the name.
    // r2: a model answer still in Spanish (`gelatina`, `galletas marías`) is left as answered. Measured on the
    // s483 refute-esclaim paired replay: the typed Spanish phrase put back (`gelatina sin azucar`) won an unflavoured
    // gelatin powder (`sin sabor`) on 7 of 7 such draws, and the English claim (`sugar free galletas marías`) lost a
    // record the plain answer already held on 7; leaving the answer alone moved nothing.
    if (cand.some((w) => SPANISH_ANSWER.has(w))) {
        // s483 ES-CLAIM-2: a bare head (+ `de <flavour>`) with a measured English spelling, sugar claims only.
        const en = englishSpanishAnswer(cand);
        if (!en || !hits.every((h) => h.cls === 'sugar')) return { restored: base, added: [] };
        return { restored: `sugar free ${en}`, added: ['sugar free'] };
    }
    const soda = words.some((w) => SODA.has(w));
    const juice = words.some((w) => JUICE.has(w));
    // r2: a plant milk (`almond milk`), never a food that merely names milk (`milk chocolate`: unsweetened = baking chocolate).
    const milk = ['milk', 'leche'].includes(cand[cand.length - 1]) && cand.some((w) => PLANT_MILK.has(w));
    const before: string[] = [];
    const after: string[] = [];
    for (const h of hits) {
        const sugar = h.cls === 'sugar' || h.cls === 'added_sugar';
        if (sugar && soda && h.en !== 'diet') after.push('zero sugar');
        else if (sugar && juice) after.push('no sugar added');
        else if (h.en === 'sugar free' && milk) before.push('unsweetened');
        else before.push(h.en);
    }
    // s483 ES-CLAIM-2: the model's own bare `gelatin` with the sugar claim takes the measured prepared-cup spelling too.
    // refute-esclaim2: only when the LINE names gelatina (`grenetina` = unflavoured gelatin powder: `una cucharada de
    // grenetina sin azúcar` billed 13 g / 43 kcal as `sugar free gelatin`, 13 g / 1 kcal as `sugar free gelatin snack`).
    if (cand.length === 1 && cand[0] === 'gelatin' && ev.some((w) => w.startsWith('gelatin')) && before.length === 1 && before[0] === 'sugar free' && after.length === 0) {
        return { restored: `sugar free ${BARE_GELATIN}`, added: ['sugar free'] };
    }
    const added = [...before, ...after];
    return { restored: [...before, base, ...after].join(' ').trim(), added };
}
