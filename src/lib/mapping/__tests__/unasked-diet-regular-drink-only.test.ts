import { simpleRerank, type RerankCandidate } from '../simple-rerank';
import { isRegularDrinkRecord } from '../macro-plausibility';

/**
 * s481 GUARD-DRINK-SHAPE — the UNSAID-DIET pool guard counts a record of the typed brand only when it is a REGULAR DRINK: no diet-family
 * marker and no exempt word on its name, a drink word on its name or brand, and a per-100 g panel (when it has one) of at most 150 kcal.
 * Before, any unflagged record of the brand counted, so a food, a powder or a frozen concentrate of the brand let the diet drink sort below it.
 * Panels are real OffFood per-100 g rows (read 2026-12-06) unless marked LABEL (a printed-label name, no corpus row) or BOUNDARY (made up at a threshold).
 */
function cand(partial: Partial<RerankCandidate> & { id: string; name: string }): RerankCandidate {
    return { score: 0.5, source: 'openfoodfacts', ...partial };
}
const per100 = (kcal: number, protein: number, carbs: number, fat: number) => ({ kcal, protein, carbs, fat, per100g: true as const });
const floorIds = (r: ReturnType<typeof simpleRerank>) => r.rerankPool.filter((p) => p.plausibilityFloorHit).map((p) => p.foodId).sort();

const mmZero = cand({ id: 'off_0025000121180', name: 'Minute Maid Lemonade Zero Sugar', brandName: 'Minute Maid', score: 0.9, nutrition: per100(2, 0.04, 0.4, 0) });
const mmConcentrate = cand({ id: 'off_0025000024092', name: 'Raspberry lemonade frozen concentrate fruit drink', brandName: 'Minute Maid', score: 0.6,
    nutrition: per100(183, 0, 48.33, 0) });
const osDiet = cand({ id: 'off_0031200018809', name: 'Diet cranberry juice drink', brandName: 'Ocean Spray', score: 0.9, nutrition: per100(3.2, 0, 0.8, 0) });
const craisins = cand({ id: 'off_0031200001504', name: 'Craisins', brandName: 'Ocean Spray', score: 0.6, nutrition: per100(325, 0, 82.5, 0) });
const gZero = cand({ id: 'off_0052000042337', name: 'Gatorade Zero (fruit punch)', brandName: 'Gatorade', score: 0.9, nutrition: per100(1.21, 0, 0.24, 0) });
const gPods = cand({ id: 'off_0052000049602', name: 'gatorade pods, fruit punch', brandName: 'Gatorade', score: 0.6, nutrition: per100(210.53, 0, 55.26, 0) });
const osCgDiet = cand({ id: 'off_0031200001580', name: 'Ocean spray, cran-grape, diet grape cranberry juice drink', brandName: 'Ocean Spray', score: 0.9,
    nutrition: per100(3, 0, 1.02, 0) });
const osCgRegular = cand({ id: 'off_0031200220035', name: 'Juice Drink, Cran-Grape', brandName: 'Ocean Spray', score: 0.6, nutrition: per100(41.67, 0, 11.67, 0) });
const dpZero = cand({ id: 'off_0078000040579', name: 'Dr. Pepper Blackberry Zero Sugar', brandName: 'Dr. Pepper/Seven Up', score: 0.9, nutrition: per100(0.85, 0, 0.17, 0) });
const dpBlackberry = cand({ id: 'off_0078000040586', name: 'Blackberry', brandName: 'Dr Pepper', score: 0.6, nutrition: per100(42.3, 0, 11.34, 0) });
const baZero = cand({ id: 'off_0810113831367', name: 'Bodyarmor Fruit Punch Zero Sugar', brandName: 'BodyArmor', score: 0.9, nutrition: per100(2.42, 0, 0.6, 0) });
const baRegular = cand({ id: 'off_0858176002133', name: 'Fruit Punch SuperDrink', brandName: 'BODYARMOR', score: 0.6, nutrition: per100(25.37, 0, 5.92, 0) });
const sonicDiet = cand({ id: 'off_517473249936597690', name: 'Sonic, Diet Cherry Limeade, Medium', brandName: 'Sonic', score: 0.9, nutrition: per100(12, 0, 3, 0) });
// LABEL: a made-up restaurant limeade with no per-100 g panel (the guard reads such a record by its words alone).
const sonicNoPanel = cand({ id: 'label_sonic_cherry_limeade', name: 'Cherry Limeade, Medium', brandName: 'Sonic', score: 0.6 });

describe('isRegularDrinkRecord: the records that may stand in for the plain product', () => {
    it('counts a regular drink of the brand, by a drink word on its name or on its brand', () => {
        expect(isRegularDrinkRecord('Juice Drink, Cran-Grape', 'Ocean Spray', per100(41.67, 0, 11.67, 0))).toBe(true);
        expect(isRegularDrinkRecord('Fruit Punch SuperDrink', 'BODYARMOR', per100(25.37, 0, 5.92, 0))).toBe(true);
        expect(isRegularDrinkRecord('Blackberry', 'Dr Pepper', per100(42.3, 0, 11.34, 0))).toBe(true);
    });
    it('reads a record with no per-100 g panel by its words alone (a restaurant limeade)', () => {
        expect(isRegularDrinkRecord('Cherry Limeade, Medium', 'Sonic', null)).toBe(true);
        expect(isRegularDrinkRecord('Cheeseburger', 'Sonic', null)).toBe(false);
    });
    it('never counts a food or a dry product of the brand (Craisins, fruit snacks, pods, a frozen concentrate, a powder, a pudding)', () => {
        expect(isRegularDrinkRecord('Craisins', 'Ocean Spray', per100(325, 0, 82.5, 0))).toBe(false);
        expect(isRegularDrinkRecord('Arizona Arnold Palmer Half & Half Fruit Snacks', 'Arizona', per100(314, 3.92, 78.4, 0))).toBe(false);
        expect(isRegularDrinkRecord('gatorade pods, fruit punch', 'Gatorade', per100(210.53, 0, 55.26, 0))).toBe(false);
        expect(isRegularDrinkRecord('Raspberry lemonade frozen concentrate fruit drink', 'Minute Maid', per100(183, 0, 48.33, 0))).toBe(false);
        expect(isRegularDrinkRecord('Fitness Powder', 'Propel', per100(388.89, 2.27, 30.68, 22.73))).toBe(false);
        expect(isRegularDrinkRecord('Protein Pudding, Chocolate', 'Propel', per100(86.67, 11.33, 6, 1.67))).toBe(false);
    });
    it('never counts another diet-family record, and the panel ceiling is 150 kcal (BOUNDARY)', () => {
        expect(isRegularDrinkRecord('Minute Maid Lemonade Zero Sugar', 'Minute Maid', null)).toBe(false);
        expect(isRegularDrinkRecord('Lemonade', 'Minute Maid', per100(150, 0, 37.5, 0))).toBe(true);
        expect(isRegularDrinkRecord('Lemonade', 'Minute Maid', per100(150.1, 0, 37.5, 0))).toBe(false);
    });
});

describe('simpleRerank: only a regular drink of the typed brand lets the unsaid-diet record sort below', () => {
    it('minute maid lemonade: a frozen concentrate of the brand no longer wins the line over the zero-sugar lemonade', () => {
        const r = simpleRerank('minute maid lemonade', [mmZero, mmConcentrate], undefined, 'minute maid lemonade');
        expect(floorIds(r)).toEqual([]);
        expect(r.sortedCandidates[0].id).toBe('off_0025000121180');
    });
    it('a food or pods of the brand do not demote the diet drink (ocean spray cranberry juice + Craisins, gatorade fruit punch + pods)', () => {
        expect(floorIds(simpleRerank('ocean spray cranberry juice', [osDiet, craisins], undefined, 'ocean spray cranberry juice'))).toEqual([]);
        expect(floorIds(simpleRerank('gatorade fruit punch', [gZero, gPods], undefined, 'gatorade fruit punch'))).toEqual([]);
    });
    it('UNSAID-DIET moves still hold: cran-grape, dr pepper (brand word), bodyarmor fruit punch', () => {
        const cg = simpleRerank('ocean spray cran-grape', [osCgDiet, osCgRegular], undefined, 'ocean spray cran-grape');
        expect(floorIds(cg)).toEqual(['off_0031200001580']);
        expect(cg.sortedCandidates[0].id).toBe('off_0031200220035');
        const dp = simpleRerank('dr pepper', [dpZero, dpBlackberry], undefined, 'dr pepper');
        expect(floorIds(dp)).toEqual(['off_0078000040579']);
        expect(dp.sortedCandidates[0].id).toBe('off_0078000040586');
        const ba = simpleRerank('bodyarmor fruit punch', [baZero, baRegular], undefined, 'bodyarmor fruit punch');
        expect(floorIds(ba)).toEqual(['off_0810113831367']);
        expect(ba.sortedCandidates[0].id).toBe('off_0858176002133');
    });
    it('a regular drink with no per-100 g panel still counts (sonic medium cherry limeade)', () => {
        const r = simpleRerank('sonic medium cherry limeade', [sonicDiet, sonicNoPanel], undefined, 'sonic medium cherry limeade');
        expect(floorIds(r)).toEqual(['off_517473249936597690']);
        expect(r.sortedCandidates[0].id).toBe('label_sonic_cherry_limeade');
    });
    it('the regular drink must be a non-floor one (an alcohol-free 0% drink of the brand does not count)', () => {
        // BOUNDARY: a "0%" juice drink of the typed brand is a GUINNESS-0 floor-hit, so it cannot stand in for the regular product.
        const twin = cand({ id: 'label_os_cg_zero_pct', name: 'Cran-Grape Juice Drink 0%', brandName: 'Ocean Spray', score: 0.1, nutrition: per100(3, 0, 0.7, 0) });
        const r = simpleRerank('ocean spray cran-grape', [osCgDiet, twin], undefined, 'ocean spray cran-grape');
        expect(floorIds(r)).toEqual(['label_os_cg_zero_pct']);
        expect(r.sortedCandidates[0].id).toBe('off_0031200001580');
    });
});
