/**
 * s483 ES14 — the pure predicates of serving/package-one-item.ts (package_label_whole_item). The buildOffResult()
 * cases live in build-off-result-label-piece-estimate.test.ts, beside rung (E).
 */
import {
    oneItemFromPackageLabel, packageLabelAsksOneItem, packageOneItemSeedGrams, recordPartUnnamed,
    PACKAGE_ONE_ITEM_MIN_LABEL_GRAMS, PACKAGE_ONE_ITEM_MIN_ITEMS, PACKAGE_ONE_ITEM_SEEDS,
} from '../serving/package-one-item';

const base = {
    qty: 1, foodId: 'off_9120018531462', labelGrams: 4009, labelDescription: '4009.0g',
    packageQuantityUnit: null, labelIsOneWholeUnit: false, recordName: 'Hamburger', line: 'una hamburguesa',
};

describe('packageLabelAsksOneItem', () => {
    it('constants', () => {
        expect(PACKAGE_ONE_ITEM_MIN_LABEL_GRAMS).toBe(1000);
        expect(PACKAGE_ONE_ITEM_MIN_ITEMS).toBe(5);
    });
    it('asks for a count of 1 or more only', () => {
        expect(packageLabelAsksOneItem(base)).toBe(true);
        expect(packageLabelAsksOneItem({ ...base, qty: 1.99 })).toBe(true);
        expect(packageLabelAsksOneItem({ ...base, qty: 2 })).toBe(true);
        expect(packageLabelAsksOneItem({ ...base, qty: 12 })).toBe(true);
        expect(packageLabelAsksOneItem({ ...base, qty: 0.99 })).toBe(false);
        expect(packageLabelAsksOneItem({ ...base, qty: 0.5 })).toBe(false);
        expect(packageLabelAsksOneItem({ ...base, qty: NaN })).toBe(false);
        expect(packageLabelAsksOneItem({ ...base, qty: Infinity })).toBe(false);
    });
    it('asks from 1,000 g up', () => {
        expect(packageLabelAsksOneItem({ ...base, labelGrams: 1000 })).toBe(true);
        expect(packageLabelAsksOneItem({ ...base, labelGrams: 999.9 })).toBe(false);
        expect(packageLabelAsksOneItem({ ...base, labelGrams: null })).toBe(false);
    });
    it('asks on a real GTIN OFF id only', () => {
        expect(packageLabelAsksOneItem({ ...base, foodId: 'off_1234567890123' })).toBe(true);
        expect(packageLabelAsksOneItem({ ...base, foodId: 'off_12345678901234' })).toBe(false);
        expect(packageLabelAsksOneItem({ ...base, foodId: 'fdc_171705' })).toBe(false);
    });
    it('never asks on a volume or a one-unit label', () => {
        for (const d of ['1182.94mL', '1 serving (1000 ml)', '64 fl oz', '2 l', '1 liter']) {
            expect(packageLabelAsksOneItem({ ...base, labelDescription: d })).toBe(false);
        }
        expect(packageLabelAsksOneItem({ ...base, packageQuantityUnit: 'ml' })).toBe(false);
        expect(packageLabelAsksOneItem({ ...base, packageQuantityUnit: 'ML' })).toBe(false);
        expect(packageLabelAsksOneItem({ ...base, labelIsOneWholeUnit: true })).toBe(false);
        expect(packageLabelAsksOneItem({ ...base, labelDescription: '1 portion (1046 g)' })).toBe(true);
    });
    it('never asks on a part record the line does not name', () => {
        const thighs = { ...base, recordName: 'Boneless skinless Chicken thighs' };
        expect(packageLabelAsksOneItem({ ...thighs, line: 'un pollo' })).toBe(false);
        expect(packageLabelAsksOneItem({ ...thighs, line: 'a rotisserie chicken' })).toBe(false);
        expect(packageLabelAsksOneItem({ ...thighs, line: '1 chicken thigh' })).toBe(true);
        expect(packageLabelAsksOneItem({ ...base, recordName: 'Organic Chicken Breast', line: '1 chicken breast' })).toBe(true);
    });
});

describe('recordPartUnnamed', () => {
    it('reads every animal part, singular or plural, case-insensitive', () => {
        for (const [name, line] of [
            ['Chicken Wings', '1 chicken'], ['Non breaded chicken wings', 'un pollo'], ['Chicken Tenderloins', '1 chicken'],
            ['split chicken breast', '1 chicken'], ['Drumsticks', 'un pollo'], ['Turkey Leg', 'un pavo'],
            ['Salmon Fillets', '1 salmon'], ['Pork Chops', '1 pork'], ['Beef Steak', '1 beef'], ['Pork Loin', '1 pork'],
            ['Baby Back Ribs', '1 pork'], ['Chicken Nuggets', '1 chicken'], ['Chicken Strips', '1 chicken'],
            ['Veal Cutlets', '1 veal'], ['Fish Filet', '1 fish'], ['Chicken Tenders', '1 chicken'],
        ]) {
            expect(recordPartUnnamed(name, line)).toBe(true);
        }
    });
    it('is false when the line names the part, or the record names none', () => {
        expect(recordPartUnnamed('Chicken Wings', '1 chicken wing')).toBe(false);
        expect(recordPartUnnamed('Chicken Breast', '1 CHICKEN BREASTS')).toBe(false);
        expect(recordPartUnnamed('Hamburger', 'una hamburguesa')).toBe(false);
        expect(recordPartUnnamed('Young Whole Chicken', '1 pollo')).toBe(false);
        expect(recordPartUnnamed(null, 'un pollo')).toBe(false);
    });
});

describe('packageOneItemSeedGrams', () => {
    it('reads the whole name only: the local table, then the count-seed table by exact key or alias', () => {
        expect(PACKAGE_ONE_ITEM_SEEDS.get('hamburger')).toBe(113);
        expect(packageOneItemSeedGrams('Hamburger')).toBe(113);
        expect(packageOneItemSeedGrams('  HAMBURGERS ')).toBe(113);
        expect(packageOneItemSeedGrams('Hamburguesa')).toBe(113);
        expect(packageOneItemSeedGrams('Hamburguésas')).toBe(113);
        expect(packageOneItemSeedGrams('Peach')).toBe(150);
        expect(packageOneItemSeedGrams('peaches')).toBe(150);
        expect(packageOneItemSeedGrams('Chicken Breast')).toBe(174);
    });
    it('never matches a word inside a longer name', () => {
        for (const n of ['Sweet Action, Ice Cream, Vegan Colorado Peach', 'Turkey Breast', 'Organic Peach', 'Cheeseburger',
            'Hamburger Buns', 'Hamburger Helper', 'Beef Hamburger Patties', 'Watermelon', 'Cake', '', null, undefined]) {
            expect([n, packageOneItemSeedGrams(n)]).toEqual([n, null]);
        }
    });
});

describe('oneItemFromPackageLabel', () => {
    it('takes a whole of at least 20 g only when the label holds at least 5', () => {
        expect(oneItemFromPackageLabel(120, 4009)).toBe(120);
        expect(oneItemFromPackageLabel(600, 3000)).toBe(600);
        expect(oneItemFromPackageLabel(600.1, 3000)).toBeNull();
        expect(oneItemFromPackageLabel(20, 4009)).toBe(20);
        expect(oneItemFromPackageLabel(19.9, 4009)).toBeNull();
        expect(oneItemFromPackageLabel(0, 4009)).toBeNull();
        expect(oneItemFromPackageLabel(null, 4009)).toBeNull();
        expect(oneItemFromPackageLabel(NaN, 4009)).toBeNull();
    });
});
