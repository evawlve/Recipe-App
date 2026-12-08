/**
 * s483 SEASON-DROP-ES: a Spanish seasoning part (`chile y limon`, `con tajin`, `y sal`) is dropped from a line that names a
 * food. The item lists below are the live deploy-80 segmentations (after splitSpanishCon) of the s483 seat-es7 probe lines.
 */

import { dropSeasoningParts, isSeasoningPart, SEASONING_PHRASES } from '../seasoning-part-drop';
import { splitSpanishCon } from '../spanish-con-split';

type It = { rawText: string; brand: string; mealType: string; normalizedForm: string };
const it = (rawText: string, brand = ''): It => ({ rawText, brand, mealType: 'snacks', normalizedForm: '' });
const texts = (items: It[]) => items.map(i => i.rawText);
const run = (line: string, parts: string[]) => texts(dropSeasoningParts(line, parts.map(p => it(p))).items);

describe('isSeasoningPart', () => {
  test.each([
    'chile y limon', 'chile y limón', 'con chile', 'y limon', 'limon y sal', 'con tajin', 'con tajín', 'sal', 'limon',
    'sal y pimienta', 'chile en polvo', 'con chile piquin', 'Chile Y Limón', 'limon, sal y chile', 'con valentina',
    'salsa valentina', 'cebolla y cilantro', 'con cilantro y cebolla', 'canela', 'oregano', 'especias', 'e limon',
  ])('a seasoning part: %s', (t) => {
    expect(isSeasoningPart(t)).toBe(true);
  });

  test.each([
    'un limon', 'una pizca de sal', 'salsa', 'con salsa', 'crema', 'con crema', 'chamoy', 'con chamoy', 'hielo', 'todo',
    'con todo', 'cebolla', 'chiles', 'un chile relleno', 'chile relleno', 'chile verde', 'en chile verde', 'chile con queso',
    'limonada', 'salt', 'lime', 'chili', 'with lime', 'y', 'con', '', 'mango', 'chile y mango', 'sal de mar', 'miel',
    'mayonesa', 'con mayonesa', 'queso', 'azucar', 'con azúcar', 'mantequilla', 'aceite', 'limones', 'dos limones', 'un chile',
  ])('not a seasoning part: %s', (t) => {
    expect(isSeasoningPart(t)).toBe(false);
  });

  test('every listed phrase is lowercase, accent-free and a seasoning part on its own', () => {
    for (const p of SEASONING_PHRASES) {
      expect(p).toBe(p.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());
      expect(isSeasoningPart(p)).toBe(true);
    }
  });
});

describe('dropSeasoningParts: the live segmentations (deploy 80), plus a `y`-only line', () => {
  test.each([
    ['jicama con chile y limon', ['jicama', 'chile y limon'], ['jicama']],
    ['mango con chile y limon', ['mango', 'chile y limon'], ['mango']],
    ['sandia con chile y limon', ['chile y limon', 'sandia'], ['sandia']],
    ['un elote con chile y limon', ['un elote', 'con chile', 'y limon'], ['un elote']],
    ['una naranja con chile', ['una naranja', 'con chile'], ['una naranja']],
    ['pepino con limon y sal', ['pepino', 'limon y sal'], ['pepino']],
    ['un mango con tajin', ['un mango', 'con tajin'], ['un mango']],
    ['tres tacos de asada con limon', ['limon', 'tres tacos de asada'], ['tres tacos de asada']],
    ['un caldo de pollo con limon', ['un caldo de pollo', 'limon'], ['un caldo de pollo']],
    ['una cerveza con limon y sal', ['sal', 'limon', 'una cerveza'], ['una cerveza']],
    ['papitas con chile y limon', ['chile y limon', 'papitas'], ['papitas']],
    ['cacahuates con chile y limon', ['chile y limon', 'cacahuates'], ['cacahuates']],
    ['un pepino con chile', ['con chile', 'un pepino'], ['un pepino']],
    ['unos pepinos con limon', ['con limon', 'unos pepinos'], ['unos pepinos']],
    ['una cerveza y limon', ['una cerveza', 'limon'], ['una cerveza']],
    ['pepino con chile y limon', ['pepino con chile', 'limon'], ['pepino con chile']],
    ['fruta con chile y limon', ['fruta con chile', 'limon'], ['fruta con chile']],
  ])('%s', (line, parts, after) => {
    expect(run(line, parts)).toEqual(after);
  });

  test.each([
    ['pepinos con limon', ['pepinos con limon']],
    ['mango con chile', ['mango con chile']],
    ['pescado con limon', ['pescado con limon']],
    ['pollo con limon', ['pollo con limon']],
    ['chile y limon', ['chile y limon']],
    ['sal y limon', ['sal', 'limon']],
    ['una nievecita de limon', ['una nievecita de limon']],
    ['un limon y una naranja', ['un limon', 'una naranja']],
    ['tacos con salsa', ['tacos', 'salsa']],
    ['un mango con chamoy', ['un mango', 'con chamoy']],
    ['una coca con hielo', ['una coca', 'con hielo']],
    ['tacos con todo', ['tacos', 'todo']],
    // English lines read the English list (s483 SEASON-DROP-EN, seasoning-part-drop-en.test.ts), never the Spanish one.
    ['tacos and chile', ['tacos', 'chile']],
    ['fries with salt and pepper', ['fries', 'sal']],
    // s483 refute-es7: a kept dish name's word is the dish, however the segmenter cut it.
    ['chile con carne y arroz', ['chile', 'carne', 'arroz']],
    ['chile con carne', ['chile', 'con carne']],
    ['chile con queso y totopos', ['chile', 'queso', 'totopos']],
    ['nachos with chile con queso', ['nachos', 'chile', 'queso']],
    // a word the user never typed (a segmenter rewrite) is never dropped; a counted seasoning is a food.
    ['jicama con chilito y limon', ['jicama', 'chile y limon']],
    ['jicama con dos limones', ['jicama', 'dos limones']],
    ['jicama y un limon', ['jicama', 'un limon']],
  ])('kept as it is: %s', (line, parts) => {
    expect(run(line, parts)).toEqual(parts);
  });

  test.each([
    ['chile con carne y limon', ['chile con carne', 'limon'], ['chile con carne']],
    ['elote con chile, limon, mayonesa y queso', ['elote', 'chile', 'limon', 'mayonesa', 'queso'], ['elote', 'mayonesa', 'queso']],
    ['tequila, sal y limon', ['tequila', 'sal', 'limon'], ['tequila']],
    ['jícama con chile y limón', ['jícama', 'chile y limón'], ['jícama']],
  ])('a kept dish name elsewhere, a mixed list, accents: %s', (line, parts, after) => {
    expect(run(line, parts)).toEqual(after);
  });

  test('a branded part is kept (the brand names a product)', () => {
    expect(texts(dropSeasoningParts('papitas con tajin', [it('papitas'), it('tajin', 'Tajin')]).items)).toEqual(['papitas', 'tajin']);
  });

  test('reports each drop with its index and text; untouched items are the same objects', () => {
    const items = [it('sal'), it('limon'), it('una cerveza')];
    const r = dropSeasoningParts('una cerveza con limon y sal', items);
    expect(r.drops).toEqual([{ index: 0, rawText: 'sal' }, { index: 1, rawText: 'limon' }]);
    expect(r.items[0]).toBe(items[2]);
  });

  test('no Spanish joiner in the line: nothing is read, the same array comes back', () => {
    const items = [it('jicama'), it('chile')];
    const r = dropSeasoningParts('jicama, chile', items);
    expect(r.items).toBe(items);
    expect(r.drops).toEqual([]);
  });

  test('never mutates its input', () => {
    const items = [it('mango'), it('chile y limon')];
    const copy = JSON.parse(JSON.stringify(items));
    dropSeasoningParts('mango con chile y limon', items);
    expect(items).toEqual(copy);
  });
});

describe('after splitSpanishCon (the route order)', () => {
  const both = (line: string) => texts(dropSeasoningParts(line, splitSpanishCon([it(line)]).items).items);

  test('the con split cuts a seasoning LIST off its food; the drop removes it', () => {
    expect(texts(splitSpanishCon([it('jicama con chile y limon')]).items)).toEqual(['jicama', 'chile y limon']);
    expect(both('jicama con chile y limon')).toEqual(['jicama']);
    expect(both('mango con chile y limón')).toEqual(['mango']);
  });

  test('a single listed seasoning stays attached by the con split, and the drop leaves it', () => {
    expect(both('pepinos con limon')).toEqual(['pepinos con limon']);
    expect(both('mango con chile')).toEqual(['mango con chile']);
  });

  test('a real second food still splits and stays', () => {
    expect(both('huevos con chorizo')).toEqual(['huevos', 'chorizo']);
    expect(both('arroz con frijoles')).toEqual(['arroz con frijoles']);
  });
});
