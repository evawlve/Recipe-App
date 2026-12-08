// A COUNTED MEXICAN PIECE ON THE FLOOR IS THAT MANY PIECES (s483 FLOOR-PIECE-ES).
// `count_unresolved_floor` bills ONE flat 100 g whatever the count: the record has no label, no package,
// no piece seed, no sibling and no lexicon answer. For a counted Mexican piece the unit the words name is
// known: `dos chiles rellenos` is two chiles (about 300 g, not 100 g) and `dos tostadas` is two shells
// (about 28 g, not 100 g of a 464 kcal/100 g shell).
// Placement: buildOffResult() calls this AFTER rung (E), bareDrinkCupOverride() and floorDrinkCupGrams(), on
// the floor tier only, so it displaces nothing but the bare 100 g literal. OFF-only by structure. It is NOT
// a row of the shared count-seed table (getDefaultCountServing() in default-count-grams.ts): that table has
// six callers, and a FatSecret or labelled record never reaches this rung.
// Why not `count x floor` (refuted, sync-docs/reports/2026-08-17_a0-the-floor-ignores-quantity-and-nobody-asks-it-to.md):
// the count multiplies a KNOWN piece weight here, never the unknown 100 g.
// Guards, each measured on the 365-day floor census (seat-floor fixture, 735 pairs) and on the serving-less
// OFF records whose name holds a row word (refute-es4, 2026-12-08):
// - the line AND the record both name the SAME piece (FLOOR_PIECE_SEEDS[].re), so a wrong-food record
//   (`dos enchiladas de pollo` -> a chicken consomme) keeps the floor;
// - the RECORD is not a part, a sauce, a dough disc, a kit, a pack, a candy, a cheese or another dish that
//   carries the word (FLOOR_PIECE_NOT_THE_PIECE: `Disco para empanadas`, `Chile relleno chicken sausage`,
//   `Queso Quesadilla`), and the LINE does not ask for one (FLOOR_PIECE_LINE_NOT_THE_PIECE: `enchilada sauce`,
//   `mini empanadas`);
// - the record's panel sits inside the row's kcal/100 g window: a tostada SHELL is 350-600, so a topped
//   tostada record keeps the floor; an enchilada stops at 250 (the chili-coated snacks sold as `enchiladas`
//   read 273-367) and a quesadilla at 300 (the quesadilla cheeses read 321-393);
// - a shell or base row (tostada, taco shell, sope) fires only on a BARE line: `dos tostadas de frijoles` or
//   `2 chicken tostadas` on a shell record is a dressed tostada the record does not hold;
// - a plural piece word with no count (`tostadas`, `enchiladas de pollo`) asks for A SERVING, not one piece,
//   and keeps the floor; a count above the row's maxCount, a percent read as a count (`3 % ...`) and a
//   digit the parser did not read as the count (`taco shells 3`) keep it too.
// The grams are the median per-piece weight of the OFF records whose own label counts that piece
// (`servingSize` `2 tostadas (28 g)` -> 14 g), measured 2026-12-07 by read-only SQL; n is that record count.
// OUT on purpose: `taco` (labels mix shells and filled tacos: 17-99 g), `churro` (mini and street sizes),
// a bare `galleta(s)` (a cookie, a cracker or a Maria biscuit: only the two NAMED kinds below are rows, s483
// GALLETA-PIECE), `concha` (also a pasta shape), `burrito`,
// `tamal` (a golden band already prices a tamale at 70 g, and `Hot tamales` is a candy), `gordita` (its
// labels are a sweet griddle cake and two tortillas).
export interface FloorPieceSeed {
    key: string;
    /** Folded (lowercase, no accents) word-bounded forms, matched on the line AND on the record name. */
    re: RegExp;
    grams: number;
    minKcal: number;
    maxKcal: number;
    /** The largest count billed as pieces; above it the line keeps the floor. */
    maxCount: number;
    /** A shell or a base: fires only when the line names nothing but it (FLOOR_PIECE_SHELL_WORDS). */
    shell: boolean;
    /** A line naming one of these is not a count of the piece: the row keeps the floor. */
    lineNot?: RegExp;
}

// s483 GALLETA-PIECE: a package, a dish made of the cookie, or chips named on the line is not that many biscuits
// (`1 paquete de galleta maria`, `pay de galleta maria`, `helado de galleta maria` drew the serving-less Galletas Maria
// record off_0052738002443 on the 100 g floor, deploy 80 warm, 2026-12-08: one biscuit would bill 5.4 g for a package or a pie).
const GALLETA_LINE_NOT = /\b(paquet(?:e|es|ito|itos)|cajas?|cajitas?|rollos?|tubos?|sobres?|bolsas?|bolsitas?|packs?|packages?|packets?|sleeves?|box(?:es)?|pays?|pies?|pastel(?:es)?|pastelitos?|tartas?|carlotas?|postres?|cheesecakes?|flan(?:es)?|helados?|nieves?|paletas?|licuados?|malteadas?|atoles?|frappes?|smoothies?|shakes?|costras?|crusts?|bases?|sopas?|caldos?|chips?)\b/;

export const FLOOR_PIECE_SEEDS: readonly FloorPieceSeed[] = Object.freeze([
    // a fried corn shell, n=71 (p25 11, p75 16.5)
    { key: 'tostada', re: /\btostadas?\b/, grams: 14, minKcal: 350, maxKcal: 600, maxCount: 12, shell: true },
    // n=33 (p25 11, p75 13)
    { key: 'taco shell', re: /\btaco shells?\b/, grams: 11.5, minKcal: 350, maxKcal: 600, maxCount: 12, shell: true },
    // n=2 piece labels (113 g, 185 g with sauce); the other chile relleno labels are bowls and trays
    { key: 'chile relleno', re: /\bchil(?:e|i|es|is) rellenos?\b/, grams: 149, minKcal: 80, maxKcal: 400, maxCount: 6, shell: false },
    // n=56 (p25 117, p75 181)
    { key: 'enchilada', re: /\benchiladas?\b/, grams: 131.5, minKcal: 80, maxKcal: 250, maxCount: 6, shell: false },
    // n=61 (p25 66, p75 121)
    { key: 'quesadilla', re: /\bquesadillas?\b/, grams: 113, minKcal: 120, maxKcal: 300, maxCount: 6, shell: false },
    // n=82 without the mini, bite and pack labels this helper refuses (p25 34.5, p75 94.8)
    { key: 'empanada', re: /\bempanadas?\b/, grams: 71, minKcal: 80, maxKcal: 450, maxCount: 6, shell: false },
    // n=14 (p25 71, p75 78)
    { key: 'flauta', re: /\bflautas?\b/, grams: 74.5, minKcal: 80, maxKcal: 400, maxCount: 6, shell: false },
    // n=6, every one an uncooked masa base (p25 57, p75 59): the serving-less `Sopes` records are bases too, so a
    // dressed `sope de chorizo` keeps the floor like a dressed tostada
    { key: 'sope', re: /\bsopes?\b/, grams: 58, minKcal: 80, maxKcal: 400, maxCount: 6, shell: true },
    // s483 GALLETA-PIECE: a Maria biscuit, named on the line and on the record (`una galleta maria`, `Maria Cookies`).
    // n=19 OFF Maria / Marie piece labels without the mini ones (p25 4.8, p75 6.0; median 5.4; read-only SQL 2026-12-08, refute-es8)
    { key: 'galleta maria', re: /\b(?:galletas? marias?|marias? (?:cookies?|biscuits?)|biscuits? marias?)\b/, grams: 5.4, minKcal: 380, maxKcal: 520, maxCount: 12, shell: false, lineNot: GALLETA_LINE_NOT },
    // s483 GALLETA-PIECE: a saltine (`dos galletas saladas`, `2 saltines`); the trailing `crackers` makes `saltine crackers` a plural.
    // n=115 OFF saltine / galletas saladas piece labels (p25 3.0, p75 3.2; median 3.0; read-only SQL 2026-12-08, refute-es8)
    { key: 'galleta salada', re: /\b(?:galletas? saladas?|saltines?(?: crackers?)?)\b/, grams: 3, minKcal: 350, maxKcal: 520, maxCount: 12, shell: false, lineNot: GALLETA_LINE_NOT },
]);

/** The largest maxCount of any row. */
export const FLOOR_PIECE_MAX_COUNT = 12;

// A record that is a part, a filling, a sauce, a dough disc, a pack, a candy, a cheese or another food carrying
// the word is not one piece of it.
const FLOOR_PIECE_NOT_THE_PIECE = /\b(sauce|salsa|seasoning|sazonador|mix|kit|masa|harina|flour|dough|discs?|discos?|tapas|para|soup|sopa|caldo|consome|consomme|dip|chips?|totopos|strips|sticks|casserole|bowls?|platter|tray|bake|family|pack|minis?|bites?|filling|tortillas?|sausage|burritos?|candy|candies|peeps|pie|tart|tarte|shredded|melting|queso quesadilla|quesadilla cheeses?)\b/;

// A line that asks for a part, a sauce, a dough, a mini or the cheese, not for the piece.
const FLOOR_PIECE_LINE_NOT_THE_PIECE = /\b(sauce|seasoning|sazonador|mix|kit|masa|harina|dough|discs?|discos?|tapas|minis?|bites?|queso quesadilla|quesadilla cheeses?)\b|\b(salsa|relleno|hojas?) para\b/;

// Words a bare shell line may carry besides the count and the shell word: `dos tostadas de maiz`, `3 taco shells`.
const FLOOR_PIECE_SHELL_WORDS = new Set([
    'a', 'an', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
    'un', 'una', 'uno', 'unas', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce',
    'de', 'corn', 'maiz', 'yellow', 'white', 'blue', 'azul', 'amarillas', 'horneada', 'horneadas', 'baked', 'raspada',
    'raspadas', 'jumbo', 'crunchy', 'hard', 'caseras', 'casera', 'nopal', 'arroz', 'avena', 'organic',
    'tostada', 'tostadas', 'taco', 'shell', 'shells', 'sope', 'sopes',
]);

function pieceFold(text: string): string {
    return (text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export interface FloorPieceInput {
    servingTier: string | undefined;
    qty: number;
    rawLine: string;
    queryName: string;
    foodName: string;
    kcalPer100g: number | null;
}

/** qty x the piece's measured weight for a counted Mexican piece the floor billed a flat 100 g, else null. */
export function floorPieceGrams(input: FloorPieceInput): { grams: number; key: string } | null {
    if (process.env.OFF_BARE_SERVING_GUARD === '0') return null;
    const { servingTier, qty } = input;
    if (servingTier !== 'count_unresolved_floor') return null;
    if (!Number.isFinite(qty) || qty < 1 || qty > FLOOR_PIECE_MAX_COUNT) return null;
    const line = pieceFold(input.rawLine);
    // A count the parser did not read (`taco shells 3` parses qty 1) keeps the floor: one piece would be as wrong.
    if (qty === 1 && /\d/.test(line) && !/^\s*1(?![\d.,/])/.test(line)) return null;
    // A percent is not a count (`3 % ...` parses qty 3; refute-floor BLOCKER-1).
    if (qty !== 1 && /\d\s*(?:%|percent\b|pct\b|por\s*ciento\b)/.test(line)) return null;
    if (FLOOR_PIECE_LINE_NOT_THE_PIECE.test(line)) return null;
    const kcal = input.kcalPer100g == null ? NaN : Number(input.kcalPer100g);
    if (!Number.isFinite(kcal)) return null;
    const record = pieceFold(input.foodName);
    if (FLOOR_PIECE_NOT_THE_PIECE.test(record)) return null;
    const words = `${pieceFold(input.queryName)} ${line}`;
    for (const seed of FLOOR_PIECE_SEEDS) {
        const said = words.match(seed.re);
        if (!said || !seed.re.test(record)) continue;
        if (seed.lineNot && seed.lineNot.test(line)) return null;
        // A plural piece word with no count (`tostadas`, `enchiladas de pollo`) asks for a serving, not one piece. A galleta
        // phrase is plural by its FIRST word: `galletas maria` is a plural, `una galleta marías` (the brand's own spelling) is one.
        const galleta = /^galletas?\b/.test(said[0]);
        if (qty === 1 && (galleta ? /^galletas\b/.test(said[0]) : /s$/.test(said[0]))) return null;
        if (qty > seed.maxCount) return null;
        // A shell is a tostada or a taco shell; `Enchilada shells` or `tamal shells` are not one piece.
        if (!seed.shell && /\bshells?\b/.test(record)) return null;
        // A shell or base row bills it only for a bare line: a dressed tostada is not the shell record.
        if (seed.shell && line.split(/[^a-z0-9]+/).some((w) => w !== '' && !/^\d+$/.test(w) && !FLOOR_PIECE_SHELL_WORDS.has(w))) return null;
        if (kcal < seed.minKcal || kcal > seed.maxKcal) return null;
        return { grams: Math.round(qty * seed.grams * 10) / 10, key: seed.key };
    }
    return null;
}
