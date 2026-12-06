/**
 * buildFatSecretResult — the density fallback (`fs_volume_density`) reads the
 * record's BRAND when it is the only drink word (s481 PINT-FS-DENSITY).
 *
 * Live on deploy 71 (build PQaHo_W_dEeb5NNpI7J_a, nosave + nocache), every
 * volume unit on fs_865787 billed 0.5 g/ml through this tier: `a pint of
 * guinness` 236.6 g, `2 pints` 473.2, `half a pint` 118.3, `12 fl oz` 180,
 * `330 ml` 165, `a cup` 120, `a quart` 473.2, `a gallon` 1,892.7. The record
 * declares no volume row, so neither `fs_label_volume` nor
 * `fs_label_volume_declared` can answer, and its one-word name carries no class
 * token. The fixture is SYNTHETIC (id, name, servings and panel); only the
 * cascade shape is the live one.
 */

const mockFatSecretFoodFindUnique = jest.fn();

jest.mock('../../db', () => ({
    prisma: {
        fatSecretFood: {
            findUnique: (...args: unknown[]) => mockFatSecretFoodFindUnique(...args),
        },
    },
}));

import { buildFatSecretResult } from '../build-fatsecret-result';
import { parseIngredientLine } from '../../parse/ingredient-line';
import { resolveVolumeGrams } from '../../units/volume-density';

const PER100 = { calories: 40, protein: 0.5, carbs: 3, fat: 0 };

function row(brandName: string | null, name = 'House Pour') {
    return {
        fsId: '900000001', name, brandName, foodType: brandName ? 'Brand' : 'Generic',
        nutrientsPer100g: PER100,
        defaultServingId: 's1',
        fetchedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
        servings: [
            {
                servingId: 's1', description: '1 serving', measurementDescription: 'serving',
                grams: 300, volumeMl: null, numberOfUnits: 1,
                nutrients: { calories: 120, protein: 1.5, carbohydrate: 9, fat: 0 },
            },
        ],
    };
}

function candidate(brandName: string | null, name = 'House Pour') {
    return {
        id: 'fs_900000001', source: 'fatsecret' as const, name, brandName,
        score: 1, foodType: brandName ? 'Brand' : 'Generic', rawData: {},
    } as any;
}

async function bill(line: string, rec: ReturnType<typeof row> | null, cand = candidate(rec?.brandName ?? null)) {
    mockFatSecretFoodFindUnique.mockResolvedValue(rec);
    return buildFatSecretResult(cand, parseIngredientLine(line), 0.9, line);
}

beforeEach(() => jest.clearAllMocks());

describe('a branded classless drink bills the liquid cell on every volume unit', () => {
    const LINES: Array<[string, number]> = [
        ['a pint of guinness', 473.176],
        ['2 pints of guinness', 946.352],
        ['half a pint of guinness', 236.588],
        ['a quart of guinness', 946.353],
        ['a gallon of guinness', 3785.41],
        ['12 fl oz of guinness', 360],
        ['330 ml of guinness', 330],
        ['a cup of guinness', 240],
    ];
    it.each(LINES)('%s', async (line, grams) => {
        // MUTATION: call volumeToGrams() without the brand and each bills half.
        const r = await bill(line, row('Guinness'));
        expect(r!.servingTier).toBe('fs_volume_density');
        expect(r!.grams).toBeCloseTo(grams, 3);
        expect(r!.kcal).toBeCloseTo(grams * 0.4, 1);
    });

    it('the candidate fallback (no persisted row) reads the candidate\'s brand', async () => {
        const cand = { ...candidate('Guinness'), servings: [{ description: '1 serving', grams: 300 }], nutrition: { kcal: 40, protein: 0.5, carbs: 3, fat: 0, per100g: true } };
        const r = await bill('a pint of guinness', null, cand);
        expect(r!.servingTier).toBe('fs_volume_density');
        expect(r!.grams).toBeCloseTo(473.176, 3);
    });
});

describe('controls: what this row must not move', () => {
    it('the same record without a brand still bills 0.5 g/ml', async () => {
        const r = await bill('a pint of guinness', row(null));
        expect(r!.servingTier).toBe('fs_volume_density');
        expect(r!.grams).toBeCloseTo(236.588, 3);
    });

    it('a drink maker\'s bar stays solid', async () => {
        const r = await bill('a cup of gatorade bar', row('Gatorade', 'Sample Whey Protein Bar'));
        expect(r!.servingTier).toBe('fs_volume_density');
        // the name's own class and category density (132 g a cup), never the liquid 240
        expect(r!.grams).toBeCloseTo(resolveVolumeGrams('Sample Whey Protein Bar').perUnit.cup, 3);
        expect(r!.grams).toBeCloseTo(132, 3);
    });

    it('a chain whose name carries a drink word stays solid', async () => {
        const r = await bill('a cup of pot stickers', row('Harbor Ale House', 'Sample Pot Stickers'));
        expect(r!.servingTier).toBe('fs_volume_density');
        expect(r!.grams).toBeCloseTo(120, 3);
    });

    it('a weight unit never reaches the density tier', async () => {
        const r = await bill('16 oz of guinness', row('Guinness'));
        expect(r!.servingTier).toBe('fs_weight_direct');
        expect(r!.grams).toBeCloseTo(453.6, 1);
    });
});
