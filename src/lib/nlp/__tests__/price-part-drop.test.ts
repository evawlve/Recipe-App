/**
 * price-part-drop.ts - s490 PRICE-ITEM: a price cut off as its own item is dropped; a size, a count, a food with its price
 * and a line of prices alone are kept. Items are invented; no record is read.
 */

import { dropPriceParts, isPriceOnly } from '../price-part-drop';

const it = (rawText: string, normalizedForm = rawText) => ({ rawText, mealType: 'snacks' as const, brand: '', normalizedForm });

describe('isPriceOnly', () => {
    test.each([
        '20 pesos', '35 pesos', '1 peso', '20 PESOS', '20pesos', 'de 20 pesos', 'por 15 pesos', 'de a 10 pesos', 'y 20 pesos',
        'son 40 pesos', '$20', '$ 20', 'de $35', 'por $15', '$20 pesos', '20 mxn', '25.50 pesos', '25,50 pesos', '20 pesos.',
        '20 pesos!', '  20 pesos  ', '12 pesos cada uno', '12 pesos c/u', '$12 cada una',
    ])('a price alone: %s', text => {
        expect(isPriceOnly(text)).toBe(true);
    });

    test.each([
        '600', '2 litros', 'una coca de 600', 'una coca de 2 litros', 'tacos de 20 pesos', '20 pesos de tacos', 'una coca',
        'pesos', 'de pesos', '20', 'dos tacos', 'un refresco de 15 pesos', 'coffee $5', '$5 coffee', '20 pesos y una coca',
        '123456 pesos', 'cada uno', '',
    ])('not a price alone: %s', text => {
        expect(isPriceOnly(text)).toBe(false);
    });
});

// s490 PRICE-WORDS: money words, number words, a thousands group, lead and trailing words, a trailing `,` / `?`.
describe('isPriceOnly - price words (s490 PRICE-WORDS)', () => {
    test.each([
        '20 pesitos', '20 varos', '20 baros', 'cincuenta varos', 'veinticinco pesitos', 'veinte pesos', 'Veinte Pesos', 'treinta pesos',
        'treinta y cinco pesos', 'treinta y un pesos', 'cien pesos', 'doscientos pesos', 'mil pesos', 'de veinte pesos', 'son treinta pesos',
        '2,000 pesos', '2.000 pesos', 'unos 20 pesos', 'unos veinte pesos', 'con 20 pesos', 'con 20 varos', 'en total 50 pesos',
        '20 pesos en total', '20 pesos,', '20 pesos?',
    ])('a price alone: %s', text => {
        expect(isPriceOnly(text)).toBe(true);
    });

    test.each([
        '20 tacos', 'veinte tacos', 'tacos de 20 pesos', 'tacos de veinte pesos', '2 pesos de queso', 'dos pesos de queso',
        'veinte pesos de tacos', 'una coca de 20 pesitos', 'un taco de 20 varos', 'veinte', 'mil', 'pesitos', 'varos', 'un peso',
        'unos tacos', 'con queso', 'en total', 'total', 'peso pluma', '20 pesos, 30 pesos', 'tres tortillas',
    ])('not a price alone: %s', text => {
        expect(isPriceOnly(text)).toBe(false);
    });

    test('a number-word price cut off beside a food is dropped; the food is kept', () => {
        const coca = it('una coca de 600');
        expect(dropPriceParts([coca, it('veinte pesos')]).items).toEqual([coca]);
    });
});

describe('dropPriceParts', () => {
    test('the measured split: `una coca de 600` + `20 pesos` keeps the coca alone', () => {
        const coca = it('una coca de 600', 'coca de 600');
        const r = dropPriceParts([coca, it('20 pesos')]);
        expect(r.items).toEqual([coca]);
        expect(r.items[0]).toBe(coca);
        expect(r.drops).toEqual([{ index: 1, rawText: '20 pesos' }]);
    });

    test('the segmenter form is never read: a price item named like a food is still dropped', () => {
        const coca = it('una coca de 2 litros');
        const r = dropPriceParts([coca, it('35 pesos', 'grilled meat')]);
        expect(r.items).toEqual([coca]);
    });

    test('a price between two foods drops alone; the order of the foods is kept', () => {
        const a = it('dos tacos');
        const b = it('una coca');
        expect(dropPriceParts([a, it('de 40 pesos'), b]).items).toEqual([a, b]);
    });

    test('no price item, or prices alone: the same array comes back with no drop', () => {
        const foods = [it('tacos de 20 pesos'), it('una coca')];
        expect(dropPriceParts(foods)).toEqual({ items: foods, drops: [] });
        expect(dropPriceParts(foods).items).toBe(foods);
        const prices = [it('20 pesos'), it('30 pesos')];
        expect(dropPriceParts(prices).items).toBe(prices);
        expect(dropPriceParts([it('20 pesos')]).drops).toEqual([]);
        expect(dropPriceParts([]).drops).toEqual([]);
    });

    test('the input is never mutated', () => {
        const input = [it('una coca de 600'), it('20 pesos')];
        const copy = JSON.parse(JSON.stringify(input));
        dropPriceParts(input);
        expect(input).toEqual(copy);
    });
});
