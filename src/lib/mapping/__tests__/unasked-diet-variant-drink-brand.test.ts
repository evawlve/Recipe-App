import { simpleRerank, type RerankCandidate } from '../simple-rerank';
import { nonAlcoholicDrinkReason, unsaidDietDrinkReason } from '../macro-plausibility';

/**
 * s481 UNSAID-DIET — a diet / light / sugar-free variant of a DRINK brand the user typed must not win when the line says none of those
 * words (`ocean spray cran-grape` -> a diet record of the brand on deploy 70). Panels are real OffFood per-100 g rows (read 2026-12-05)
 * unless marked LABEL (built from the product's printed label, no corpus row) or BOUNDARY (a made-up panel at a threshold).
 */
function cand(partial: Partial<RerankCandidate> & { id: string; name: string }): RerankCandidate {
    return { score: 0.5, source: 'openfoodfacts', ...partial };
}
const per100 = (kcal: number, protein: number, carbs: number, fat: number) => ({ kcal, protein, carbs, fat, per100g: true as const });
const osDiet = cand({ id: 'off_0031200001580', name: 'Ocean spray, cran-grape, diet grape cranberry juice drink', brandName: 'Ocean Spray', score: 0.9,
    nutrition: per100(3, 0, 1.02, 0) });
const osRegular = cand({ id: 'off_0031200220035', name: 'Juice Drink, Cran-Grape', brandName: 'Ocean Spray', score: 0.6, nutrition: per100(41.67, 0, 11.67, 0) });
const osLight = cand({ id: 'off_0031200343277', name: 'Light Cranberry & Concord Grape Juice', brandName: 'Ocean Spray Cranberries  Inc.', score: 0.8,
    nutrition: per100(8.67, 0, 2.17, 0) });
const osDietCran = { name: 'Diet cranberry juice drink', brand: 'Ocean Spray', nu: per100(3.2, 0, 0.8, 0) }; // off_0031200018809
// Rerank fixtures: a diet record with the top retrieval score; LABEL "Diet Cran-Grape Juice" (Ocean Spray's printed label, 5 kcal / 240 ml).
const rrDiet = cand({ id: 'label_os_diet_cran_grape', name: 'Diet Cran-Grape Juice', brandName: 'Ocean Spray', score: 1, nutrition: per100(3, 0, 1, 0) });
const rrLight = { ...osLight, score: 1 };
const rrRegular = { ...osRegular, score: 0.3 };
const welchs = cand({ id: 'label_welchs_grape', name: "Welch's Grape Juice", brandName: "Welch's", score: 0.3, nutrition: per100(60, 0, 15, 0) });
// LABEL: Coca-Cola Sin Azúcar / Zevia / Propel / Red Bull Sugarfree / Coors Light / Mike's Light / Torani, 0-29 kcal per 100 ml.
const cocaSin = { name: 'Coca-Cola Sin Azúcar', brand: 'Coca-Cola', nu: per100(0.2, 0, 0, 0) };
const zero = per100(0, 0, 0, 0);

describe('unsaidDietDrinkReason: a typed drink brand, a marker the line did not say', () => {
    it('flags a diet / light record of the brand the user typed (ocean spray cran-grape)', () => {
        expect(unsaidDietDrinkReason('ocean spray cran-grape', osDiet.name, 'Ocean Spray', osDiet.nutrition, 'ocean spray cran-grape'))
            .toBe('rank:unsaid_diet_variant_of_named_drink_brand_kcal_3');
        expect(unsaidDietDrinkReason('ocean spray cran-grape', osLight.name, osLight.brandName, osLight.nutrition, 'ocean spray cran-grape')).not.toBeNull();
        expect(unsaidDietDrinkReason('ocean spray cran-grape', osRegular.name, 'Ocean Spray', osRegular.nutrition, 'ocean spray cran-grape')).toBeNull();
    });
    it('reaches a juice line that the GUINNESS-0 path exempts (the juice trap)', () => {
        expect(unsaidDietDrinkReason('ocean spray cranberry juice', osDietCran.name, osDietCran.brand, osDietCran.nu, 'ocean spray cranberry juice')).not.toBeNull();
        expect(nonAlcoholicDrinkReason('ocean spray cranberry juice', osDietCran.name, osDietCran.brand, osDietCran.nu, 'ocean spray cranberry juice')).toBeNull();
    });
    it('reads zero sugar, sugarfree and the Spanish sin azúcar on the record', () => {
        expect(unsaidDietDrinkReason('dr pepper', 'Dr. Pepper Blackberry Zero Sugar', 'Dr. Pepper/Seven Up', per100(0.85, 0, 0.17, 0), 'dr pepper')).not.toBeNull();
        expect(unsaidDietDrinkReason('red bull', 'Red Bull Sugarfree', 'Red Bull', per100(3, 0, 0, 0), 'a red bull')).not.toBeNull();
        expect(unsaidDietDrinkReason('una coca cola', cocaSin.name, cocaSin.brand, cocaSin.nu, 'una coca cola')).not.toBeNull();
    });
    it('is silent when the line says the marker (diet coke, coke zero, sprite zero, sugar free red bull, dieta, light, sin azúcar, monster ultra, pepsi max)', () => {
        for (const [q, raw, n] of [['diet coke', 'a diet coke', 'Diet Coke'], ['coke zero', 'a coke zero', 'Coke Zero Sugar'], ['sprite zero', 'a sprite zero', 'Sprite Zero'],
            ['sugar free red bull', 'a sugar free red bull', 'Red Bull Sugarfree'], ['red bull sugarfree', 'red bull sugarfree', 'Red Bull Zero'],
            ['coca cola', 'una coca cola de dieta', cocaSin.name], ['coca cola light', 'una coca cola light', cocaSin.name],
            ['coca cola sin azucar', 'una coca cola sin azúcar', 'Coca-Cola Light']]) {
            expect(unsaidDietDrinkReason(q, n, q.includes('sprite') ? 'Sprite' : q.includes('red bull') ? 'Red Bull' : 'Coca-Cola', zero, raw)).toBeNull();
        }
        // ultra / max name a zero-sugar product line (off_0070847029427; LABEL Pepsi Max Zero Sugar).
        expect(unsaidDietDrinkReason('monster ultra', 'Monster Energy Ultra, Peachy Keen, Sugar Free', 'Monster Energy', per100(2.11, 0, 0.63, 0), 'a monster ultra')).toBeNull();
        expect(unsaidDietDrinkReason('monster', 'Monster Energy Ultra, Peachy Keen, Sugar Free', 'Monster Energy', per100(2.11, 0, 0.63, 0), 'a monster')).not.toBeNull();
        expect(unsaidDietDrinkReason('pepsi max', 'Pepsi Max Zero Sugar', 'Pepsi', zero, 'a pepsi max')).toBeNull();
    });
    it('GUINNESS-0\'s no-drink-word path is silent when the line says sugar free (red bull sugarfree keeps Red Bull Zero), never on a light beer (a corona light)', () => {
        expect(nonAlcoholicDrinkReason('red bull sugarfree', 'Red Bull Zero', 'Red Bull', zero, 'red bull sugarfree')).toBeNull();
        expect(nonAlcoholicDrinkReason('sugar free red bull', 'Red Bull Zero', 'Red Bull', zero, 'a sugar free red bull')).toBeNull();
        expect(nonAlcoholicDrinkReason('red bull', 'Red Bull Zero', 'Red Bull', zero, 'a red bull')).not.toBeNull();
        // off_5410228313861: `light` names the beer, so the alcohol-free Cero stays floored.
        expect(nonAlcoholicDrinkReason('corona light', 'Corona Cero', 'Corona', per100(16.97, 0.18, 3.94, 0), 'a corona light')).not.toBeNull();
    });
    it('is silent when the brand name carries the marker (crystal light, bud light, miller lite, light beer)', () => {
        expect(unsaidDietDrinkReason('crystal light', 'Crystal Light Lemonade Drink', 'Crystal Light', per100(2, 0, 0.5, 0), 'crystal light lemonade')).toBeNull();
        expect(unsaidDietDrinkReason('bud light', 'Bud Light', 'Anheuser-Busch', per100(29, 0.25, 2.6, 0), 'a bud light')).toBeNull();
        expect(unsaidDietDrinkReason('miller lite', 'Miller Lite', 'Miller', per100(27, 0.2, 0.9, 0), 'a miller lite')).toBeNull();
        expect(unsaidDietDrinkReason('light beer', 'Light Beer', null, per100(29, 0.25, 1.6, 0), 'a light beer')).toBeNull();
    });
    it('keeps an alcoholic light drink (its alcohol share is over 5 kcal) and a BOUNDARY panel over 35 kcal', () => {
        expect(unsaidDietDrinkReason("mike's hard lemonade", "Mike's Light Hard Lemonade", "Mike's", per100(28.2, 0, 2.5, 0), "a mike's hard lemonade")).toBeNull();
        expect(unsaidDietDrinkReason("mike's hard lemonade", "Mike's Light Lemonade", "Mike's", per100(10, 0, 2.5, 0), "a mike's hard lemonade")).not.toBeNull();
        expect(unsaidDietDrinkReason('ocean spray cran-grape', 'Light Cran-Grape Juice Drink', 'Ocean Spray', per100(36, 0, 9, 0), 'ocean spray cran-grape')).toBeNull();
        expect(unsaidDietDrinkReason('ocean spray cran-grape', 'Light Cran-Grape Juice Drink', 'Ocean Spray', per100(35, 0, 8.75, 0), 'ocean spray cran-grape')).not.toBeNull();
    });
    it('no food rule: light tuna, light popcorn, light soup, a no-drink-word powder (liquid iv), a sugar-free syrup, fruit cocktail', () => {
        expect(unsaidDietDrinkReason('starkist tuna', 'Starkist Chink Light Tuna', 'Starkist', per100(82.4, 18.8, 0, 0.59), 'starkist tuna')).toBeNull();
        expect(unsaidDietDrinkReason('orville redenbacher butter popcorn', 'Orville Redenbacher Light Butter Popcorn', 'Orville Redenbacher', per100(160, 3, 20, 7),
            'orville redenbacher butter popcorn')).toBeNull();
        expect(unsaidDietDrinkReason('progresso chicken noodle soup', 'Light Progresso Chicken Noodle Soup', 'Progresso', per100(24.6, 2, 3.5, 0.3),
            'progresso chicken noodle soup')).toBeNull();
        expect(unsaidDietDrinkReason('liquid iv lemon lime', 'Sugar Free Lemon Lime', 'Liquid IV', per100(20, 0, 5, 0), 'liquid iv lemon lime')).toBeNull();
        expect(unsaidDietDrinkReason('torani lemonade', 'Torani Sugar Free Lemonade Syrup', 'Torani', zero, 'torani lemonade')).toBeNull();
        // BOUNDARY: a canned fruit cocktail named zero sugar (OFF holds two light ones at 20.8 and 24.5 kcal).
        expect(unsaidDietDrinkReason('del monte fruit cocktail', 'Fruit Cocktail Zero Sugar', 'Del Monte', per100(28, 0.4, 7, 0), 'del monte fruit cocktail')).toBeNull();
    });
    it('needs the user to have typed the brand (a glass of cranberry juice keeps any brand)', () => {
        expect(unsaidDietDrinkReason('cranberry juice', osDietCran.name, osDietCran.brand, osDietCran.nu, 'a glass of cranberry juice')).toBeNull();
    });
});

describe('simpleRerank with the unsaid-diet partition', () => {
    // Confidence is NOT asserted (as in the AL-a and GUINNESS-0 files): whether a demoted pool clears MIN_RERANK_CONFIDENCE is the live pool's question.
    it('ocean spray cran-grape: the diet and light records sort below the regular Cran-Grape', () => {
        const r = simpleRerank('ocean spray cran-grape', [rrDiet, rrLight, rrRegular, welchs], undefined, 'ocean spray cran-grape');
        expect(r.sortedCandidates[0].id).toBe('off_0031200220035');
        expect(r.rerankPool.filter((p) => p.plausibilityFloorHit).map((p) => p.foodId).sort()).toEqual(['label_os_diet_cran_grape', 'off_0031200343277']);
    });
    it('control: ocean spray diet cran-grape keeps the diet record', () => {
        const r = simpleRerank('ocean spray diet cran-grape', [rrDiet, rrRegular], undefined, 'ocean spray diet cran-grape');
        expect(r.sortedCandidates[0].id).toBe('label_os_diet_cran_grape');
    });
    it('a diet-only brand keeps its order (zevia cola, propel grape: no unflagged record of the brand in the pool)', () => {
        const zevia = cand({ id: 'label_zevia_cola', name: 'Zevia Cola Zero Sugar', brandName: 'Zevia', nutrition: zero });
        const zevia2 = cand({ id: 'label_zevia_cola_2', name: 'Zevia Zero Calorie Soda Cola', brandName: 'Zevia', nutrition: zero });
        const coke = cand({ id: 'off_5449000051547', name: 'Coca-Cola Original Taste', brandName: 'Coca Cola', nutrition: per100(42, 0, 10.6, 0) });
        expect(simpleRerank('zevia cola', [zevia, zevia2, coke], undefined, 'zevia cola').sortedCandidates[0].id).toBe('label_zevia_cola');
        const propel = cand({ id: 'label_propel_grape', name: 'Propel Grape Zero Sugar', brandName: 'Propel', nutrition: zero });
        const grape = cand({ id: 'label_grape_drink', name: 'Grape Sports Drink', brandName: 'Gatorade', nutrition: per100(25, 0, 6, 0) });
        expect(simpleRerank('propel grape', [propel, grape], undefined, 'propel grape').sortedCandidates[0].id).toBe('label_propel_grape');
    });
    it('the brand\'s other record must be a non-floor one (an alcohol-free twin of the brand does not count)', () => {
        // BOUNDARY: a "0%" twin of the typed brand is a GUINNESS-0 floor-hit, so it cannot stand in for the regular product.
        const twin = cand({ id: 'label_os_zero_pct', name: 'Ocean Spray Cran-Grape 0%', brandName: 'Ocean Spray', score: 0.1, nutrition: per100(3, 0, 0.7, 0) });
        const r = simpleRerank('ocean spray cran-grape', [rrDiet, twin, welchs], undefined, 'ocean spray cran-grape');
        expect(r.sortedCandidates[0].id).toBe('label_os_diet_cran_grape');
    });
    it('is off with RANK_PLAUSIBILITY_PARTITION="0"', () => {
        process.env.RANK_PLAUSIBILITY_PARTITION = '0';
        try {
            const r = simpleRerank('ocean spray cran-grape', [rrDiet, rrRegular], undefined, 'ocean spray cran-grape');
            expect(r.sortedCandidates[0].id).toBe('label_os_diet_cran_grape');
        } finally {
            delete process.env.RANK_PLAUSIBILITY_PARTITION;
        }
    });
});
