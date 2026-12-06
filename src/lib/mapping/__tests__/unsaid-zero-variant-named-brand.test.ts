import { simpleRerank, type RerankCandidate } from '../simple-rerank';
import { nonAlcoholicDrinkReason } from '../macro-plausibility';

/**
 * s481 GUINNESS-0 — a zero / non-alcoholic variant the user did not ask for must not win a line that names only the brand
 * (`a pint of guinness` -> "Guinness 0", 75 kcal a pint on deploy 70). Panels are real OffFood per-100 g rows (read 2026-12-05)
 * unless marked LABEL (built from the product's printed label, no corpus row).
 */
function cand(partial: Partial<RerankCandidate> & { id: string; name: string }): RerankCandidate {
    return { score: 0.5, source: 'openfoodfacts', ...partial };
}
const per100 = (kcal: number, protein: number, carbs: number, fat: number) => ({ kcal, protein, carbs, fat, per100g: true as const });
const guinness0 = cand({ id: 'off_5000213025420', name: 'Guinness 0', brandName: 'Guinness', score: 0.95, nutrition: per100(15.9, 0.23, 3.86, 0) });
const guinnessZero = cand({ id: 'off_6034000106701', name: 'Guinness Zero', brandName: 'Guinness', score: 0.9, nutrition: per100(17, 0.3, 3.8, 0) });
const naStout = cand({ id: 'off_5000213029237', name: 'Guinness Draught Alcohol Free Stout', brandName: 'Guinness', score: 0.9,
    nutrition: per100(17, 0.3, 3.8, 0) });
// Macro-derived panel (35 kcal = 4 x 8.75 carbs): it reads as an NA panel, and it is the real stout.
const draught = cand({ id: 'off_0083820123609', name: 'Draught Stout', brandName: 'Guinness', score: 0.6, nutrition: per100(35, 0.25, 8.75, 0) });
const gravy = cand({ id: 'off_5032457718257', name: 'Guinness Gravy', brandName: 'Guinness', score: 0.5, nutrition: per100(117, 2.7, 24, 0.8) });
const coronaCero = cand({ id: 'off_5410228313861', name: 'Corona Cero', brandName: 'Corona', score: 0.85, nutrition: per100(16.97, 0.18, 3.94, 0) });
// LABEL: Corona Extra, 148 kcal / 1.2 g protein / 13.9 g carbs per 355 ml.
const coronaExtra = cand({ id: 'off_label_corona_extra', name: 'Corona Extra', brandName: 'Corona', score: 0.84, nutrition: per100(41.7, 0.34, 3.92, 0) });

describe('nonAlcoholicDrinkReason on a line with no drink word', () => {
    it('flags a marked NA twin of the brand the user typed (Guinness 0, Guinness Zero, Alcohol Free Stout)', () => {
        expect(nonAlcoholicDrinkReason('guinness', 'Guinness 0', 'Guinness', guinness0.nutrition, 'a pint of guinness'))
            .toBe('rank:unsaid_zero_variant_of_named_brand_name_and_panel');
        expect(nonAlcoholicDrinkReason('guinness', 'Guinness Zero', 'Guinness', guinnessZero.nutrition, '2 pints of guinness'))
            .toBe('rank:unsaid_zero_variant_of_named_brand_name_and_panel');
        expect(nonAlcoholicDrinkReason('guinness', naStout.name, 'Guinness', naStout.nutrition, 'a pint of guinness'))
            .toBe('rank:unsaid_zero_variant_of_named_brand_name');
        expect(nonAlcoholicDrinkReason('a corona', coronaCero.name, 'Corona', coronaCero.nutrition, 'a corona')).not.toBeNull();
    });
    it('never demotes an UNMARKED record here, even with an NA-looking panel (macro-derived Draught Stout)', () => {
        expect(nonAlcoholicDrinkReason('guinness', 'Draught Stout', 'Guinness', draught.nutrition, 'a pint of guinness')).toBeNull();
    });
    it('needs the NA panel too (Fage total 0% is a fat claim at 55 kcal)', () => {
        expect(nonAlcoholicDrinkReason('fage greek yogurt', 'Fage total 0% Greek yogurt', 'Fage', per100(54.97, 10.3, 3, 0), 'fage greek yogurt')).toBeNull();
    });
    it('needs the user to have typed the brand (coke -> Coke Zero [Coca Cola] stays)', () => {
        expect(nonAlcoholicDrinkReason('coke', 'Coke Zero', 'Coca Cola', per100(0, 0, 0, 0), 'a can of coke')).toBeNull();
    });
    it('is silent when the line itself asks for the variant', () => {
        for (const [q, raw] of [['guinness 0', 'a guinness 0'], ['guinness zero', 'a pint of guinness zero'], ['non alcoholic guinness', 'a non alcoholic guinness'],
            ['corona cero', 'a corona cero'], ['diet guinness', 'a diet guinness']]) {
            expect(nonAlcoholicDrinkReason(q, 'Guinness 0', 'Guinness', guinness0.nutrition, raw)).toBeNull();
        }
    });
    it('is silent on a food line that names the brand (guinness bbq sauce)', () => {
        expect(nonAlcoholicDrinkReason('guinness bbq sauce', 'Guinness 0', 'Guinness', guinness0.nutrition, 'guinness bbq sauce')).toBeNull();
    });
    it('sorts a soft-drink zero twin of a typed brand too (Diego 2026-12-05: an unsaid zero must not win)', () => {
        expect(nonAlcoholicDrinkReason('gatorade cool blue', 'Gatorade Zero Cool Blue', 'Gatorade', per100(2.78, 0, 0.56, 0), 'gatorade cool blue')).not.toBeNull();
        expect(nonAlcoholicDrinkReason('gatorade cool blue', 'Cool Blue', 'Gatorade', per100(22.22, 0, 6.11, 0), 'gatorade cool blue')).toBeNull();
    });
    it('reads pilsner as a drink HEAD (a can of pilsner -> Pilsner (Nonalcoholic) [Al\'s])', () => {
        expect(nonAlcoholicDrinkReason('pilsner', 'Pilsner (Nonalcoholic)', 'Al’s', per100(15.2, 0.28, 3.66, 0), 'a can of pilsner'))
            .toBe('rank:non_alcoholic_for_alcohol_query_name');
    });
});

describe('simpleRerank with the named-brand zero partition', () => {
    // Confidence is NOT asserted (as in the AL-a file): whether a demoted pool clears MIN_RERANK_CONFIDENCE is the live pool's question.
    it('a pint of guinness: the three NA twins sort below the stout', () => {
        const r = simpleRerank('guinness', [guinness0, guinnessZero, naStout, draught, gravy], undefined, 'a pint of guinness');
        expect(r.sortedCandidates[0].id).toBe('off_0083820123609');
        expect(r.rerankPool.filter((p) => p.plausibilityFloorHit).map((p) => p.foodId).sort())
            .toEqual(['off_5000213025420', 'off_5000213029237', 'off_6034000106701']);
    });
    it('a corona: Corona Cero sorts below Corona Extra', () => {
        const r = simpleRerank('a corona', [coronaCero, coronaExtra], undefined, 'a corona');
        expect(r.sortedCandidates[0].id).toBe('off_label_corona_extra');
        expect(r.rerankPool.find((p) => p.foodId === 'off_5410228313861')?.plausibilityFloorHit).toBe(true);
    });
    it('control: a guinness 0 line keeps Guinness 0', () => {
        const r = simpleRerank('guinness 0', [guinness0, draught], undefined, 'a guinness 0');
        expect(r.sortedCandidates[0].id).toBe('off_5000213025420');
    });
    it('an all-zero brand pool is a no-op (floor-hits are sorted, never dropped)', () => {
        const a = cand({ id: 'off_0848819070025', name: 'Mango Passion Fruit White Claw Zero', brandName: 'White Claw', score: 0.6, nutrition: per100(2.82, 0, 0.56, 0) });
        const b = cand({ id: 'off_0063598580305', name: 'Zero Proof Mango Passion Fruit', brandName: 'White Claw', score: 0.5, nutrition: per100(2.94, 0, 0.59, 0) });
        const on = simpleRerank('white claw mango', [a, b], undefined, 'white claw mango');
        expect(on.rerankPool.filter((p) => p.plausibilityFloorHit)).toHaveLength(2);
        process.env.RANK_PLAUSIBILITY_PARTITION = '0';
        try {
            const off = simpleRerank('white claw mango', [a, b], undefined, 'white claw mango');
            expect(on.sortedCandidates.map((c) => c.id)).toEqual(off.sortedCandidates.map((c) => c.id));
        } finally {
            delete process.env.RANK_PLAUSIBILITY_PARTITION;
        }
    });
});
