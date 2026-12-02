/**
 * wording-invariance.ts — OFFLINE WORDING-INVARIANCE HARNESS (W0)
 * ==========================================================================
 * Question: with the candidate pool HELD FIXED, does rewording a line that should
 * not change the food (case, an article, a comma, a plural, brand spelling, an
 * equivalent modifier spelling) change the record `simpleRerank()` picks?
 *
 * Owner of the method and the first reading: mobile repo
 * `sync-docs/reports/2026-12-01_wording-sensitivity-same-food-different-record.md`
 * §1 "Offline arm" and §2 "Offline: winner flips with the pool held fixed". This
 * script is that report's offline harness (gen.py + harness.ts + analyze.py)
 * ported into ONE process so every later row (W1 tiered modifiers, W2 brand fold,
 * W3 stemmed category penalty) can gate on the same instrument:
 *   run it on BASE and on BRANCH with the same --pools, diff the CELL lines.
 *
 * SHIPPED FUNCTIONS, NEVER A COPY. Every pick is the real `simpleRerank()` with the
 * real `detectBrandInQuery()` and `stripPrepModifiers()`, over candidates built by
 * the real `toRerankCandidate()`, all imported from `src/lib/mapping/`. Nothing
 * here re-implements scoring; the only logic in this
 * file is the perturbation generator and the counting.
 *
 * READ-ONLY, OFFLINE. `simpleRerank()` does no I/O. This script opens no database
 * connection and makes no network call; it reads one JSON file and prints. Run it
 * with a dead DATABASE_URL so an accidental DB touch fails loudly instead of
 * reaching the box:
 *
 *   LOG_LEVEL=warn DATABASE_URL=postgresql://x:x@127.0.0.1:1/x \
 *     npx ts-node --project tsconfig.scripts.json --transpile-only -r tsconfig-paths/register \
 *     scripts/eval/wording-invariance.ts --pools <pools.json> [--out <per-job.json>]
 *
 * LOG_LEVEL=warn matters: the logger resolves its threshold at module load and
 * defaults to `debug` outside production, which prints one line per rerank.
 *
 * THE FROZEN INPUT (--pools, required). A JSON object keyed by the lowercased raw
 * line: { raw, name, cands[], loggedWinner, complete }. `cands[]` carries id, name,
 * brandName, score, source, nutrition (per 100 g). It is built from the box's
 * decision corpus (`~/Recipe-App/logs/mapping-analysis-*.json`, `rerankPool` +
 * `topCandidates[]`) plus one read-only name/panel lookup. It is NOT committed:
 * it holds thousands of FatSecret names and panels, and FatSecret's terms let us
 * store only identifiers past 24 h. Every run prints the input's sha256, so a
 * reading always names its input.
 *
 * LIMITS (each one bounds what a number here means; report §1):
 *   - pool members that were outside `topCandidates[]` carry a synthetic retrieval
 *     score of 1.0 (86% of logged scores are >= 1 and clamp the same);
 *   - `aiNutritionEstimate` is only the FDC-member fallback (`fdcRef()`);
 *   - the rerank query is the prep-stripped parsed name, not the AI canonical form;
 *   - the pool is the logged rerank pool, a LOWER BOUND on the live window;
 *   - production's other inputs are ABSENT here: `preferCountLabeled` is always
 *     false, no candidate carries `foodType`, `countLabelMatch`,
 *     `servingLabelMatch` or `volumeServingMatch`, and `isBranded` is the static
 *     detector's (no model upgrade or downgrade, no caller-supplied brand). A
 *     change confined to those paths reads 0 movement here: that is a blind spot,
 *     never evidence the change is neutral.
 * So read a rate here as the scorer's own sensitivity on real pools, never as a
 * prediction of a live flip rate. CALIBRATION says how close the replay is: the
 * share of complete pools whose ORIGINAL line reproduces the logged winner.
 *
 * SCOPES. `all` = every pool the class applies to (invariance and stress classes
 * only use COMPLETE pools, as the report did); `cal` = the calibrated subset (the
 * original line reproduces the logged winner).
 *
 * OUTPUT. A header `INPUT …` line, one tab-separated `CELL` line per class × label
 * × scope (label `*` = the whole class): n, flips, material flips, flips with the
 * original line's brand detection pinned; a `TIES` line; and a human table. CELL
 * lines are the gate surface: diff them between two trees.
 *
 * EXIT. 0 = a reading. 2 = NOT a result (unreadable input, no pools, no complete
 * pools, no calibrated pools, or no jobs) — fail closed, never a silent zero.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import {
    simpleRerank,
    stripPrepModifiers,
    toRerankCandidate,
    type AiNutritionEstimate,
    type RerankCandidate,
} from '../../src/lib/mapping/simple-rerank';
import { detectBrandInQuery, respellJoinedBrands } from '../../src/lib/mapping/brand-detector';

// ---------------------------------------------------------------- input shape

export interface PoolNutrition {
    kcal: number;
    protein: number;
    carbs: number;
    fat: number;
    per100g: boolean;
}

export interface PoolCand {
    id: string;
    name: string;
    brandName?: string | null;
    score: number;
    source: RerankCandidate['source'];
    nutrition?: PoolNutrition | null;
}

export interface Pool {
    raw: string;
    name: string;
    cands: PoolCand[];
    loggedWinner?: string | null;
    complete: boolean;
}

export type Pools = Record<string, Pool>;

export interface Job {
    key: string;
    cls: string;
    label: string;
    raw: string;
    name: string;
    cands: PoolCand[];
    origRaw: string;
}

export interface JobResult {
    key: string;
    cls: string;
    label: string;
    raw: string;
    q: string;
    brand: string | null;
    winner: string | null;
    winnerFixedBrand: string | null;
    reason: string;
    conf: number;
    scores: Record<string, number>;
}

// ------------------------------------------- the report's perturbation classes

/** Modifier families (report §2; gen.py GROUPS, same order — order is load-bearing). */
export const GROUPS: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['sugar', ['zero sugar', 'sugar free', 'sugar-free', 'sugarfree', 'no sugar']],
    ['fatfree', ['fat free', 'fat-free', 'nonfat', 'non-fat', 'skim', '0%']],
    ['reduced', ['reduced fat', 'low fat', 'lowfat', 'low-fat', 'light', 'lite']],
    ['unsweet', ['unsweetened', 'no sugar added']],
];

const GROUP_MAP: ReadonlyMap<string, readonly string[]> = new Map(GROUPS);

/** Longest first, so `no sugar added` is tried before `no sugar`. */
export const MODS: readonly string[] = [
    ...new Set([...GROUPS.flatMap(([, ms]) => [...ms]), 'diet']),
].sort((a, b) => b.length - a.length);

// The generator was written in Python; these helpers reproduce its regex
// semantics, which differ from JavaScript's defaults in three ways that matter:
// Python's \w, \b and \d are Unicode-aware, and str.replace replaces EVERY
// occurrence. `W` is Python's \w for str (letters, numbers, underscore).
const W = '[\\p{L}\\p{N}_]';

function escapeRegex(s: string): string {
    // Only syntax characters: under the `u` flag an identity escape such as `\-`
    // is a SyntaxError.
    return s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
}

/** gen.py rx(): the phrase, case-insensitive, not inside a word or next to `%`. */
export function rx(phrase: string, flags = 'iu'): RegExp {
    return new RegExp(`(?<![\\p{L}\\p{N}_%])${escapeRegex(phrase)}(?![\\p{L}\\p{N}_%])`, flags);
}

/** rx() anchored at the start: Python's `re.match`. */
function rxStart(phrase: string): RegExp {
    return new RegExp(`^(?<![\\p{L}\\p{N}_%])${escapeRegex(phrase)}(?![\\p{L}\\p{N}_%])`, 'iu');
}

/** Python `str.split()` with no argument. */
export function pySplit(s: string): string[] {
    return s.split(/\s+/u).filter((w) => w.length > 0);
}

/** Python `str.replace(old, new)`: every occurrence, no `$` patterns. */
export function pyReplaceAll(s: string, from: string, to: string): string {
    return s.split(from).join(to);
}

/** Python `re.sub(r'\s+', ' ', s).strip()`. */
function squash(s: string): string {
    return s.replace(/\s+/gu, ' ').trim();
}

/** Python `str.title()`: upper after any non-letter, lower after a letter. */
export function pyTitle(s: string): string {
    let out = '';
    let prevCased = false;
    for (const ch of s) {
        const isLetter = /\p{L}/u.test(ch);
        out += isLetter ? (prevCased ? ch.toLowerCase() : ch.toUpperCase()) : ch;
        prevCased = isLetter;
    }
    return out;
}

/** gen.py sub_both(): swap phrase a for b once in the raw line and the name. */
export function subBoth(raw: string, name: string, a: string, b: string): [string, string] | null {
    const r = rx(a);
    if (!r.test(name) && !r.test(raw)) return null;
    const nr = squash(raw.replace(r, () => b));
    const nn = squash(name.replace(r, () => b));
    if (!nn) return null;
    return [nr, nn];
}

/** gen.py find_group(): the first (longest) member of each family the text carries. */
export function findGroup(text: string): Array<[string, string]> {
    const t = text.toLowerCase();
    const hits: Array<[string, string]> = [];
    for (const [g, ms] of GROUPS) {
        for (const m of [...ms].sort((x, y) => y.length - x.length)) {
            if (rx(m).test(t)) {
                hits.push([g, m]);
                break;
            }
        }
    }
    return hits;
}

const NO_COMMA_FIRST = /^(\p{Nd}|a$|an$|one$|some$|sm$|lg$|md$|half$|the$)/u;
const HAS_LEADING_QTY = new RegExp(`^\\s*(\\p{Nd}|(?:a|an|one|some|half)(?!${W}))`, 'iu');

/**
 * gen.py, minus its two hand-written query sets (`user_coffee`, `user_mayo`), which
 * feed the report's named examples, not its table. `brandOf` is the ORIGINAL line's
 * detected brand (the report read it from its calibration run of the same function).
 */
export function generateJobs(pools: Pools, brandOf: (key: string) => string | null): Job[] {
    const jobs: Job[] = [];
    for (const [k, v] of Object.entries(pools)) {
        const { raw, name, cands } = v;
        const add = (cls: string, label: string, r: string, n: string, cs: PoolCand[] = cands): void => {
            if ((cls.startsWith('inv_') || cls.startsWith('stress_')) && !v.complete) return;
            jobs.push({ key: k, cls, label, raw: r, name: n, cands: cs, origRaw: raw });
        };
        const inRaw = (nn: string): string => (raw.includes(name) ? pyReplaceAll(raw, name, nn) : raw);

        add('orig', 'orig', raw, name);

        // ---------- invariance
        add('inv_case', 'upper', raw.toUpperCase(), name.toUpperCase());
        add('inv_case', 'title', pyTitle(raw), pyTitle(name));

        const ws = pySplit(name);
        if (ws.length > 0) {
            const last = ws[ws.length - 1];
            if (/^[A-Za-z]+$/.test(last) && last.length > 3) {
                let label: string | null = null;
                let nl: string;
                const ll = last.toLowerCase();
                if (ll.endsWith('s') && !ll.endsWith('ss')) {
                    nl = last.slice(0, -1);
                    label = 'drop_s';
                } else {
                    nl = last + 's';
                    const attested = new RegExp(`(?<!${W})${escapeRegex(nl.toLowerCase())}(?!${W})`, 'u');
                    if (cands.some((c) => attested.test(c.name.toLowerCase()))) label = 'add_s_attested';
                }
                if (label) {
                    const nn = [...ws.slice(0, -1), nl].join(' ');
                    const word = `(?<!${W})${escapeRegex(last)}(?!${W})`;
                    const lastOccurrence = new RegExp(`${word}(?!.*${word})`, 'gu');
                    add('inv_plural', label, raw.replace(lastOccurrence, () => nl), nn);
                }
            }
        }
        if (ws.length >= 2 && !NO_COMMA_FIRST.test(ws[0].toLowerCase())) {
            const nn = `${ws[0]}, ${ws.slice(1).join(' ')}`;
            add('inv_punct', 'comma_after_first', inRaw(nn), nn);
        }
        if (name.includes('-')) {
            add('inv_punct', 'hyphen_to_space', pyReplaceAll(raw, '-', ' '), pyReplaceAll(name, '-', ' '));
        }
        if (!HAS_LEADING_QTY.test(raw)) {
            add('inv_filler', 'prefix_a', 'a ' + raw, name);
            add('inv_filler', 'prefix_some', 'some ' + raw, name);
        }
        // a leading modifier moved to the end
        const stripped = name.trim();
        for (const m of MODS) {
            const mm = rxStart(m).exec(stripped);
            if (mm && pySplit(name).length > pySplit(m).length) {
                const rest = stripped.slice(mm[0].length).trim();
                add('inv_reorder', 'mod_to_end', inRaw(`${rest} ${mm[0]}`), `${rest} ${mm[0]}`);
                add('inv_reorder', 'mod_to_end_comma', inRaw(`${rest}, ${mm[0]}`), `${rest}, ${mm[0]}`);
                break;
            }
        }
        // brand moved to the end, brand spacing
        const b = brandOf(k);
        if (b) {
            const mm = rxStart(b).exec(stripped);
            if (mm && pySplit(name).length > pySplit(b).length) {
                const rest = stripped.slice(mm[0].length).trim();
                const nn = `${rest} ${mm[0]}`;
                add('inv_reorder', 'brand_to_end', inRaw(nn), nn);
            }
            if (b.includes(' ')) {
                for (const [label, rep] of [
                    ['brand_collapse', pyReplaceAll(b, ' ', '')],
                    ['brand_hyphen', pyReplaceAll(b, ' ', '-')],
                ] as const) {
                    const x = subBoth(raw, name, b, rep);
                    if (x) add('inv_brandspace', label, x[0], x[1]);
                }
            }
        }
        // unnatural rotation (stress: the meaning may change)
        if (ws.length >= 2 && ws.length <= 4) {
            const nn = [...ws.slice(1), ws[0]].join(' ');
            add('stress_rotate', 'rotate_first_to_end', inRaw(nn), nn);
        }

        // ---------- modifier synonyms in the query
        for (const [g, m] of findGroup(`${raw} ${name}`)) {
            for (const alt of GROUP_MAP.get(g) ?? []) {
                if (alt === m) continue;
                const x = subBoth(raw, name, m, alt);
                if (x) add(`syn_${g}`, `${m}->${alt}`, x[0], x[1]);
            }
            const x = subBoth(raw, name, m, '');
            if (x) add(`removed_${g}`, `drop ${m}`, x[0], x[1]);
        }
        for (const [a, bb] of [
            ['diet', 'zero sugar'],
            ['zero sugar', 'diet'],
        ] as const) {
            const x = subBoth(raw, name, a, bb);
            if (x) add('cross_diet_zero', `${a}->${bb}`, x[0], x[1]);
        }
        if (rx('diet').test(name)) {
            const x = subBoth(raw, name, 'diet', '');
            if (x) add('removed_diet', 'drop diet', x[0], x[1]);
        }

        // ---------- candidate names reworded, query fixed
        for (const [g, ms] of GROUPS) {
            for (const m of ms) {
                const r = rx(m);
                if (!cands.some((c) => r.test(c.name))) continue;
                const rAll = rx(m, 'giu');
                for (const alt of ms) {
                    if (alt === m) continue;
                    const nc = cands.map((c) =>
                        r.test(c.name) ? { ...c, name: c.name.replace(rAll, () => alt).replace(/\s+/gu, ' ') } : c,
                    );
                    add(`cand_${g}`, `cand ${m}->${alt}`, raw, name, nc);
                }
            }
        }
    }
    return jobs;
}

// --------------------------------------------------------------- the replay

/** The report's stand-in for the AI estimate: the first FDC member with a panel. */
export function fdcRef(cands: RerankCandidate[]): AiNutritionEstimate | undefined {
    const r = cands.find(
        (c) => c.source === 'fdc' && c.nutrition?.per100g && (c.nutrition.kcal > 0 || c.nutrition.protein > 0),
    );
    if (!r || !r.nutrition) return undefined;
    return {
        caloriesPer100g: r.nutrition.kcal,
        proteinPer100g: r.nutrition.protein,
        carbsPer100g: r.nutrition.carbs,
        fatPer100g: r.nutrition.fat,
        confidence: 0.6,
    };
}

/** One job through the SHIPPED scorer. */
export function runJob(job: Job): JobResult {
    // The mapper's own adapter (`toRerankCandidate()`), so its FDC name repair is the shipped one.
    const cands = job.cands.map((c) => toRerankCandidate({ ...c, nutrition: c.nutrition || undefined }));
    const ref = fdcRef(cands);
    // The mapper's door: mapIngredientWithFallback() respells a joined brand before any stage reads the line.
    const raw = respellJoinedBrands(job.raw);
    const bd = detectBrandInQuery(raw);
    const q = stripPrepModifiers(respellJoinedBrands(job.name));
    const r = simpleRerank(q, cands, ref, raw, bd.isBranded, bd.matchedBrand ?? undefined, false);
    const winner = r.winner ? r.winner.id : null;

    // The same line with the ORIGINAL line's brand detection pinned: separates
    // "the detector missed the brand" from "the scorer's own brand terms are
    // spelling-literal" (report §3 mechanism 5).
    const bo = detectBrandInQuery(respellJoinedBrands(job.origRaw));
    let winnerFixedBrand = winner;
    if (bo.isBranded !== bd.isBranded || bo.matchedBrand !== bd.matchedBrand) {
        const r2 = simpleRerank(q, cands, ref, raw, bo.isBranded, bo.matchedBrand ?? undefined, false);
        winnerFixedBrand = r2.winner ? r2.winner.id : null;
    }

    const scores: Record<string, number> = {};
    for (const p of r.rerankPool || []) scores[p.foodId] = Math.round(p.score * 1000) / 1000;
    return {
        key: job.key,
        cls: job.cls,
        label: job.label,
        raw: job.raw,
        q,
        brand: bd.matchedBrand ?? null,
        winner,
        winnerFixedBrand,
        reason: r.reason,
        conf: Math.round(r.confidence * 1000) / 1000,
        scores,
    };
}

// ----------------------------------------------------------------- counting

export interface Cell {
    cls: string;
    label: string; // '*' = the whole class
    scope: 'all' | 'cal';
    n: number;
    flip: number;
    material: number;
    dupSwap: number;
    nullChange: number;
    flipFixedBrand: number;
    brandChanged: number;
    modLost: number;
    modGained: number;
    modSame: number;
}

export interface Ties {
    winners: number;
    tied: number;
    tiedMaterial: number;
    invFlips: number;
    invFlipsFromTie: number;
}

export interface Summary {
    pools: number;
    complete: number;
    calibrated: number;
    jobs: number;
    cells: Cell[];
    ties: Ties;
}

/** Material = the two records' kcal/100 g differ by > 15 kcal AND > 20% (analyze.py). */
export function isMaterial(ka: number | null, kb: number | null): boolean | null {
    if (ka === null || kb === null) return null;
    return Math.abs(ka - kb) > 15 && Math.abs(ka - kb) / Math.max(ka, kb, 1) > 0.2;
}

const MODW: Record<string, RegExp> = {
    sugar: /zero|sugar.?free|no sugar|sugarless|diet|unsweet|lite|light/,
    fatfree: /fat.?free|non.?fat|skim|0%|zero fat|free/,
    reduced: /reduced|low.?fat|light|lite|less fat|2%|1%/,
    unsweet: /unsweet|no sugar|sugar.?free|zero sugar/,
};

/** Invariance flips are the report's "607": every inv_* class plus the stress rotation. */
export function isInvarianceClass(cls: string): boolean {
    return cls.startsWith('inv_') || cls === 'stress_rotate';
}

/** Classes whose CELL lines are split by label as well as by class. */
const LABELLED = new Set(['inv_punct', 'inv_plural', 'inv_reorder', 'inv_filler', 'inv_brandspace', 'inv_case']);

export function summarize(pools: Pools, results: JobResult[]): Summary {
    const base = new Map<string, JobResult>();
    for (const r of results) if (r.cls === 'orig') base.set(r.key, r);
    const cal = new Set<string>();
    for (const [k, b] of base) {
        const p = pools[k];
        if (p && p.complete && b.winner === (p.loggedWinner ?? null)) cal.add(k);
    }
    const byId = new Map<string, Map<string, PoolCand>>();
    for (const [k, p] of Object.entries(pools)) byId.set(k, new Map(p.cands.map((c) => [c.id, c])));
    const kcal = (k: string, id: string | null): number | null => {
        if (id === null) return null;
        const n = byId.get(k)?.get(id)?.nutrition;
        return n ? n.kcal : null;
    };
    const nameKey = (k: string, id: string): string => {
        const c = byId.get(k)?.get(id);
        return ((c?.name ?? '') + (c?.brandName ?? '')).toLowerCase().replace(/[^a-z0-9]/g, '');
    };
    const hasMod = (k: string, id: string | null, g: string): boolean => {
        if (id === null) return false;
        const c = byId.get(k)?.get(id);
        return MODW[g].test(`${c?.name ?? ''} ${c?.brandName ?? ''}`.toLowerCase());
    };

    const cells = new Map<string, Cell>();
    const cell = (cls: string, label: string, scope: 'all' | 'cal'): Cell => {
        const id = `${cls}\t${label}\t${scope}`;
        let c = cells.get(id);
        if (!c) {
            c = { cls, label, scope, n: 0, flip: 0, material: 0, dupSwap: 0, nullChange: 0, flipFixedBrand: 0, brandChanged: 0, modLost: 0, modGained: 0, modSame: 0 };
            cells.set(id, c);
        }
        return c;
    };

    for (const r of results) {
        if (r.cls === 'orig') continue;
        const b = base.get(r.key);
        if (!b) continue;
        const scopes: Array<'all' | 'cal'> = cal.has(r.key) ? ['all', 'cal'] : ['all'];
        const labels = LABELLED.has(r.cls) ? ['*', r.label] : ['*'];
        const flipped = r.winner !== b.winner;
        const g = /^(syn|removed|cand)_/.test(r.cls) ? r.cls.split('_').slice(1).join('_') : null;
        for (const scope of scopes) {
            for (const label of labels) {
                const c = cell(r.cls, label, scope);
                c.n += 1;
                if (flipped) {
                    c.flip += 1;
                    if (isMaterial(kcal(r.key, b.winner), kcal(r.key, r.winner)) === true
                        || (b.winner === null) !== (r.winner === null)) {
                        // analyze.py: a winner appearing or vanishing is material
                        c.material += 1;
                    }
                    if (b.winner && r.winner && nameKey(r.key, b.winner) === nameKey(r.key, r.winner)) c.dupSwap += 1;
                    if ((b.winner === null) !== (r.winner === null)) c.nullChange += 1;
                }
                if (r.winnerFixedBrand !== b.winner) c.flipFixedBrand += 1;
                if (r.brand !== b.brand) c.brandChanged += 1;
                if (g && g in MODW && flipped) {
                    const bm = hasMod(r.key, b.winner, g);
                    const vm = hasMod(r.key, r.winner, g);
                    if (bm && !vm) c.modLost += 1;
                    else if (vm && !bm) c.modGained += 1;
                    else c.modSame += 1;
                }
            }
        }
    }

    // Exact ties among the ORIGINAL line's winners (scores rounded to 0.001, as logged).
    const tiedKeys = new Set<string>();
    let winners = 0;
    let tiedMaterial = 0;
    for (const [k, b] of base) {
        if (!pools[k]?.complete || b.winner === null) continue;
        winners += 1;
        const ws = b.scores[b.winner];
        if (ws === undefined) continue;
        const partners = Object.entries(b.scores).filter(([id, s]) => id !== b.winner && s === ws).map(([id]) => id);
        if (partners.length === 0) continue;
        tiedKeys.add(k);
        if (partners.some((p) => isMaterial(kcal(k, b.winner), kcal(k, p)) === true)) tiedMaterial += 1;
    }
    let invFlips = 0;
    let invFlipsFromTie = 0;
    for (const r of results) {
        if (!isInvarianceClass(r.cls)) continue;
        const b = base.get(r.key);
        if (!b || r.winner === b.winner) continue;
        invFlips += 1;
        if (tiedKeys.has(r.key)) invFlipsFromTie += 1;
    }

    const sorted = [...cells.values()].sort((a, b) =>
        a.cls === b.cls ? (a.label === b.label ? a.scope.localeCompare(b.scope) : a.label.localeCompare(b.label)) : a.cls.localeCompare(b.cls),
    );
    return {
        pools: Object.keys(pools).length,
        complete: Object.values(pools).filter((p) => p.complete).length,
        calibrated: cal.size,
        jobs: results.length,
        cells: sorted,
        ties: { winners, tied: tiedKeys.size, tiedMaterial, invFlips, invFlipsFromTie },
    };
}

/** Exit 2 when the run is not a result (doc rule 7: fail closed). */
export function voidReason(s: Summary): string | null {
    if (s.pools === 0) return 'no pools in the input';
    if (s.complete === 0) return 'no complete pools';
    if (s.calibrated === 0) return 'no calibrated pools (the original line never reproduced the logged winner)';
    if (s.jobs === 0) return 'no jobs generated';
    return null;
}

export function formatCells(s: Summary): string[] {
    return s.cells.map((c) => ['CELL', c.cls, c.label, c.scope, c.n, c.flip, c.material, c.flipFixedBrand].join('\t'));
}

function pct(a: number, b: number): string {
    return `${((100 * a) / Math.max(b, 1)).toFixed(1)}%`;
}

export function formatTable(s: Summary): string[] {
    const out = [
        `${'class'.padEnd(16)} ${'label'.padEnd(26)} scope ${'n'.padStart(5)} ${'flip'.padStart(5)} ${'flip%'.padStart(6)} ${'mat'.padStart(4)} ${'dup'.padStart(4)} ${'null'.padStart(4)} ${'fixB'.padStart(5)} ${'brCh'.padStart(5)} lost/gain/same`,
    ];
    for (const c of s.cells) {
        out.push(
            `${c.cls.padEnd(16)} ${c.label.padEnd(26)} ${c.scope.padEnd(5)} ${String(c.n).padStart(5)} ${String(c.flip).padStart(5)} ${pct(c.flip, c.n).padStart(6)} ${String(c.material).padStart(4)} ${String(c.dupSwap).padStart(4)} ${String(c.nullChange).padStart(4)} ${String(c.flipFixedBrand).padStart(5)} ${String(c.brandChanged).padStart(5)} ${c.modLost}/${c.modGained}/${c.modSame}`,
        );
    }
    return out;
}

// ---------------------------------------------------------------------- CLI

export function loadPools(path: string): { pools: Pools; sha256: string } {
    const buf = fs.readFileSync(path);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const parsed: unknown = JSON.parse(buf.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`${path}: expected a JSON object keyed by raw line`);
    }
    return { pools: parsed as Pools, sha256 };
}

export function runAll(pools: Pools): { summary: Summary; results: JobResult[] } {
    const brands = new Map<string, string | null>();
    const brandOf = (k: string): string | null => {
        if (!brands.has(k)) brands.set(k, detectBrandInQuery(pools[k].raw).matchedBrand ?? null);
        return brands.get(k) ?? null;
    };
    const jobs = generateJobs(pools, brandOf);
    const results = jobs.map(runJob);
    return { summary: summarize(pools, results), results };
}

function arg(argv: string[], flag: string): string | undefined {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
}

export function main(argv: string[]): number {
    const poolsPath = arg(argv, '--pools');
    if (!poolsPath) {
        console.error('usage: wording-invariance.ts --pools <pools.json> [--out <per-job.json>]');
        return 2;
    }
    let loaded: { pools: Pools; sha256: string };
    try {
        loaded = loadPools(poolsPath);
    } catch (e) {
        console.error(`VOID: cannot read ${poolsPath}: ${(e as Error).message}`);
        return 2;
    }
    const { summary, results } = runAll(loaded.pools);
    console.log(
        `INPUT ${poolsPath} sha256 ${loaded.sha256} pools ${summary.pools} complete ${summary.complete} calibrated ${summary.calibrated} jobs ${summary.jobs}`,
    );
    const outPath = arg(argv, '--out');
    if (outPath) fs.writeFileSync(outPath, JSON.stringify(results));
    const why = voidReason(summary);
    if (why) {
        console.error(`VOID: ${why}`);
        return 2;
    }
    for (const line of formatCells(summary)) console.log(line);
    const t = summary.ties;
    console.log(
        `TIES winners ${t.winners} tied ${t.tied} tiedMaterial ${t.tiedMaterial} invFlips ${t.invFlips} invFlipsFromTie ${t.invFlipsFromTie}`,
    );
    for (const line of formatTable(summary)) console.log(line);
    return 0;
}

if (require.main === module) {
    process.exitCode = main(process.argv.slice(2));
}
