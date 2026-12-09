/**
 * s485 BRAND-WORD: on a Spanish line, `fritos` right after a Spanish food noun is the adjective (fried), not the chip
 * brand. Live on deploy 80, `2 huevos fritos` billed a chip record for two eggs because detectBrandInQuery() read
 * `fritos` as a brand and every later stage targeted it. English lines, and `fritos` in noun position, keep the brand.
 */
import { detectBrandInQuery, isBrandedIngredient } from '../brand-detector';

const brandOf = (line: string) => detectBrandInQuery(line).matchedBrand?.toLowerCase() ?? null;

describe('s485 BRAND-WORD: `fritos` after a Spanish food noun on a Spanish line is not a brand', () => {
    it.each([
        '2 huevos fritos con tortilla',
        '2 huevos fritos',
        'dos huevos fritos',
        'huevos fritos',
        'tres huevos fritos con frijoles',
        'platanos fritos',
        'dos plátanos fritos',
        'platanos fritos con crema',
        'unos huevitos fritos',
        '2 huevitos fritos',
        '3 huevitos fritos',
        'huevitos fritos',
        'un par de huevitos fritos',
        '2 huevitos fritos con tortilla',
        'un plato de pescado fritos',
    ])('%s -> no brand', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
        expect(isBrandedIngredient(line)).toBe(false);
    });

    it.each([
        ['2 huevos fritos con tortillas mission', 'mission'],
        ['huevos fritos con pan bimbo', 'bimbo'],
        ['platanos fritos con leche lala', 'lala'],
    ])('%s -> the other brand on the line is still found (%s)', (line, brand) => {
        expect(brandOf(line)).toBe(brand);
    });
});

describe('s485 BRAND-WORD: the brand is kept everywhere else', () => {
    it.each([
        'fritos',
        '1 bag fritos',
        'fritos corn chips',
        'fritos scoops',
        'fritos honey barbecue',
        'chili cheese fritos',
        'eggs and fritos',
        '2 eggs with fritos',
        'chocolate fritos',
        'mango fritos',
        'una bolsa de fritos',
        'una bolsa de fritos y un jugo',
        'fritos con huevo',
        'unos fritos',
        'dos fritos',
        'huevos y fritos',
        'huevitos y fritos',
        '2 bags of fritos',
        'fritos de chile',
    ])('%s -> fritos', (line) => {
        expect(brandOf(line)).toBe('fritos');
        expect(isBrandedIngredient(line)).toBe(true);
    });

    it.each([
        ['mole poblano con arroz', 'poblano'],
        ['tomate roma', 'roma'],
        ['siete huevos', 'siete'],
        ['pollo en chipotle', 'chipotle'],
    ])('%s -> %s (not in the list: each bills the named food today, or is a number row of its own)', (line, brand) => {
        expect(brandOf(line)).toBe(brand);
    });
});
