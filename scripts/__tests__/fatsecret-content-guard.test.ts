/**
 * FatSecret content guard (s483 PUBLIC-REPO-FS R2): detectors, the ratchet, and the tracked tree.
 *
 * Every record below is INVENTED (brand "Quorvel" does not exist). Real-looking ids and the provider word are BUILT at
 * runtime (`id(48213)`, `FS`), so this file never carries an id or a provider marker beside a name, and the tree test
 * proves the guard's own files read 0.
 */
import * as path from 'path';
import {
    BASELINE_PATH, compare, fixLine, lowered, nearHit, readBaseline, scanText, scanTree,
} from '../fatsecret-content-guard';

const ROOT = path.resolve(__dirname, '../..');
const id = (n: number): string => `fs_${n}`;
const FS = ['fat', 'secret'].join('');
const INVENTED = 'fs_1000000001';
const REAL_NUM = 48213; // a real-LOOKING bare id, built at runtime so this file reads 0

const count = (p: string, text: string): number => scanText(p, text).length;

describe('OBJECT: a FatSecret-marked object holding a name, label or panel', () => {
    it('flags a JSON object with an fs id and a name', () => {
        expect(count('x.json', `{"foodId": "${id(48213)}", "foodName": "Quorvel Oat Bites"}`)).toBe(1);
    });
    it('flags kcal100 (the refuter blind spot: no word boundary after kcal)', () => {
        const src = `{\n  "target": "${id(48213)}",\n  "kcal100": 412\n}`;
        expect(scanText('x.json', src)).toEqual([{ path: 'x.json', line: 2, rule: 'OBJECT' }]);
    });
    it('flags a serving label two levels down in a TS literal', () => {
        const src = `const r = {\n  id: '${id(48213)}',\n  servings: [{ description: '1 bar (40 g)', grams: 40 }],\n};`;
        expect(scanText('x.ts', src)).toEqual([{ path: 'x.ts', line: 2, rule: 'OBJECT' }]);
    });
    it('flags a multi-line object marked only by its source', () => {
        const src = `const r = {\n  source: '${FS}' as const,\n  name: 'Quorvel Oat Bites',\n  brandName: 'Quorvel',\n};`;
        expect(count('x.ts', src)).toBe(1);
    });
    it('does not flag an id with billed grams only', () => {
        expect(count('x.json', `{"foodId": "${id(48213)}", "grams": 40, "tier": "fs_default_serving"}`)).toBe(0);
    });
    it('does not flag a record keyed to an INVENTED id (10+ digits)', () => {
        expect(count('x.json', `{"foodId": "${INVENTED}", "foodName": "Quorvel Oat Bites", "kcal100": 412}`)).toBe(0);
        expect(count('x.ts', `const r = { foodId: '1000000001', source: '${FS}', name: 'Quorvel Oat Bites' };`)).toBe(0);
    });
    it('an invented id or a barcode never exempts a record holding a real id (refuter r2: mock rows carry id: 1)', () => {
        for (const extra of ['id: 1', `id: '0000000000017'`, 'recid: 7', `foodId: '${INVENTED}'`]) {
            const src = `const r = {\n  ${extra},\n  fsId: '${REAL_NUM}',\n  grams: 40,\n  foodName: 'Quorvel Oat Bites',\n};`;
            expect(count('x.ts', src)).toBe(1);
        }
    });
    it('flags a provider-marked record keyed by a barcode (not an invented id)', () => {
        expect(count('x.ts', `const r = {\n  foodId: '0000000000017',\n  source: '${FS}',\n  grams: 40,\n  foodName: 'Quorvel Oat Bites',\n};`)).toBe(1);
    });
    it('flags a map keyed by a real id, pretty-printed', () => {
        expect(count('x.json', `{\n  "${id(48213)}": {\n    "name": "Quorvel Oat Bites",\n    "kcal": 412\n  }\n}`)).toBe(1);
    });
    it('does not flag OFF, FDC or AI rows', () => {
        for (const other of ['off_0000000000017', 'fdc_100001', 'ai_quorvel']) {
            expect(count('x.json', `{"foodId": "${other}", "foodName": "Quorvel Oat Bites", "kcal100": 412}`)).toBe(0);
        }
    });
});

describe('NEAR: an id and a name or a number on the same line or sentence', () => {
    it('flags a quoted label after a comma (the refuter blind spot)', () => {
        expect(nearHit(`That 5 g is the default label on ${id(4821)}, '1 thin wafer (yield)';`)).toBe(true);
    });
    it('flags kcal100 prose', () => {
        expect(nearHit(`resolves to ${id(4821)}, kcal100 412.`)).toBe(true);
    });
    it('flags kJ and grams-of-macro prose, and a provider food page URL', () => {
        expect(nearHit(`${id(4821)} is 1720 kJ`)).toBe(true);
        expect(nearHit(`${id(4821)} has 12 g protein`)).toBe(true);
        expect(count('x.md', `see https://foods.${FS}.com/calories-nutrition/quorvel/oat-bites`)).toBe(1);
    });
    it('flags an unquoted proper name', () => {
        expect(nearHit(`// a genuine zero record (${id(6400001)} Quorvel Fizz Drink) must pass`)).toBe(true);
    });
    it('flags a markdown table cell', () => {
        expect(nearHit(`| ${id(4821)} | Quorvel Oat Bites | 40 g |`)).toBe(true);
    });
    it('reads an id at the end of a wrapped comment with the next line', () => {
        const src = ` * both resolved to \`${id(3901)}\`\n * "Quorvel Egg" (147 kcal) — one record`;
        expect(scanText('x.ts', src)).toEqual([{ path: 'x.ts', line: 1, rule: 'NEAR' }]);
    });
    it('reads a long line sentence by sentence', () => {
        const pad = 'This sentence carries no id and only pads the line past two hundred characters. '.repeat(2);
        expect(count('x.md', `${id(4821)}: detail removed (ids only). ${pad}The OFF row bills 22 g / 110 kcal.`)).toBe(0);
        expect(count('x.md', `${pad}It bills ${id(4821)} at 110 kcal.`)).toBe(1);
    });
    it('does not flag the word in code, or an id with its own quotes', () => {
        expect(count('x.ts', `if (src === '${FS}') return build(x); // the ${FS} lane`)).toBe(0);
        expect(count('x.ts', `expect(ids).toEqual(['${id(4821)}', '${id(4822)}']);`)).toBe(0);
        expect(count('x.ts', `expect((await data('off_1,${id(4821)}')).map(r => r.status)).toEqual(['ok']);`)).toBe(0);
    });
});

describe('RAW and PATH', () => {
    it('flags a FatSecret API response key in a data file, not in code', () => {
        expect(count('x.jsonl', '{"food_name": "Quorvel Oat Bites"}')).toBe(1);
        expect(count('x.ts', 'type R = { food_name: string };')).toBe(0);
    });
    it('flags a new file under data/fatsecret/ and not an allowed one', () => {
        expect(scanText('data/fatsecret/new.txt', '')).toEqual([{ path: 'data/fatsecret/new.txt', line: 1, rule: 'PATH' }]);
        expect(count('data/fatsecret/normalization-rules.json', '{}')).toBe(0);
    });
});

describe('the ratchet', () => {
    it('reads NEW, UP and DOWN', () => {
        expect(compare({ a: 2, b: 3, c: 1 }, { a: 2, b: 2, d: 4 })).toEqual([
            { path: 'b', kind: 'UP', found: 3, baseline: 2 },
            { path: 'c', kind: 'NEW', found: 1, baseline: 0 },
            { path: 'd', kind: 'DOWN', found: 0, baseline: 4 },
        ]);
    });
    it('lowers a count and drops a cleaned path, and refuses to raise or add', () => {
        expect(lowered({ a: 1 }, { a: 2, b: 1 })).toEqual({ a: 1 });
        expect(lowered({ a: 3 }, { a: 2 })).toEqual({ refused: [{ path: 'a', kind: 'UP', found: 3, baseline: 2 }] });
        expect(lowered({ z: 1 }, {})).toEqual({ refused: [{ path: 'z', kind: 'NEW', found: 1, baseline: 0 }] });
    });
});

describe('the tracked tree', () => {
    const { counts } = scanTree(ROOT);

    it('matches the baseline exactly (a NEW file or UP count = new FatSecret content; DOWN = lower the baseline)', () => {
        // Paths and counts only (the CI log is PUBLIC). Each line says the fix: DOWN = --write-baseline; NEW/UP = --lines.
        expect(compare(counts, readBaseline(ROOT)).map(fixLine)).toEqual([]);
    });
    it("carries no hit in the guard's own files", () => {
        for (const p of ['scripts/fatsecret-content-guard.ts', 'scripts/__tests__/fatsecret-content-guard.test.ts', BASELINE_PATH]) {
            expect([p, counts[p] ?? 0]).toEqual([p, 0]);
        }
    });
});
