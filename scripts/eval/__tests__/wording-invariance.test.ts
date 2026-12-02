/**
 * wording-invariance.test.ts — pins for the offline wording-invariance harness.
 * ==========================================================================
 * The harness's population reading (the 2026-12-01 report's §2 offline table,
 * reproduced cell for cell on the frozen pools) is a GATE run by hand, not a
 * test: the pools hold FatSecret names and panels and are not committed. These
 * pins guard the three things that reading rests on, on a synthetic fixture
 * (invented records, no provider data):
 *   1. the generator is the report's gen.py — the ORACLE below is gen.py's own
 *      output on this fixture (run 2026-12-01, python3, minus the two hand-written
 *      `user_*` query sets the table never read);
 *   2. every pick goes through the SHIPPED `simpleRerank()`;
 *   3. the counting is analyze.py's, and a run that is not a result exits 2.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as rerank from '../../../src/lib/mapping/simple-rerank';
import {
    generateJobs,
    main,
    pyReplaceAll,
    pyTitle,
    runAll,
    runJob,
    rx,
    summarize,
    type JobResult,
    type Pools,
} from '../wording-invariance';

jest.mock('../../../src/lib/mapping/simple-rerank', () => {
    const actual = jest.requireActual('../../../src/lib/mapping/simple-rerank');
    return { ...actual, simpleRerank: jest.fn(actual.simpleRerank) };
});

const milk = (id: string, name: string, kcal: number, source: 'openfoodfacts' | 'fdc' = 'openfoodfacts') => ({
    id, name, brandName: null, score: 1.0, source, nutrition: { kcal, protein: 3.4, carbs: 5, fat: 0.1, per100g: true },
});

const FIXTURE: Pools = {
    '1 cup fat free milk': {
        raw: '1 cup fat free milk', name: 'fat free milk', complete: true, loggedWinner: 'off_t1',
        cands: [milk('off_t1', 'Fat Free Milk', 34), milk('off_t2', 'Whole Milk', 61), milk('fdc_t3', 'Milk, nonfat', 34, 'fdc')],
    },
    'coffee mate zero sugar creamer': {
        raw: 'coffee mate zero sugar creamer', name: 'coffee mate zero sugar creamer', complete: true, loggedWinner: 'off_t4',
        cands: [
            { id: 'off_t4', name: 'Zero Sugar Creamer', brandName: 'Coffee mate', score: 1.2, source: 'openfoodfacts', nutrition: { kcal: 133, protein: 0, carbs: 13, fat: 7, per100g: true } },
            { id: 'off_t5', name: 'Sugar Free French Vanilla Creamer', brandName: 'Coffee mate', score: 1.2, source: 'openfoodfacts', nutrition: { kcal: 133, protein: 0, carbs: 13, fat: 7, per100g: true } },
            { id: 'off_t6', name: 'Original Creamer', brandName: 'Coffee mate', score: 1.1, source: 'openfoodfacts', nutrition: { kcal: 467, protein: 0, carbs: 67, fat: 20, per100g: true } },
        ],
    },
    'hard-boiled eggs': {
        raw: 'hard-boiled eggs', name: 'hard-boiled eggs', complete: true, loggedWinner: 'off_t7',
        cands: [
            { id: 'off_t7', name: 'Hard-Boiled Egg', brandName: null, score: 1.0, source: 'openfoodfacts', nutrition: { kcal: 155, protein: 12.6, carbs: 1.1, fat: 10.6, per100g: true } },
            { id: 'fdc_t8', name: 'Egg, whole, boiled', brandName: null, score: 1.0, source: 'fdc', nutrition: { kcal: 155, protein: 12.6, carbs: 1.1, fat: 10.6, per100g: true } },
        ],
    },
    'light mayo': {
        raw: 'light mayo', name: 'light mayo', complete: false, loggedWinner: 'off_t9',
        cands: [
            { id: 'off_t9', name: 'Light Mayonnaise', brandName: null, score: 1.0, source: 'openfoodfacts', nutrition: { kcal: 233, protein: 0.5, carbs: 8, fat: 22, per100g: true } },
            { id: 'off_t10', name: 'Mayonnaise', brandName: null, score: 1.0, source: 'openfoodfacts', nutrition: { kcal: 667, protein: 1, carbs: 0.6, fat: 75, per100g: true } },
            // `û` is a word character to Python's \w: `lite` must NOT match inside it.
            { id: 'off_t11', name: 'Sûlite Spread', brandName: null, score: 0.9, source: 'openfoodfacts', nutrition: null },
        ],
    },
};

// gen.py's output on FIXTURE: cls \t label \t raw \t name [\t renamed candidate names].
const ORACLE = [
    "cand_fatfree\tcand fat free->0%\t1 cup fat free milk\tfat free milk\t0% Milk|Whole Milk|Milk, nonfat",
    "cand_fatfree\tcand fat free->fat-free\t1 cup fat free milk\tfat free milk\tfat-free Milk|Whole Milk|Milk, nonfat",
    "cand_fatfree\tcand fat free->non-fat\t1 cup fat free milk\tfat free milk\tnon-fat Milk|Whole Milk|Milk, nonfat",
    "cand_fatfree\tcand fat free->nonfat\t1 cup fat free milk\tfat free milk\tnonfat Milk|Whole Milk|Milk, nonfat",
    "cand_fatfree\tcand fat free->skim\t1 cup fat free milk\tfat free milk\tskim Milk|Whole Milk|Milk, nonfat",
    "cand_fatfree\tcand nonfat->0%\t1 cup fat free milk\tfat free milk\tFat Free Milk|Whole Milk|Milk, 0%",
    "cand_fatfree\tcand nonfat->fat free\t1 cup fat free milk\tfat free milk\tFat Free Milk|Whole Milk|Milk, fat free",
    "cand_fatfree\tcand nonfat->fat-free\t1 cup fat free milk\tfat free milk\tFat Free Milk|Whole Milk|Milk, fat-free",
    "cand_fatfree\tcand nonfat->non-fat\t1 cup fat free milk\tfat free milk\tFat Free Milk|Whole Milk|Milk, non-fat",
    "cand_fatfree\tcand nonfat->skim\t1 cup fat free milk\tfat free milk\tFat Free Milk|Whole Milk|Milk, skim",
    "cand_reduced\tcand light->lite\tlight mayo\tlight mayo\tlite Mayonnaise|Mayonnaise|Sûlite Spread",
    "cand_reduced\tcand light->low fat\tlight mayo\tlight mayo\tlow fat Mayonnaise|Mayonnaise|Sûlite Spread",
    "cand_reduced\tcand light->low-fat\tlight mayo\tlight mayo\tlow-fat Mayonnaise|Mayonnaise|Sûlite Spread",
    "cand_reduced\tcand light->lowfat\tlight mayo\tlight mayo\tlowfat Mayonnaise|Mayonnaise|Sûlite Spread",
    "cand_reduced\tcand light->reduced fat\tlight mayo\tlight mayo\treduced fat Mayonnaise|Mayonnaise|Sûlite Spread",
    "cand_sugar\tcand sugar free->no sugar\tcoffee mate zero sugar creamer\tcoffee mate zero sugar creamer\tZero Sugar Creamer|no sugar French Vanilla Creamer|Original Creamer",
    "cand_sugar\tcand sugar free->sugar-free\tcoffee mate zero sugar creamer\tcoffee mate zero sugar creamer\tZero Sugar Creamer|sugar-free French Vanilla Creamer|Original Creamer",
    "cand_sugar\tcand sugar free->sugarfree\tcoffee mate zero sugar creamer\tcoffee mate zero sugar creamer\tZero Sugar Creamer|sugarfree French Vanilla Creamer|Original Creamer",
    "cand_sugar\tcand sugar free->zero sugar\tcoffee mate zero sugar creamer\tcoffee mate zero sugar creamer\tZero Sugar Creamer|zero sugar French Vanilla Creamer|Original Creamer",
    "cand_sugar\tcand zero sugar->no sugar\tcoffee mate zero sugar creamer\tcoffee mate zero sugar creamer\tno sugar Creamer|Sugar Free French Vanilla Creamer|Original Creamer",
    "cand_sugar\tcand zero sugar->sugar free\tcoffee mate zero sugar creamer\tcoffee mate zero sugar creamer\tsugar free Creamer|Sugar Free French Vanilla Creamer|Original Creamer",
    "cand_sugar\tcand zero sugar->sugar-free\tcoffee mate zero sugar creamer\tcoffee mate zero sugar creamer\tsugar-free Creamer|Sugar Free French Vanilla Creamer|Original Creamer",
    "cand_sugar\tcand zero sugar->sugarfree\tcoffee mate zero sugar creamer\tcoffee mate zero sugar creamer\tsugarfree Creamer|Sugar Free French Vanilla Creamer|Original Creamer",
    "cross_diet_zero\tzero sugar->diet\tcoffee mate diet creamer\tcoffee mate diet creamer",
    "inv_brandspace\tbrand_collapse\tcoffeemate zero sugar creamer\tcoffeemate zero sugar creamer",
    "inv_brandspace\tbrand_hyphen\tcoffee-mate zero sugar creamer\tcoffee-mate zero sugar creamer",
    "inv_case\ttitle\t1 Cup Fat Free Milk\tFat Free Milk",
    "inv_case\ttitle\tCoffee Mate Zero Sugar Creamer\tCoffee Mate Zero Sugar Creamer",
    "inv_case\ttitle\tHard-Boiled Eggs\tHard-Boiled Eggs",
    "inv_case\tupper\t1 CUP FAT FREE MILK\tFAT FREE MILK",
    "inv_case\tupper\tCOFFEE MATE ZERO SUGAR CREAMER\tCOFFEE MATE ZERO SUGAR CREAMER",
    "inv_case\tupper\tHARD-BOILED EGGS\tHARD-BOILED EGGS",
    "inv_filler\tprefix_a\ta coffee mate zero sugar creamer\tcoffee mate zero sugar creamer",
    "inv_filler\tprefix_a\ta hard-boiled eggs\thard-boiled eggs",
    "inv_filler\tprefix_some\tsome coffee mate zero sugar creamer\tcoffee mate zero sugar creamer",
    "inv_filler\tprefix_some\tsome hard-boiled eggs\thard-boiled eggs",
    "inv_plural\tdrop_s\thard-boiled egg\thard-boiled egg",
    "inv_punct\tcomma_after_first\t1 cup fat, free milk\tfat, free milk",
    "inv_punct\tcomma_after_first\tcoffee, mate zero sugar creamer\tcoffee, mate zero sugar creamer",
    "inv_punct\tcomma_after_first\thard-boiled, eggs\thard-boiled, eggs",
    "inv_punct\thyphen_to_space\thard boiled eggs\thard boiled eggs",
    "inv_reorder\tbrand_to_end\tzero sugar creamer coffee mate\tzero sugar creamer coffee mate",
    "inv_reorder\tmod_to_end\t1 cup milk fat free\tmilk fat free",
    "inv_reorder\tmod_to_end_comma\t1 cup milk, fat free\tmilk, fat free",
    "orig\torig\t1 cup fat free milk\tfat free milk",
    "orig\torig\tcoffee mate zero sugar creamer\tcoffee mate zero sugar creamer",
    "orig\torig\thard-boiled eggs\thard-boiled eggs",
    "orig\torig\tlight mayo\tlight mayo",
    "removed_fatfree\tdrop fat free\t1 cup milk\tmilk",
    "removed_reduced\tdrop light\tmayo\tmayo",
    "removed_sugar\tdrop zero sugar\tcoffee mate creamer\tcoffee mate creamer",
    "stress_rotate\trotate_first_to_end\t1 cup free milk fat\tfree milk fat",
    "stress_rotate\trotate_first_to_end\teggs hard-boiled\teggs hard-boiled",
    "syn_fatfree\tfat free->0%\t1 cup 0% milk\t0% milk",
    "syn_fatfree\tfat free->fat-free\t1 cup fat-free milk\tfat-free milk",
    "syn_fatfree\tfat free->non-fat\t1 cup non-fat milk\tnon-fat milk",
    "syn_fatfree\tfat free->nonfat\t1 cup nonfat milk\tnonfat milk",
    "syn_fatfree\tfat free->skim\t1 cup skim milk\tskim milk",
    "syn_reduced\tlight->lite\tlite mayo\tlite mayo",
    "syn_reduced\tlight->low fat\tlow fat mayo\tlow fat mayo",
    "syn_reduced\tlight->low-fat\tlow-fat mayo\tlow-fat mayo",
    "syn_reduced\tlight->lowfat\tlowfat mayo\tlowfat mayo",
    "syn_reduced\tlight->reduced fat\treduced fat mayo\treduced fat mayo",
    "syn_sugar\tzero sugar->no sugar\tcoffee mate no sugar creamer\tcoffee mate no sugar creamer",
    "syn_sugar\tzero sugar->sugar free\tcoffee mate sugar free creamer\tcoffee mate sugar free creamer",
    "syn_sugar\tzero sugar->sugar-free\tcoffee mate sugar-free creamer\tcoffee mate sugar-free creamer",
    "syn_sugar\tzero sugar->sugarfree\tcoffee mate sugarfree creamer\tcoffee mate sugarfree creamer",
];

const BRANDS: Record<string, string | null> = {
    '1 cup fat free milk': null,
    'coffee mate zero sugar creamer': 'coffee mate',
    'hard-boiled eggs': null,
    'light mayo': null,
};

function jobLine(j: ReturnType<typeof generateJobs>[number]): string {
    const base = `${j.cls}\t${j.label}\t${j.raw}\t${j.name}`;
    return j.cls.startsWith('cand_') ? `${base}\t${j.cands.map((c) => c.name).join('|')}` : base;
}

describe('generateJobs is the report\'s gen.py', () => {
    it('reproduces gen.py\'s 67 jobs on the fixture, string for string', () => {
        const got = generateJobs(FIXTURE, (k) => BRANDS[k]).map(jobLine).sort();
        expect(got).toEqual([...ORACLE].sort());
    });

    it('generates no invariance or stress job on an incomplete pool', () => {
        const jobs = generateJobs(FIXTURE, (k) => BRANDS[k]).filter((j) => j.key === 'light mayo');
        expect(jobs.filter((j) => /^(inv_|stress_)/.test(j.cls))).toHaveLength(0);
        expect(jobs.filter((j) => j.cls === 'syn_reduced')).toHaveLength(5);
    });
});

describe('Python regex and string semantics', () => {
    it('rx() treats a Unicode letter as part of a word, as Python\'s \\w does', () => {
        expect(rx('lite').test('Sûlite Spread')).toBe(false);
        expect(rx('lite').test('Elite Bar')).toBe(false);
        expect(rx('lite').test('Lite Spread')).toBe(true);
        expect(rx('0%').test('100% juice')).toBe(false);
        expect(rx('0%').test('0% yogurt')).toBe(true);
    });

    it('pyReplaceAll replaces every occurrence and reads no $ patterns', () => {
        expect(pyReplaceAll('a-b-c', '-', ' ')).toBe('a b c');
        expect(pyReplaceAll('x', 'x', '$&$&')).toBe('$&$&');
    });

    it('pyTitle matches Python str.title()', () => {
        expect(pyTitle("ghugh's 1st cup")).toBe("Ghugh'S 1St Cup");
    });
});

describe('every pick is the SHIPPED simpleRerank()', () => {
    const spy = rerank.simpleRerank as jest.MockedFunction<typeof rerank.simpleRerank>;
    beforeEach(() => spy.mockClear());

    it('calls src/lib/mapping/simple-rerank once per job (twice when the brand reading moved)', () => {
        const { results } = runAll(FIXTURE);
        expect(results).toHaveLength(67);
        const reruns = results.filter((r) => r.brand !== (r.key === 'coffee mate zero sugar creamer' ? 'coffee mate' : null)).length;
        expect(spy).toHaveBeenCalledTimes(results.length + reruns);
    });

    it('returns the winner simpleRerank() returns for the same arguments', () => {
        const job = generateJobs(FIXTURE, (k) => BRANDS[k]).find((j) => j.cls === 'syn_fatfree' && j.label === 'fat free->0%');
        expect(job).toBeDefined();
        const r = runJob(job!);
        const direct = spy.mock.results[spy.mock.results.length - 1].value as ReturnType<typeof rerank.simpleRerank>;
        expect(r.winner).toBe(direct.winner ? direct.winner.id : null);
    });
});

function res(key: string, cls: string, label: string, winner: string | null, scores: Record<string, number> = {}, brand: string | null = null): JobResult {
    return { key, cls, label, raw: key, q: key, brand, winner, winnerFixedBrand: winner, reason: 'x', conf: 0.9, scores };
}

describe('summarize counts as analyze.py did', () => {
    const k = '1 cup fat free milk';
    const results: JobResult[] = [
        res(k, 'orig', 'orig', 'off_t1', { off_t1: 1.2, fdc_t3: 1.2, off_t2: 0.5 }),
        res(k, 'inv_case', 'upper', 'off_t1'),
        res(k, 'inv_plural', 'drop_s', 'off_t2'),
        res(k, 'inv_plural', 'drop_s', 'fdc_t3'),
        res(k, 'syn_fatfree', 'fat free->skim', null),
    ];
    const s = summarize(FIXTURE, results);
    const cell = (cls: string, label: string, scope: string) => s.cells.find((c) => c.cls === cls && c.label === label && c.scope === scope);

    it('counts a flip against the ORIGINAL line\'s winner, by scope and by label', () => {
        expect(s.calibrated).toBe(1);
        expect(cell('inv_case', '*', 'cal')).toMatchObject({ n: 1, flip: 0, material: 0 });
        expect(cell('inv_plural', 'drop_s', 'all')).toMatchObject({ n: 2, flip: 2 });
        expect(cell('inv_plural', '*', 'cal')).toMatchObject({ n: 2, flip: 2 });
    });

    it('calls a flip material on > 15 kcal and > 20%, or when a winner appears or vanishes', () => {
        expect(cell('inv_plural', 'drop_s', 'all')).toMatchObject({ material: 1, dupSwap: 0 });
        expect(cell('syn_fatfree', '*', 'all')).toMatchObject({ flip: 1, material: 1, nullChange: 1, modLost: 1 });
    });

    it('counts an exact score tie at the winner, and the invariance flips that start from one', () => {
        expect(s.ties).toEqual({ winners: 1, tied: 1, tiedMaterial: 0, invFlips: 2, invFlipsFromTie: 2 });
    });
});

describe('main fails closed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wording-invariance-'));
    const write = (name: string, body: string): string => {
        const p = path.join(dir, name);
        fs.writeFileSync(p, body);
        return p;
    };
    let log: jest.SpyInstance;
    let err: jest.SpyInstance;
    beforeEach(() => {
        log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
        err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
        log.mockRestore();
        err.mockRestore();
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('exits 2 with no --pools, an unreadable file, no pools, or no complete pool', () => {
        expect(main([])).toBe(2);
        expect(main(['--pools', path.join(dir, 'missing.json')])).toBe(2);
        expect(main(['--pools', write('empty.json', '{}')])).toBe(2);
        expect(main(['--pools', write('incomplete.json', JSON.stringify({ 'light mayo': FIXTURE['light mayo'] }))])).toBe(2);
    });

    it('positive control: exits 0 on the fixture and names its input by sha256', () => {
        expect(main(['--pools', write('fixture.json', JSON.stringify(FIXTURE))])).toBe(0);
        const lines = log.mock.calls.map((c) => String(c[0]));
        expect(lines[0]).toMatch(/^INPUT .* sha256 [0-9a-f]{64} pools 4 complete 3 calibrated 3 jobs 67$/);
        expect(lines.filter((l) => l.startsWith('CELL\t')).length).toBeGreaterThan(0);
        expect(lines.some((l) => l.startsWith('TIES winners 3 '))).toBe(true);
    });
});
