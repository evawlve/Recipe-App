// A COUNTED PIECE ON THE FLOOR BORROWS ITS PIECE WEIGHT FROM SAME-NAME LABELS (s483 NAME-PIECE-SIB).
// `count_unresolved_floor` bills ONE flat 100 g whatever the count: the record has no label, no package, no
// seed, no brand or name sibling serving the rungs above would take. Other OFF records of the SAME NAME often
// state what one piece weighs on their own label (`1 bun (43 g)`, `2 fillets (226 g)`, `6 rolls (85 g)`).
// This rung bills qty x the median of those per-piece weights, and nothing else.
// Placement: buildOffResult() calls it LAST, after rung (E), bareDrinkCupOverride(), floorDrinkCupGrams() and
// floorPieceGrams() (FLOOR-PIECE-ES's table answers first), on the floor tier only, so it displaces nothing but
// the bare 100 g literal. OFF-only by structure, and its siblings are OffFood rows only: a FatSecret label is
// never read (ids-only rule; a FatSecret weight billed on another record is a derived use).
// Why it is not rung (E) (borrowNameSiblingLabelServing() in hydration-lane.ts): (E) borrows the median
// SERVING of a name group, only for a bare brandless line, because `15 pretzels` billed one 30 g serving is
// worse than the floor. This rung borrows a PIECE (a label serving divided by the count the label states for
// the piece the line names), so a count multiplies a known piece, never the unknown 100 g (count x floor stays
// refuted: sync-docs/reports/2026-08-17_a0-the-floor-ignores-quantity-and-nobody-asks-it-to.md).
// Admission, each part measured on the 735-pair floor census and the refute-es4 adversary table (seat-piecesib):
// - the LINE: an integer count 1..FLOOR_PIECE_SIBLING_MAX_COUNT (at most FLOOR_PIECE_SIBLING_MAX_GRAMS billed),
//   no percent read as a count, no digit the parser did not read as the count, no mini / bite / snack word and
//   no measure word (`carrot cake slice`, `4 chicken breast pieces`); a bare plural (`rice cakes`) asks for a
//   serving, not a piece;
// - the RECORD is what the line names: every food word of the line is a word of the record name (`dos tostadas
//   de frijoles` on a bare shell, `queso quesadilla` on a dish, `enchilada sauce` on an enchilada keep the
//   floor), and the record is not a sauce, a mix, a dough, a soup, a candy or a cheese the line did not ask for;
// - tamal / tamale is OUT: golden n-s429-03 prices two at [91, 189] g (Diego, 2026-12-01) and the three tamale
//   labels read 142-156 g each;
// - the PIECE: the label's own head noun (`1 bun (43 g)` -> bun) is a word of the record name AND of the line,
//   and is not a measure or container word (`1 slice`, `2 pieces`, `1 package` never count a named piece);
//   a mini / bite / snack / party label is not the piece;
// - the FORM: a sibling's kcal/100 g sits within [0.7, 1/0.7] of the record's own, so a candy, a cheese or a
//   dried fruit never lends its piece to a dish or a fresh fruit of the same name;
// - the GROUP: at least FLOOR_PIECE_SIBLING_MIN_N such labels, tight (p75/p25 <= 1.5, the name-group bar of
//   isTightNameGroup()): a wider group is two products under one name (cocktail vs dinner meatballs); a group of
//   three must agree end to end (max/min <= 1.5), because its quartiles are midpoints that hide one outlier;
// - a bare singular line with no article (`macaron`) asks for a serving: a piece under 20 g does not answer it.
// Cost: one indexed read (`name = ANY(<= 25 spellings>)` on OffFood_name_idx: server p95 2.5 ms over 120
// census names; 480 reads from a dev Mac, round trip included, p95 12.8 ms; 2026-12-08), issued only when the
// line gate above already passed. The spellings find 627 of the 635 piece labels a case- and plural-folded
// name match finds (98.7%); a lower(name) scan finds them all but costs ~460 ms (a sequential scan). No cache: the same line bills the same grams while the corpus is unchanged; a tight group's
// median moves only when OFF adds labels.

/** The largest count billed as pieces (`23 almonds` is a count; `100 grand` is not); above it the line keeps the floor. */
export const FLOOR_PIECE_SIBLING_MAX_COUNT = 30;
/** The most one line may bill through a borrowed piece; above it the line keeps the floor. */
export const FLOOR_PIECE_SIBLING_MAX_GRAMS = 600;
/** The fewest same-name piece labels that may set a weight. */
export const FLOOR_PIECE_SIBLING_MIN_N = 3;
/** p75 / p25 of the per-piece weights; the same bar as isTightNameGroup() in hydration-lane.ts. */
export const FLOOR_PIECE_SIBLING_TIGHT_RATIO = 1.5;
/** A sibling's kcal/100 g must sit in [self x LO, self / LO]. */
export const FLOOR_PIECE_SIBLING_KCAL_LO = 0.7;
/** A bare singular line with no article is a serving request; a piece under this does not answer it. */
const BARE_PIECE_MIN_GRAMS = 20;
/** The most label rows one read returns (ordered, so the answer cannot depend on the plan). */
const SIBLING_ROW_LIMIT = 500;

// Words a label may count that are not a named piece of the food.
const MEASURE_WORDS = new Set([
    'serving', 'portion', 'piece', 'pc', 'pcs', 'container', 'package', 'pack', 'bag', 'bottle', 'can', 'cup',
    'tbsp', 'tsp', 'tablespoon', 'teaspoon', 'oz', 'ounce', 'gram', 'ml', 'slice', 'tasse', 'glass', 'box', 'jar',
    'pouch', 'carton', 'scoop', 'stick', 'envelope', 'packet', 'sachet', 'unit', 'each', 'tub', 'tray', 'bowl',
    'plate', 'order', 'whole', 'half', 'fl', 'serve', 'onz', 'oza', 'lb', 'pound', 'liter', 'litre', 'kg', 'mg',
    'tb', 'tbs', 'tbl', 'capsule', 'tablet', 'drop', 'spray', 'shot', 'unidad', 'porcion', 'pieza', 'rebanada',
    'large', 'medium', 'small', 'regular', 'extra', 'jumbo', 'king', 'size',
]);
// A line that names one of these counts a measure (`carrot cake slice`, `2 pieces of chicken`), not the piece.
const LINE_MEASURE_WORDS = new Set([...MEASURE_WORDS].filter((w) => !['large', 'medium', 'small', 'regular', 'extra', 'jumbo', 'king', 'size', 'whole', 'half', 'can', 'order'].includes(w)));

// A mini, bite or snack label is not one piece of the food the line names; a line that asks for one keeps the floor.
const MINI_RE = /\b(minis?|bites?|bitesize|snacks?|fun|party|cocktail|petite|baby|appetizers?|sampler|kids?|junior|jr|sliders?)\b/;
const ARTICLE_LEAD_RE = /^\s*(a|an|one|un|una|uno)\s/;
// Line words that name no food: counts, articles, joiners. Every OTHER line word must be a word of the record.
const LINE_FILLER_WORDS = new Set([
    'a', 'an', 'the', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
    'dozen', 'un', 'una', 'uno', 'unos', 'unas', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve',
    'diez', 'once', 'doce', 'el', 'la', 'los', 'las', 'of', 'de', 'del', 'with', 'con', 'and', 'y', 'x',
]);
// A record whose name holds one of these (and the line does not) is a part, a form or another product.
const RECORD_NOT_THE_PIECE = new Set([
    'sauce', 'salsa', 'seasoning', 'mix', 'kit', 'dip', 'filling', 'dough', 'flour', 'masa', 'soup', 'sopa',
    'broth', 'caldo', 'stew', 'casserole', 'bake', 'platter', 'tray', 'bowl', 'candy', 'disc', 'disco',
    'shredded', 'spread', 'jam', 'jelly', 'syrup', 'powder', 'cereal', 'flavored', 'flavor', 'cheese', 'queso',
]);
// Pieces an owner ruling already prices elsewhere: the tamale band of golden n-s429-03 ([91, 189] g for two,
// Diego 2026-12-01); three hand-made tamale labels (142-156 g each) must not override it.
const OWNER_RULED_PIECES = new Set(['tamal', 'tamale', 'tamalito']);

function fold(text: string): string {
    return (text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** One stem for a label word, a record word and a line word alike (`buns` -> bun, `patties` -> patty). */
export function pieceStem(word: string): string {
    const w = fold(word);
    if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
    if (w.length > 4 && /(ch|sh|x|z|ss)es$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('oes')) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
    return w;
}

function stems(text: string): string[] {
    return (fold(text).match(/[a-z]+/g) || []).map(pieceStem);
}

/** The count and the named piece a label serving states (`2 fillets (226 g)` -> 2, fillet), else null. */
export function pieceLabel(servingSize: string | null | undefined): { count: number; head: string; phrase: string } | null {
    const m = fold(servingSize || '').match(/^\s*(\d{1,2})\s+([a-z][a-z '&-]*?)\s*(?:\(|$|\d)/);
    if (!m) return null;
    const count = Number(m[1]);
    const words = m[2].match(/[a-z]+/g) || [];
    if (count < 1 || count > 24 || words.length === 0) return null;
    const last = words[words.length - 1];
    const head = pieceStem(last);
    if (head.length < 3 || MEASURE_WORDS.has(last) || MEASURE_WORDS.has(head)) return null;
    return { count, head, phrase: m[2].trim() };
}

/** The spellings of a record name the indexed read asks for: case forms x the last word's plural forms. */
export function namePieceVariants(foodName: string): string[] {
    const nm = (foodName || '').trim().replace(/\s+/g, ' ');
    if (nm.length < 2) return [];
    const words = nm.split(' ');
    const last = words[words.length - 1];
    const lasts = new Set([last, `${last}s`, `${last}es`]);
    if (/s$/i.test(last)) lasts.add(last.slice(0, -1));
    if (/es$/i.test(last)) lasts.add(last.slice(0, -2));
    const out = new Set<string>();
    for (const l of lasts) {
        if (!l) continue;
        const b = [...words.slice(0, -1), l].join(' ');
        const title = b.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
        for (const v of [b, b.toLowerCase(), b.toUpperCase(), b.charAt(0).toUpperCase() + b.slice(1).toLowerCase(), title]) out.add(v);
    }
    return [...out].sort();
}

export interface FloorPieceSiblingInput {
    servingTier: string | undefined;
    qty: number;
    rawLine: string;
    queryName: string;
    foodName: string;
    kcalPer100g: number | null;
}

export interface PieceSiblingRow {
    servingSize: string | null;
    servingGrams: number | null;
    kcal: number | null;
}

/** The piece words the line may borrow for (record words the line also names), or null when the line is not a piece count. */
export function floorPieceSiblingHeads(input: FloorPieceSiblingInput): Set<string> | null {
    if (process.env.OFF_BARE_SERVING_GUARD === '0') return null;
    const { servingTier, qty } = input;
    if (servingTier !== 'count_unresolved_floor') return null;
    if (!Number.isInteger(qty) || qty < 1 || qty > FLOOR_PIECE_SIBLING_MAX_COUNT) return null;
    const line = fold(input.rawLine);
    // A count the parser did not read (`taco shells 3` parses qty 1) keeps the floor.
    if (qty === 1 && /\d/.test(line) && !/^\s*1(?![\d.,/])/.test(line)) return null;
    // A percent is not a count (`3 % ...` parses qty 3).
    if (qty !== 1 && /\d\s*(?:%|percent\b|pct\b|por\s*ciento\b)/.test(line)) return null;
    if (MINI_RE.test(line)) return null;
    if ((line.match(/[a-z]+/g) || []).some((w) => LINE_MEASURE_WORDS.has(w) || LINE_MEASURE_WORDS.has(pieceStem(w)))) return null;
    const kcal = input.kcalPer100g == null ? NaN : Number(input.kcalPer100g);
    if (!Number.isFinite(kcal) || kcal <= 0) return null;
    const recordAll = new Set(stems(input.foodName));
    // The RECORD is a part, a form or another product that carries the word: not one piece of it.
    if ([...recordAll].some((w) => RECORD_NOT_THE_PIECE.has(w) && !stems(line).includes(w))) return null;
    // The LINE names nothing the record does not hold: `dos tostadas de frijoles` on a bare `Tostadas` shell,
    // `queso quesadilla` on `Quesadilla`, `enchilada sauce` on `Chicken Enchiladas` keep the floor.
    if ((line.match(/[a-z]+/g) || []).some((w) => !LINE_FILLER_WORDS.has(w) && !recordAll.has(pieceStem(w)))) return null;
    const record = new Set([...recordAll].filter((w) => w.length >= 3 && !MEASURE_WORDS.has(w) && !OWNER_RULED_PIECES.has(w)));
    const bare = qty === 1 && !/\d/.test(line);
    const heads = new Set<string>();
    for (const raw of fold(`${input.queryName} ${input.rawLine}`).match(/[a-z]+/g) || []) {
        const st = pieceStem(raw);
        if (!record.has(st)) continue;
        // A plural with no count (`rice cakes`) asks for a serving, not one piece.
        if (bare && st !== raw) return null;
        heads.add(st);
    }
    return heads.size > 0 ? heads : null;
}

function quantile(sorted: number[], p: number): number {
    const k = (sorted.length - 1) * p;
    const f = Math.floor(k);
    const c = Math.min(f + 1, sorted.length - 1);
    return sorted[f] + (sorted[c] - sorted[f]) * (k - f);
}

export interface FloorPieceSibling { grams: number; head: string; perPiece: number; samples: number; p25: number; p75: number }

/** qty x the same-name siblings' median piece weight, or null. Pure: `rows` are the siblings' labels. */
export function pieceSiblingGrams(input: FloorPieceSiblingInput, rows: readonly PieceSiblingRow[]): FloorPieceSibling | null {
    const heads = floorPieceSiblingHeads(input);
    if (!heads) return null;
    const self = Number(input.kcalPer100g);
    const byHead = new Map<string, number[]>();
    for (const r of rows) {
        const label = pieceLabel(r.servingSize);
        if (!label || !heads.has(label.head) || MINI_RE.test(label.phrase)) continue;
        const sg = Number(r.servingGrams);
        const kc = r.kcal == null ? NaN : Number(r.kcal);
        if (!Number.isFinite(sg) || sg <= 0 || !Number.isFinite(kc)) continue;
        if (kc < self * FLOOR_PIECE_SIBLING_KCAL_LO || kc > self / FLOOR_PIECE_SIBLING_KCAL_LO) continue;
        const per = sg / label.count;
        if (per < 0.2 || per > 600) continue;
        const list = byHead.get(label.head) ?? [];
        list.push(per);
        byHead.set(label.head, list);
    }
    // The head with the most labels; a tie goes to the alphabetically first head, so the answer is deterministic.
    let best: [string, number[]] | null = null;
    for (const entry of [...byHead.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        if (!best || entry[1].length > best[1].length) best = entry;
    }
    if (!best || best[1].length < FLOOR_PIECE_SIBLING_MIN_N) return null;
    const sorted = [...best[1]].sort((a, b) => a - b);
    const p25 = quantile(sorted, 0.25);
    const p75 = quantile(sorted, 0.75);
    if (!(p25 > 0) || p75 / p25 > FLOOR_PIECE_SIBLING_TIGHT_RATIO) return null;
    // Three labels: interpolated quartiles halve the extremes, so [3, 5, 5] g reads 1.25. All three must agree
    // (`10 gummy bears` over 3 g and 5 g bears, `3 chicken breast tenderloins` over two 4-oz servings: refute-piecesib).
    if (sorted.length < 4 && sorted[sorted.length - 1] / sorted[0] > FLOOR_PIECE_SIBLING_TIGHT_RATIO) return null;
    const perPiece = Math.round(quantile(sorted, 0.5) * 10) / 10;
    if (input.qty * perPiece > FLOOR_PIECE_SIBLING_MAX_GRAMS) return null;
    const line = fold(input.rawLine);
    if (input.qty === 1 && !/\d/.test(line) && !ARTICLE_LEAD_RE.test(line) && perPiece < BARE_PIECE_MIN_GRAMS) return null;
    return {
        grams: Math.round(input.qty * perPiece * 10) / 10,
        head: best[0],
        perPiece,
        samples: sorted.length,
        p25: Math.round(p25 * 10) / 10,
        p75: Math.round(p75 * 10) / 10,
    };
}

/** The same-name OFF labels (indexed read), then pieceSiblingGrams(). No query unless the line gate passes. */
export async function floorPieceSiblingGrams(
    input: FloorPieceSiblingInput & { selfBarcode: string },
): Promise<FloorPieceSibling | null> {
    if (!floorPieceSiblingHeads(input)) return null;
    const variants = namePieceVariants(input.foodName);
    if (variants.length === 0) return null;
    try {
        const { prisma } = await import('../db');
        const rows = await prisma.$queryRaw<PieceSiblingRow[]>`
            SELECT "servingSize", "servingGrams",
                   (CASE WHEN jsonb_typeof("nutrientsPer100g"->'calories') = 'number'
                         THEN ("nutrientsPer100g"->>'calories')::float8 END) AS kcal
            FROM "OffFood"
            WHERE name = ANY(${variants})
              AND barcode <> ${input.selfBarcode}
              AND "servingGrams" > 0
              AND "duplicateOfBarcode" IS NULL
              AND "corruptReason" IS NULL
            ORDER BY barcode
            LIMIT ${SIBLING_ROW_LIMIT}`;
        return pieceSiblingGrams(input, rows);
    } catch {
        return null;
    }
}
