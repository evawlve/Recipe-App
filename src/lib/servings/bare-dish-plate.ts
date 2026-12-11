// A SPANISH DISH WITH NO AMOUNT IS ONE PLATE (s487 BARE-DISH; Diego's daily list 2026-12-07, item 85b, default yes:
// "a dish with no amount (ceviche, birria, una torta) logs one plate / one piece").
// A bare dish line (`ceviche`, `arroz con pollo`, `un pollo en mole`) is a qty-1 request with no unit and no digit, so
// buildOffResult() bills whatever its rungs found: the record's own small label (`ceviche` 85 g, `coctel de camaron`
// 141 g, `camarones a la diabla` 85 g) or the flat 100 g floor (`arroz con pollo`, `pollo en mole`), a third of a plate.
// Placement: buildOffResult() calls this LAST, after floorPieceSiblingGrams(), and it only ever RAISES grams, so it is
// raise-only against every rung above it. OFF-only by structure (bareDrinkCupOverride()'s reason): a FatSecret or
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
export interface BareDishPlate {
    key: string;
    /** Folded line forms, a leading article already dropped. */
    lines: readonly string[];
    /** The RECORD name must match (folded). */
    recordRe: RegExp;
    grams: number;
    /** The serving word on the wire when it is not `plate` (`torta`). */
    serving?: string;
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

export interface BareDishPlateInput {
    grams: number;
    /** isBareUnitlessQty1(parsed, rawLine), computed by the caller. */
    bareRequest: boolean;
    rawLine: string;
    foodName: string;
}

/** One plate of a bare Spanish dish line when the cascade billed less than a plate, else null. */
export function bareDishPlateGrams(input: BareDishPlateInput): { grams: number; key: string; serving?: string } | null {
    if (process.env.OFF_BARE_SERVING_GUARD === '0') return null;
    if (!input.bareRequest) return null;
    const line = dishFold(input.rawLine).replace(BARE_DISH_ARTICLE, '');
    const record = dishFold(input.foodName);
    if (BARE_DISH_NOT_THE_DISH.test(record)) return null;
    for (const row of BARE_DISH_PLATES) {
        if (!row.lines.includes(line)) continue;
        if (!row.recordRe.test(record)) return null;
        if (!(input.grams < row.grams)) return null;
        return row.serving ? { grams: row.grams, key: row.key, serving: row.serving } : { grams: row.grams, key: row.key };
    }
    return null;
}
