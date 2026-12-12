// A SPANISH DISH WITH NO AMOUNT IS ONE PLATE (s487 BARE-DISH; Diego's daily list 2026-12-07, item 85b, default yes:
// "a dish with no amount (ceviche, birria, una torta) logs one plate / one piece").
// A bare dish line (`ceviche`, `arroz con pollo`, `un pollo en mole`) is a qty-1 request with no unit and no digit, so
// buildOffResult() bills whatever its rungs found: the record's own small label (`ceviche` 85 g, `coctel de camaron`
// 141 g, `camarones a la diabla` 85 g) or the flat 100 g floor (`arroz con pollo`, `pollo en mole`), a third of a plate.
// Placement: buildOffResult() calls this LAST, after floorPieceSiblingGrams(), and every row but the bare salad's (`twoWay`,
// below) only ever RAISES grams, so it is raise-only against every rung above it. OFF-only by structure (bareDrinkCupOverride()'s reason): a FatSecret or
// AiGeneratedFood record never reaches it (`birria`, `huevos rancheros`, `crema de champinones` are queued).
// The grams: ONE live answer of the line with the plate word (`un plato de <dish>`; `un vaso de` for the coctel), frozen
// per row: deploy 83, warm nosave, 2026-12-10 06:11-06:13Z (seat s487 baredish, tags s487-baredish-24..30), servingTier
// count_unit_ai, MappingEventLog read after. That answer is a per-send model estimate that these records never persist,
// so the plated line keeps drawing (re-sends and MappingEventLog: ceviche 200-300 g, arroz con pollo 250-350 g, pollo en
// mole 250-300 g, the coctel glass 180-227 g); a bare line bills the fixed figure below, inside that band.
// Guards:
// - the LINE is the dish and nothing else: the folded line, a leading `un` / `una` / `el` / `la` dropped, IS the row's
//   key or one of its aliases (exact), so `ceviche de camaron`, `tacos de pescado`, `shrimp cocktail`, `chicken and
//   rice` and every branded or English line keep what they bill;
// - isBareUnitlessQty1(): qty 1, no unit (`un plato de ceviche` keeps its plate answer), no digit (`2 ceviches`), and a
//   plural with no number (`taquitos`, `tamales`) is no key (item 85a, a different row);
// - the RECORD names the dish (recordRe: a mole record must also name the chicken, a coctel record the shrimp, and a
//   shrimp record must be plain shrimp or the diabla dish) and is not a sauce, paste, powder, mix, kit, chip, cracker,
//   marinade or noodle (BARE_DISH_NOT_THE_DISH), so a retrieval that re-draws onto a jar of mole, shrimp chips or a
//   fruit cocktail keeps its bill.
// A SANDWICH TORTA IS ONE TORTA (s490 TORTA-320; Diego's daily list 2026-12-10, item 5: "'una torta' / 'un huarache' still
// 100 g: a later row at 320 g"). The two named tortas that land on an OFF sandwich record under a torta (deploy 83, warm
// nosave, 2026-12-10 19:39-19:41Z, tags s490-torta-04/15/18): `una torta de jamon` 100 g (the record's 100 g label) and
// `torta de pierna` 142 g bill one torta, 320 g (Diego's figure; the door's measured torta twins in spanish-staple-names.ts
// read 142, 236, 319.5, 360, 403 g, median 319.5). Named lines only, never a `torta de <word>` pattern: the word after
// `de` does not separate the sandwich from the omelette, the cake and the fritter (`torta de huevo`, `de queso`, `de
// elote`, `de papa`, `de camaron`), and the record must name the sandwich (a ham-only or pork-only record, or the plain
// roll bare `torta` rode, keeps its bill). s490 TORTA-BARE: bare `torta` / `tortas` now reach the same ham sandwich
// through the staple door (spanish-staple-names.ts; Diego 2026-12-10, item 26: a plain torta assumes ham), so they join
// the ham row's lines; on any other record (the roll, the olive-oil biscuit) they keep their bill. Out, each its own
// row: `un huarache` (a raw masa-shell record: grams cannot fix an identity), and the FatSecret-billed tortas
// (milanesa, ahogada, cubana, de chorizo, de tamal).
// A BARE SALAD IS ONE SALAD, NOT A PACKAGED TUB (s490 BARE-SALAD-LABEL; Diego's daily list 2026-12-10, item 22). `ensalada`,
// `una ensalada`, `salad`, `a salad` (alone, or as the bare item a segmented line hands over: `arroz y ensalada`, `pollo con una
// ensalada`, `steak with a salad`) ride whichever plain-named OFF salad retrieval picks and bill its whole label: live, deploy 86, warm
// nosave, 2026-12-11 04:44Z, 361 g (off_2553657881624) or 300 g (off_2380200266313); MappingEventLog has the same lines at 100,
// 200, 227 and 361 g on four records. The line cannot tell a side from a main, and the plain-named salad labels are bimodal
// (OffFood, 47 records named only `salad` / `ensalada` with a serving: p25 100, median 177, p75 294.5 g), so the row bills one
// fixed figure (Diego's default) in BOTH directions (`twoWay`): the only row that also lowers. Named lines only: a named salad
// (`ensalada de pollo`, `caesar salad`, `ensalada rusa`), a size word (`una ensalada grande`), `a side salad` (its own 125 g
// record), a count or a weight keep their bill; `con ensalada` after a con is already 120 g (topping-portion.ts, s490 SIDE-SALAD).
// The record must be a plain salad (the anchored recordRe), so an egg-salad or fruit-salad pick keeps its own label. GRAMS ONLY:
// both live picks carry a dense per-100 g panel (fat 21 and 15 g against a plain-salad median of 4.2 g, OffFood n=110, read
// 2026-12-10), so a bare salad still bills a rich salad's density; which record a bare salad rides is identity, queued.
// A SIZE WORD SCALES THE ONE SALAD (s490 SALAD-SIZE; Diego's daily list 2026-12-10, item 42, side effect accepted, size fix
// queued). Since #935 a bare salad rides the plain garden salad (off_5060314520002) at 150 g, but a size word kept the line off
// the row: `una ensalada grande` billed whatever retrieval's pick carried (deploy 89, warm nosave, 2026-12-11: 171 g
// package_count_sibling; MappingEventLog 300 / 170 / 171 g on three plain-salad records), and `media ensalada` (qty 0.5) billed
// half the 100 g floor, 50 g (half a 361 / 170 g label before). `sizes` names each sized line (folded, article dropped), the qty
// the parser reads for it and its share of the row's grams: grande 1.5 (225 g), pequena / chica / ensaladita 0.75 (112.5 g),
// media / half 0.5 (75 g on qty 0.5, so the card reads half of one 150 g salad). Same guards as the bare lines (the plain-salad
// recordRe, no unit, no digit, two-way); a named salad, `a big salad` / `a large salad` (a unit or its own record), `una ensalada
// verde grande` (a FatSecret record never reaches this rung) and every other row keep their bill.
// A MEDIUM SALAD IS THE ONE SALAD (s490 SALAD-MEDIANA; queued by refute-saladsize). `una ensalada mediana` / `mediano` was no size
// key, so it billed retrieval's pick, the garden salad's 171 g package_count_sibling (deploy 90, warm nosave, 2026-12-11 22:23Z,
// tags s490-saladmed-01..03), or a 361 g `Salad` label (refute-saladsize), against grande's 225 g. Medium is the
// default size, so its share is 1 (150 g, two-way like the bare line). An exact folded key: `media ensalada` (a half, qty 0.5)
// and `ensalada mediana` never meet. `a medium salad` parses `medium` as a unit (unitlessQty null) and keeps its bill.
// A COUNTED SALAD IS THAT MANY SALADS (s490 SALAD-PLURAL-SIZE; queued by refute-saladmed). A count word folded the line off every
// key, so `dos ensaladas medianas` billed 2 x the garden salad's 171 g package_count_sibling, 342 g (deploy 91, warm nosave,
// 2026-12-12 00:31Z, tag s490-saladplural-01), against 150 g for `una ensalada mediana`. countedSingular() reads a Spanish count
// word (dos..diez), drops each later word's plural -s, and the row bills count x the singular line's
// share: `dos ensaladas medianas` 300, `dos ensaladas grandes` 450, `tres ensaladas` 450. The count word must agree with the
// parser's unitlessQty (no unit, no digit), and only a qty-1 size or a bare line counts, so `dos medias ensaladas` (a half) is
// no key. Rows without `sizes` (`dos ceviches`, `dos tortas`) and a named salad keep their bill.
// A DIGIT COUNT IS A COUNT WORD (s490 SALAD-COUNT-DIGIT; queued by seat-saladplural). The caller's digit guard kept every digit
// line off the rung, so `3 ensaladas medianas` billed 3 x the garden salad's 171 g package_count_sibling, 513 g (deploy 92, warm
// nosave, 2026-12-12 02:22Z, tag s490-saladdigit-02), against 450 g for `tres ensaladas medianas`. The guard now lives here: a
// line with a digit never meets a size key or the bare lines (`1 ensalada grande` keeps its label: a digit is not a size word,
// refute-saladsize), and counts only as ONE leading integer 2..10 and no other digit, read like a count word: `2 ensaladas` 300,
// `2 ensaladas grandes` 450, `3 ensaladas medianas` 450. `2 1/2 ensaladas`, `2x ensaladas`, `12 ensaladas`, `2 ensaladas 300g`
// keep their bill.
export interface BareDishPlate {
    key: string;
    /** Folded line forms, a leading article already dropped. */
    lines: readonly string[];
    /** The RECORD name must match (folded). */
    recordRe: RegExp;
    grams: number;
    /** The serving word on the wire when it is not `plate` (`torta`). */
    serving?: string;
    /** The figure also LOWERS a bill above it (s490 BARE-SALAD-LABEL); every other row only raises. */
    twoWay?: boolean;
    /** Sized lines (s490 SALAD-SIZE): folded line -> [the qty the parser reads, the share of `grams` billed]. */
    sizes?: Readonly<Record<string, readonly [number, number]>>;
}

export const BARE_DISH_PLATES: readonly BareDishPlate[] = Object.freeze([
    // `un plato de ceviche` 300 g on off_0040232069093, the record bare `ceviche` rides (bare: its 85 g label).
    // `ceviche de pescado` rides off_2007010007836 on the 100 g floor (MappingEventLog, 2026-12-08).
    { key: 'ceviche', lines: ['ceviche', 'ceviche de pescado'], recordRe: /\bceviche\b/, grams: 300 },
    // `un plato de arroz con pollo` 350 g on off_0774756209450, the record bare `arroz con pollo` rides (bare: the floor).
    { key: 'arroz con pollo', lines: ['arroz con pollo'], recordRe: /\b(arroz con pollo|chicken (?:and|&|with) rice)\b/, grams: 350 },
    // `un plato de pollo en mole` 250 g on off_0781624009098; `pollo con mole` and `mole de pollo` ride the same record
    // on the floor (MappingEventLog, 2026-12-08/09).
    { key: 'pollo en mole', lines: ['pollo en mole', 'pollo con mole', 'mole de pollo'], recordRe: /(?=.*\bmole\b)(?=.*\b(?:pollo|chicken)\b)/, grams: 250 },
    // `un plato de camarones a la diabla` 250 g (an AiGeneratedFood record of the dish); bare rides off_0041172810769,
    // a plain shrimp record, on its 85 g label.
    { key: 'camarones a la diabla', lines: ['camarones a la diabla'], recordRe: /^(?:camarones?|shrimps?)(?: a la diabla)?$|\bdiabla\b/, grams: 250 },
    // `un vaso de coctel de camaron` 227 g on off_0245213005002, the record bare `coctel de camaron` rides (bare: its
    // 141 g label): a coctel is served by the glass, so its glass is its plate.
    { key: 'coctel de camaron', lines: ['coctel de camaron', 'coctel de camarones'], recordRe: /(?=.*\b(?:coctel|cocktail)\b)(?=.*\b(?:camaron(?:es)?|shrimps?)\b)/, grams: 227 },
    // s490 TORTA-320: `una torta de jamon` rides off_2621705103186 (a ham sandwich, its 100 g label); s490 TORTA-BARE: bare
    // `torta` / `tortas` too, through the door.
    { key: 'torta de jamon', lines: ['torta de jamon', 'torta', 'tortas'], recordRe: /(?=.*\b(?:ham|jamon)\b)(?=.*\b(?:sandwich|torta)\b)/, grams: 320, serving: 'torta' },
    // s490 TORTA-320: `torta de pierna` rides off_0735199193003 (a roast pork sandwich, its 142 g label).
    { key: 'torta de pierna', lines: ['torta de pierna'], recordRe: /(?=.*\b(?:pork|pierna)\b)(?=.*\b(?:sandwich|torta)\b)/, grams: 320, serving: 'torta' },
    // s490 BARE-SALAD-LABEL: a bare salad on a plain-salad record is one salad, up or down (361 g / 300 g labels live).
    // s490 SALAD-SIZE: a size word scales the one salad (grande 225, chica 112.5, media 75 g); s490 SALAD-MEDIANA: mediana 150 g;
    // s490 SALAD-PLURAL-SIZE: a counted plural bills count x its singular line (countedSingular()); s490 SALAD-COUNT-DIGIT: a digit too.
    { key: 'ensalada', lines: ['ensalada', 'salad', 'a salad', 'ensalada verde'],
      recordRe: /^(?:salad|ensalada|side salad|garden salad|green salad|mixed salad|mixed green salad|ensalada verde|ensalada mixta)$/,
      grams: 150, serving: 'salad', twoWay: true,
      sizes: {
          'ensalada grande': [1, 1.5], 'ensalada mediana': [1, 1], 'ensalada mediano': [1, 1],
          'ensalada pequena': [1, 0.75], 'ensalada chica': [1, 0.75], 'ensaladita': [1, 0.75],
          'media ensalada': [0.5, 0.5], 'media ensalada verde': [0.5, 0.5], 'half a salad': [0.5, 0.5],
      } },
]);

// A record that is a sauce, a paste, a powder, a mix or a kit is an ingredient of the dish, not a plate of it; a chip,
// a cracker, a snack, a noodle cup or a tostada is another food that carries the dish's name; a spread (s490: a ham
// sandwich spread) is an ingredient too, and so is a deli meat sold for a sandwich (s490 refute: OffFood names a sliced
// `Sandwich Ham` and pork `Breakfast Sandwich Steaks`, which name the meat AND a sandwich but are not one).
const BARE_DISH_NOT_THE_DISH = /\b(sauce|salsa|paste|pasta|polvo|powder|mix|seasoning|sazonador|concentrate|concentrado|kit|dry|dried|seco|secos|base|marinade|marinada|chips?|crackers?|snacks?|ramen|noodles?|tostadas?|dip|spreads?|untable|sliced|steaks?|patty|patties|^sandwich (?:ham|jamon)|jamon (?:de|para) sandwich)\b/;

const BARE_DISH_ARTICLE = /^(?:un|una|el|la)\s+/;

function dishFold(text: string): string {
    return (text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

const BARE_DISH_COUNT_WORDS: readonly string[] = ['dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez'];

/** One leading integer and no other digit (s490 SALAD-COUNT-DIGIT): `3 ensaladas medianas`, never `2 1/2 ensaladas`. */
const BARE_DISH_DIGIT_COUNT = /^\s*(\d+)\s+\D*$/;

/** `dos ensaladas medianas` / `2 ensaladas medianas` -> [2, 'ensalada mediana']: a count word or a leading digit (2..10), then
 *  each word less its last letter (the plural -s), so a singular word (`dos ensaladas mediana`) is cut to no key; else null. */
function countedSingular(line: string, rawLine: string): [number, string] | null {
    const words = line.split(' ');
    const digit = BARE_DISH_DIGIT_COUNT.exec(rawLine);
    const count = digit ? Number(digit[1]) : /\d/.test(rawLine) ? 0 : BARE_DISH_COUNT_WORDS.indexOf(words[0]) + 2;
    return count < 2 || count > 10 ? null : [count, words.slice(digit ? 0 : 1).map((w) => w.slice(0, -1)).join(' ')];
}

export interface BareDishPlateInput {
    grams: number;
    /** isBareUnitlessQty1(parsed, rawLine), computed by the caller. */
    bareRequest: boolean;
    rawLine: string;
    foodName: string;
    /** parsed.qty when the line has no unit and multiplier 1, else null (s490 SALAD-SIZE; the sized lines only). A digit line
     *  reaches only the digit count (s490 SALAD-COUNT-DIGIT: the digit guard is in bareDishPlateGrams()). */
    unitlessQty?: number | null;
}

/** One plate of a bare Spanish dish line when the cascade billed less than a plate (a `twoWay` row: any other bill), else null. */
export function bareDishPlateGrams(input: BareDishPlateInput): { grams: number; key: string; serving?: string } | null {
    if (process.env.OFF_BARE_SERVING_GUARD === '0') return null;
    const line = dishFold(input.rawLine).replace(BARE_DISH_ARTICLE, '');
    const record = dishFold(input.foodName);
    if (BARE_DISH_NOT_THE_DISH.test(record)) return null;
    const counted = countedSingular(line, input.rawLine);
    const digit = /\d/.test(input.rawLine);
    for (const row of BARE_DISH_PLATES) {
        let size = row.sizes && !digit ? row.sizes[line] : undefined;
        if (!size && row.sizes && counted) {
            const sized = row.sizes[counted[1]];
            const share = row.lines.includes(counted[1]) ? 1 : sized && sized[0] === 1 ? sized[1] : 0;
            if (share) size = [counted[0], counted[0] * share];
        }
        if (size ? input.unitlessQty !== size[0] : !(input.bareRequest && row.lines.includes(line))) continue;
        if (!row.recordRe.test(record)) return null;
        const grams = size ? row.grams * size[1] : row.grams;
        if (row.twoWay ? input.grams === grams : !(input.grams < grams)) return null;
        return row.serving ? { grams, key: row.key, serving: row.serving } : { grams, key: row.key };
    }
    return null;
}
