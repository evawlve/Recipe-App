/**
 * FATSECRET CONTENT GUARD (s483 PUBLIC-REPO-FS R2).
 *
 * evawlve/Recipe-App is PUBLIC. Diego's ruling (2026-12-03): a FatSecret record is kept as its ID only.
 * A tracked file may carry an `fs_<digits>` id (and the grams we billed). It may not carry a FatSecret
 * name, brand, serving label, nutrient panel or kcal value tied to that id.
 *
 * A HIT is one line of a tracked text file. A line is hit when
 *   OBJECT  it holds the id of a JSON / TS / JS object literal that is marked as FatSecret (an fs_ id value,
 *           a numeric FatSecret id key, or source "fatsecret") AND holds a name, brand, serving label or
 *           panel value (directly or up to two levels down);
 *   NEAR    it carries a real-looking fs_ id AND, on the same line, a quoted or table-cell name next to the
 *           id, or a nutrient number (`250 kcal`, `kcal100: 250`, `protein 12`);
 *   RAW     it is a data-file line with a FatSecret API response key (`"food_name":`, `"serving_description":`);
 *   PATH    it is line 1 of a tracked file under data/fatsecret/ that is not on PATH_ALLOW.
 * The guard prints path, line and rule only, never the matched text.
 *
 * INVENTED ids: an fs_ id of EXACTLY 10 digits (fs_1000000001 .. fs_9999999999), or the 1-digit placeholder fs_1,
 * is invented by convention and never counts. Real ids have 3-9 digits (max 142,959,608 in MappingEventLog; 0 DB ids
 * at 10+ digits, read-only 2026-12-07; the observed max grew ~2.3 M/month). An object holding a REAL-looking id is
 * never exempted by an invented one beside it (`id: 1` sits on real-content mock rows), and a 12-13 digit barcode is
 * not an invented id. Tests write invented records as fs_1000000001 and up.
 *
 * BASELINE: scripts/fatsecret-content-baseline.json maps path -> hit count for the files still to clean (no totals
 * line: two burn-down PRs must not conflict on a shared line).
 * The tree must match it EXACTLY: a new file or a higher count is red (new content), a lower count is red
 * until the baseline is lowered in the same PR (so the baseline stays exact and only ever shrinks).
 * `--write-baseline` rewrites it and REFUSES to raise a count or add a path.
 *
 * Known blind spots (by design, see the s483 seat digest): a name split from its id across lines of prose;
 * an object built at runtime; a FatSecret number with no id on the line.
 */
import { execFileSync } from 'child_process';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

export type Rule = 'OBJECT' | 'NEAR' | 'RAW' | 'PATH';
export interface Hit { path: string; line: number; rule: Rule }
export type Counts = Record<string, number>;

export const BASELINE_PATH = 'scripts/fatsecret-content-baseline.json';

export const PATH_ALLOW = new Set([
    'data/fatsecret/CATEGORY_GAPS.md', 'data/fatsecret/COMMANDS.txt', 'data/fatsecret/FOOD_SUGGESTIONS.md',
    'data/fatsecret/PRIORITY_FOODS.md', 'data/fatsecret/cache-queue.jsonl', 'data/fatsecret/cache-report.txt',
    'data/fatsecret/hydrate_missing.txt', 'data/fatsecret/ingredient_map_coverage.txt',
    'data/fatsecret/missing_nutrients.txt', 'data/fatsecret/normalization-rules.json',
    'data/fatsecret/serving_gaps.txt', 'data/fatsecret/serving_gaps.volume.jsonl',
    'data/fatsecret/serving_gaps.weight.jsonl',
]);

const SKIP = /^(node_modules\/|package-lock\.json$)/;
const STRUCT_EXT = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json']);
const DATA_EXT = new Set(['.json', '.jsonl', '.csv', '.tsv', '.txt']);

// ---------- markers ----------
const REAL_ID = /(?<![A-Za-z0-9_])fs_\d{2,9}(?!\d)/;
const REAL_ID_FULL = /^fs_\d{2,9}$/;
const INVENTED_ID_FULL = /^fs_(?:\d|\d{10})$/;
const NUM_ID_KEYS = new Set(['fatsecretId', 'fatsecret_id', 'fatsecretFoodId', 'fsId', 'fs_food_id', 'food_id']);
const SOURCE_KEYS = new Set(['source', 'src', 'provider', 'lane']);
const NUM_ID_LINE = /\b(?:fatsecretId|fatsecret_id|fatsecretFoodId|fsId|fs_food_id|food_id)\b["']?\s*[:=]\s*["']?\d{2,9}(?!\d)/;
const SOURCE_LINE = /\b(?:source|src|provider|lane)\b["']?\s*[:=]\s*["'`]fatsecret["'`]/i;
const INVENTED_LINE = /(?<![A-Za-z0-9_])fs_(?:\d|\d{10})(?![\d.])|\b(?:fatsecretId|fatsecret_id|fatsecretFoodId|fsId|fs_food_id|food_id|recid|foodId|id)\b["']?\s*[:=]\s*["']?(?:\d|\d{10})(?![\d.])/;
const FS_PAGE = /fatsecret\.com\/calories-nutrition\/[a-z0-9-]+\/[a-z0-9-]+/i;
const NAME_KEY_LINE = /["']?\b(?:foodName|food_name|name|brandName|brand_name|brand|displayName|wasFood|recname|recbrand|mapfoodname|servingDescription|serving_description|servingLabel|measurementDescription|measurement_description|fs_serving_desc|label|description)\b["']?\s*[:=]\s*["'`][A-Za-z][^"'`]/;

// ---------- content ----------
const NAME_KEYS = new Set(['foodName', 'food_name', 'name', 'brandName', 'brand_name', 'brand', 'displayName',
    'wasFood', 'recname', 'recbrand', 'mapfoodname', 'servingDescription', 'serving_description', 'servingLabel',
    'measurementDescription', 'measurement_description', 'fs_serving_desc', 'label', 'description']);
const PANEL_KEYS = new Set(['kcal', 'kcal100', 'kcalPer100g', 'calories', 'energy', 'protein', 'carbs',
    'carbohydrate', 'carbohydrates', 'fat', 'totalFat', 'saturatedFat', 'sugar', 'sugars', 'sodium', 'fiber',
    'fibre', 'per100g', 'per100', 'nutrition', 'nutritionPer100g', 'nutrients', 'macros', 'panel',
    'fs_serving_nutrients', '_expectedKcal']);
const PANEL_NEAR = /\b\d+(?:\.\d+)?\s*(?:kcal|cal|calories|kJ)\b|\b\d+(?:\.\d+)?\s*g\s+(?:of\s+)?(?:protein|carbs?|carbohydrates?|fat|sugars?|fiber|fibre)\b|\b(?:kcal|calories|energy|protein|carbs?|carbohydrates?|fat|sugars?|sodium|fiber|fibre)(?:100|Per100g|_100g)?["']?\s*(?:[:=]\s*|\s+)-?\d/i;
const NAME_AFTER = /fs_\d{2,9}(?!\d)[\s,;:=>\-–—→(|]{0,4}["'“‘`[]\s*([^"'”’`\]\n]{2,80})/g;
const NAME_BEFORE = /["'“‘`[]([^"'”’`[\]\n]{2,80})["'”’`\]][\s,;:=<\-–—→)(]{0,4}fs_\d{2,9}(?!\d)/g;
const CELL_AFTER = /fs_\d{2,9}(?!\d)\s*\|\s*([A-Z][^|\n]{1,80})/g;
// Unquoted proper names: `fs_<id> Acme Crunch Bar`, `Acme Crunch Bar (fs_<id>)`.
const CAPS_AFTER = /fs_\d{2,9}(?!\d)[\s(:=,\-–—→]{1,4}((?:[A-Z][A-Za-z'&.]+\s+)+[A-Z][A-Za-z'&.]+)/g;
const CAPS_BEFORE = /((?:[A-Z][A-Za-z'&.]+\s+)+[A-Z][A-Za-z'&.]+)\s*[(\[]\s*fs_\d{2,9}(?!\d)/g;
const SENTENCE = /(?<=[.;!?])\s+(?=[A-Z`'"(\[]|fs_)/;
const RAW_KEY = /"(?:food_name|serving_description|metric_serving_amount|metric_serving_unit|measurement_description|number_of_units|food_type|brand_name|food_url|serving_url)"\s*:/;

function looksLikeName(s: string): boolean {
    const t = s.trim();
    if (t.length < 2 || /^(?:fs_|off_|fdc_|ai_|usda_|n-|#|\$\{)/.test(t)) return false;
    if (/^[\d\s.,:/%-]+$/.test(t)) return false; // a number, a date, a range
    if (/^[)\].,;:}]/.test(t) || /=>|\)\)/.test(t)) return false; // code after the id's own closing quote
    if (/^[a-z_$][A-Za-z0-9_$.]*$/.test(t)) return false; // an identifier or a key, not a name
    return /[A-Za-z]{2}/.test(t);
}

/** Line rule NEAR (exported for tests). */
export function nearHit(line: string): boolean {
    // An invented id on the line cancels a bare `source: 'fatsecret'` marker, never a real id.
    const invented = INVENTED_LINE.test(line);
    // The id's own quotes are not a name: 'fs_123' -> fs_123.
    const l = line.replace(/(["'`])(fs_\d+)\1/g, '$2');
    const keyed = NUM_ID_LINE.test(l) || (!invented && SOURCE_LINE.test(l));
    if (!REAL_ID.test(l) && !keyed) return false;
    if (PANEL_NEAR.test(l) || NAME_KEY_LINE.test(l)) return true;
    if (!REAL_ID.test(l)) return false;
    for (const re of [NAME_AFTER, NAME_BEFORE, CELL_AFTER, CAPS_AFTER, CAPS_BEFORE]) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(l))) if (looksLikeName(m[1])) return true;
    }
    return false;
}

// ---------- structural (TS / JS / JSON object literals) ----------
function propName(n: ts.PropertyName): string | null {
    if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isPrivateIdentifier(n)) return n.text;
    return null;
}
function unwrap(e: ts.Expression): ts.Expression {
    while (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
    return e;
}
function strValue(e0: ts.Expression): string | null {
    const e = unwrap(e0);
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    return null;
}
function numValue(e0: ts.Expression): boolean {
    const e = unwrap(e0);
    if (ts.isNumericLiteral(e)) return true;
    return ts.isPrefixUnaryExpression(e) && ts.isNumericLiteral(e.operand);
}

type Mark = 'real' | 'invented' | null;
function markOf(o: ts.ObjectLiteralExpression): { mark: Mark; node: ts.Node | null } {
    let real: ts.Node | null = null;
    let realId = false;
    let invented = false;
    for (const p of o.properties) {
        if (!ts.isPropertyAssignment(p)) continue;
        const k = propName(p.name);
        const s = strValue(p.initializer);
        if (s !== null && INVENTED_ID_FULL.test(s)) invented = true;
        else if (s !== null && REAL_ID_FULL.test(s)) { real = real ?? p; realId = true; }
        // recid / foodId / id also name OFF and FDC records: they can mark a record INVENTED, never FatSecret.
        if (k && (NUM_ID_KEYS.has(k) || k === 'foodId' || k === 'id' || k === 'recid')) {
            const u = unwrap(p.initializer);
            const v = s ?? (ts.isNumericLiteral(u) ? u.text : null);
            if (v !== null && /^(?:\d|\d{10})$/.test(v)) invented = true;
            if (!NUM_ID_KEYS.has(k)) continue;
            if (v !== null && /^\d{2,9}$/.test(v)) { real = real ?? p; realId = true; }
        }
        if (k && SOURCE_KEYS.has(k) && s !== null && s.toLowerCase() === 'fatsecret') real = real ?? p;
    }
    // A real-looking id beats an invented one; an invented id beats a bare source marker.
    if (invented && !realId) return { mark: 'invented', node: null };
    return { mark: real ? 'real' : null, node: real };
}

function hasContent(o: ts.ObjectLiteralExpression, depth: number): boolean {
    for (const p of o.properties) {
        if (!ts.isPropertyAssignment(p)) continue;
        const k = propName(p.name);
        const init = unwrap(p.initializer);
        if (k && NAME_KEYS.has(k)) {
            const s = strValue(init);
            // A name, or a serving label ('1 bar (40 g)'): any text with two letters that is not an id.
            if (s !== null && /[A-Za-z]{2}/.test(s) && !/^\s*(?:fs|off|fdc|ai)_/.test(s)) return true;
        }
        if (k && PANEL_KEYS.has(k)) {
            if (numValue(init)) return true;
            if (ts.isObjectLiteralExpression(init) && init.properties.length > 0) return true;
            if (ts.isArrayLiteralExpression(init) && init.elements.length > 0) return true;
        }
        if (depth < 2) {
            const kids = ts.isObjectLiteralExpression(init) ? [init]
                : ts.isArrayLiteralExpression(init) ? init.elements.filter(ts.isObjectLiteralExpression) : [];
            for (const kid of kids) if (markOf(kid).mark === null && hasContent(kid, depth + 1)) return true;
        }
    }
    return false;
}

function structuralLines(sf: ts.SourceFile, lineOffset: number, out: Set<number>): void {
    const visit = (n: ts.Node): void => {
        // A map keyed by a real id: { "fs_<id>": { name: ... } } or { 'fs_<id>': 'Name' }.
        if (ts.isPropertyAssignment(n)) {
            const k = propName(n.name);
            const init = unwrap(n.initializer);
            if (k && REAL_ID_FULL.test(k)) {
                const s = strValue(init);
                const hit = (s !== null && looksLikeName(s))
                    || (ts.isObjectLiteralExpression(init) && markOf(init).mark !== 'invented' && hasContent(init, 0));
                if (hit) out.add(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1 + lineOffset);
            }
        }
        if (ts.isObjectLiteralExpression(n)) {
            const { mark, node } = markOf(n);
            if (mark === 'real' && node && hasContent(n, 0)) {
                out.add(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 + lineOffset);
            }
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
}

// ---------- one file ----------
export function scanText(relPath: string, text: string): Hit[] {
    const ext = path.extname(relPath).toLowerCase();
    const hits = new Map<number, Rule>();
    const add = (line: number, rule: Rule) => { if (!hits.has(line)) hits.set(line, rule); };

    if (relPath.startsWith('data/fatsecret/') && !PATH_ALLOW.has(relPath)) add(1, 'PATH');

    const objLines = new Set<number>();
    if (STRUCT_EXT.has(ext)) {
        const kind = ext === '.json' ? ts.ScriptKind.JSON : ext === '.tsx' ? ts.ScriptKind.TSX
            : ext === '.ts' ? ts.ScriptKind.TS : ts.ScriptKind.JS;
        const sf = ext === '.json' ? ts.parseJsonText(relPath, text)
            : ts.createSourceFile(relPath, text, ts.ScriptTarget.Latest, true, kind);
        structuralLines(sf, 0, objLines);
    } else if (ext === '.jsonl') {
        text.split('\n').forEach((l, i) => {
            if (l.trim()) structuralLines(ts.parseJsonText(relPath, l), i, objLines);
        });
    }
    for (const l of objLines) add(l, 'OBJECT');

    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if ((DATA_EXT.has(ext) && RAW_KEY.test(l)) || FS_PAGE.test(l)) { add(i + 1, 'RAW'); continue; }
        // A long prose line is read sentence by sentence, so an id is paired only with its own sentence.
        const units = l.length > 200 ? l.split(SENTENCE) : [l];
        if (units.some(nearHit)) { add(i + 1, 'NEAR'); continue; }
        // A prose id at the end of a wrapped line: read it with the start of the next line.
        const tail = /fs_\d{2,9}[`'")\]]?[\s,:;]*$/.exec(l);
        if (tail && i + 1 < lines.length) {
            const next = lines[i + 1].replace(/^\s*(?:\*|\/\/|#|>|-)?\s*/, '').slice(0, 120);
            if (nearHit(`${tail[0].replace(/[`'")\]\s,:;]/g, '')} ${next}`)) add(i + 1, 'NEAR');
        }
    }
    return [...hits.entries()].sort((a, b) => a[0] - b[0]).map(([line, rule]) => ({ path: relPath, line, rule }));
}

// ---------- the tree ----------
export function trackedFiles(root: string): string[] {
    return execFileSync('git', ['-C', root, 'ls-files', '-z'], { maxBuffer: 64 * 1024 * 1024 })
        .toString('utf8').split('\0').filter((p) => p && !SKIP.test(p));
}

export function scanTree(root: string): { counts: Counts; hits: Hit[] } {
    const counts: Counts = {};
    const all: Hit[] = [];
    for (const p of trackedFiles(root)) {
        if (p === BASELINE_PATH) continue;
        const abs = path.join(root, p);
        if (!existsSync(abs)) continue;
        const buf = readFileSync(abs);
        if (buf.subarray(0, 8192).includes(0)) continue; // binary
        const hits = scanText(p, buf.toString('utf8'));
        if (hits.length) { counts[p] = hits.length; all.push(...hits); }
    }
    return { counts, hits: all };
}

export interface Problem { path: string; kind: 'NEW' | 'UP' | 'DOWN'; found: number; baseline: number }

/** One actionable line per problem: path and counts only, never the matched text (the repo and its CI logs are PUBLIC). */
export function fixLine(p: Problem): string {
    const how = p.kind === 'DOWN'
        ? 'content was removed: run `npm run fs-content-check -- --write-baseline` and commit scripts/fatsecret-content-baseline.json'
        : 'FatSecret content was added: `npm run fs-content-check -- --lines` lists path, line and rule; keep the fs_ id, drop the name / label / panel; '
            + 'a test record uses an invented id fs_1000000001..fs_9999999999';
    return `${p.kind} ${p.path} found=${p.found} baseline=${p.baseline}: ${how}`;
}

export function compare(found: Counts, baseline: Counts): Problem[] {
    const out: Problem[] = [];
    for (const p of Object.keys({ ...found, ...baseline }).sort()) {
        const f = found[p] ?? 0;
        const b = baseline[p] ?? 0;
        if (f === b) continue;
        out.push({ path: p, kind: b === 0 ? 'NEW' : f > b ? 'UP' : 'DOWN', found: f, baseline: b });
    }
    return out;
}

export function readBaseline(root: string): Counts {
    const j = JSON.parse(readFileSync(path.join(root, BASELINE_PATH), 'utf8')) as { files: Counts };
    return j.files;
}

/** The only writer: lowers counts, drops cleaned paths, refuses to raise or add. */
export function lowered(found: Counts, baseline: Counts): Counts | { refused: Problem[] } {
    const raised = compare(found, baseline).filter((p) => p.kind !== 'DOWN');
    if (raised.length) return { refused: raised };
    const next: Counts = {};
    for (const p of Object.keys(found).sort()) next[p] = found[p];
    return next;
}

export function formatBaseline(files: Counts): string {
    return JSON.stringify({
        _comment: 'FatSecret content guard baseline: tracked files still holding FatSecret content beyond an id, '
            + 'as path -> hit count. Paths and counts only. It may only shrink: see scripts/fatsecret-content-guard.ts.',
        files,
    }, null, 2) + '\n';
}

function main(): void {
    const root = process.cwd();
    const t0 = Date.now();
    const { counts, hits } = scanTree(root);
    const ms = Date.now() - t0;
    if (process.argv.includes('--lines')) for (const h of hits) console.log(`${h.path}\t${h.line}\t${h.rule}`);
    const files = Object.keys(counts).length;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    console.log(`fs-content: files=${files} hits=${total} ms=${ms}`);
    if (process.argv.includes('--write-baseline')) {
        const prev = existsSync(path.join(root, BASELINE_PATH)) ? readBaseline(root) : null;
        const next = prev ? lowered(counts, prev) : counts;
        if ('refused' in next) {
            for (const p of next.refused as Problem[]) console.log(`REFUSED ${p.kind} ${p.path} found=${p.found} baseline=${p.baseline}`);
            process.exit(1);
        }
        writeFileSync(path.join(root, BASELINE_PATH), formatBaseline(next as Counts));
        console.log(`baseline written: files=${Object.keys(next).length}`);
        return;
    }
    if (process.argv.includes('--scan-only')) return;
    const problems = compare(counts, readBaseline(root));
    for (const p of problems) console.log(fixLine(p));
    console.log(problems.length ? `FS-CONTENT-RED ${problems.length}` : 'FS-CONTENT-OK');
    process.exit(problems.length ? 1 : 0);
}

if (require.main === module) main();
