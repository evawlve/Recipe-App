/**
 * s483 SEASON-DROP-EN: the English twin of SEASON-DROP-ES. An English seasoning part (`chili and lime`, `with tajin`, `salt`,
 * `pepper`) cut off a line that names a food is dropped. The item lists below are the live deploy-80 segmentations of the
 * s483 seat-es9 probe lines (warm, nosave), after splitSpanishCon().
 */

import { dropSeasoningParts, ENGLISH_SEASONING_PHRASES, isSeasoningPart } from '../seasoning-part-drop';
import { splitSpanishCon } from '../spanish-con-split';

type It = { rawText: string; brand: string; mealType: string; normalizedForm: string };
const it = (rawText: string, brand = ''): It => ({ rawText, brand, mealType: 'snacks', normalizedForm: '' });
const texts = (items: It[]) => items.map(i => i.rawText);
const run = (line: string, parts: string[]) => texts(dropSeasoningParts(line, splitSpanishCon(parts.map(p => it(p))).items).items);
const words = (line: string) => line.toLowerCase().split(/[^a-z]+/).filter(Boolean);

describe('isSeasoningPart, English', () => {
  test.each([
    ['salt', 'fries with salt'], ['sea salt', 'avocado with sea salt'], ['black pepper', 'eggs with black pepper'],
    ['lime', 'tacos with lime'], ['with lime', 'a beer with lime'], ['lemon', 'salmon with lemon'], ['and lime', 'x and lime'],
    ['tajin', 'mango with tajin'], ['tajín', 'mango with tajín'], ['hot sauce', 'eggs with hot sauce'], ['w/ hot sauce', 'eggs w/ hot sauce'],
    ['cinnamon', 'oatmeal with cinnamon'], ['chili powder', 'mango with chili powder'], ['red pepper flakes', 'pizza with red pepper flakes'],
    ['lime and salt', 'beer with lime and salt'], ['salt and pepper', 'eggs with salt and pepper'], ['salt & pepper', 'eggs with salt & pepper'],
    ['chili and lime', 'jicama with chili and lime'], ['chili lime', 'mango with chili lime'], ['lime and chili', 'mango with lime and chili'],
    ['chili', 'jicama with chili and lime'], ['pepper', 'eggs with salt and pepper'], ['cilantro', 'tacos with onion and cilantro'],
  ])('a seasoning part: %s (in %s)', (t, line) => {
    expect(isSeasoningPart(t, true, words(line))).toBe(true);
  });

  test.each([
    ['chili', 'hot dog with chili'], ['chili', 'fries with chili and cheese'], ['chili', 'a burger with chili and onions'],
    ['pepper', 'sausage and pepper hero'], ['pepper', 'chicken with pepper'], ['pepper', 'lemon pepper chicken'],
    ['peppers', 'steak with peppers and onions'], ['a lime', 'a beer and a lime'], ['a pinch of salt', 'eggs and a pinch of salt'],
    ['a squeeze of lime', 'rice and a squeeze of lime'], ['mustard', 'hot dog with mustard'], ['salsa', 'tacos with salsa'],
    ['honey', 'tea with honey'], ['butter', 'corn with butter'], ['lemon butter', 'salmon with lemon butter'], ['sriracha', 'pho with sriracha'],
    ['cinnamon sugar', 'toast with cinnamon sugar'], ['chile', 'tacos and chile'], ['limon', 'fish and limon'], ['sal', 'fries and sal'],
    ['with', 'x with'], ['', 'x with'],
    // s483 refute-es9: `with` attaches a garnish to a dish, so a context word never looks across it.
    ['chili', 'cornbread and chili with lime'], ['chili with lime', 'rice and chili with lime'], ['chili', 'chili with salt'],
  ])('not a seasoning part: %s (in %s)', (t, line) => {
    expect(isSeasoningPart(t, true, words(line))).toBe(false);
  });

  test('the Spanish default never reads the English list', () => {
    for (const t of ['salt', 'lime', 'lemon', 'with lime', 'hot sauce', 'cinnamon']) expect(isSeasoningPart(t)).toBe(false);
  });

  test('every listed English phrase is lowercase, accent-free and a seasoning part on its own', () => {
    for (const p of ENGLISH_SEASONING_PHRASES) {
      expect(p).toBe(p.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());
      expect(isSeasoningPart(p, true, words(p))).toBe(true);
    }
  });
});

describe('dropSeasoningParts, English: the live segmentations (deploy 80)', () => {
  test.each([
    ['jicama with chili and lime', ['jicama', 'chili', 'lime'], ['jicama']],
    ['cucumber with chili and lime', ['cucumber', 'chili', 'lime'], ['cucumber']],
    ['corn with chili and lime', ['corn', 'chili', 'lime'], ['corn']],
    ['mango with tajin', ['mango', 'tajin'], ['mango']],
    ['watermelon with tajin', ['watermelon', 'tajin'], ['watermelon']],
    ['eggs with salt and pepper', ['eggs', 'salt', 'pepper'], ['eggs']],
    ['two eggs with salt and pepper', ['two eggs', 'salt', 'pepper'], ['two eggs']],
    ['avocado toast with salt and pepper', ['avocado toast', 'salt', 'pepper'], ['avocado toast']],
    ['avocado with salt', ['avocado', 'salt'], ['avocado']],
    ['chicken breast with lemon', ['chicken breast', 'lemon'], ['chicken breast']],
    ['tacos with lime', ['tacos', 'lime'], ['tacos']],
    ['a beer with lime', ['a beer', 'with lime'], ['a beer']],
    ['popcorn with salt', ['popcorn', 'salt'], ['popcorn']],
    ['scrambled eggs with hot sauce', ['scrambled eggs', 'hot sauce'], ['scrambled eggs']],
    ['oatmeal with cinnamon', ['oatmeal', 'cinnamon'], ['oatmeal']],
    ['iced tea with lemon', ['iced tea', 'lemon'], ['iced tea']],
  ])('drops the seasoning part: %s', (line, parts, after) => {
    expect(run(line, parts)).toEqual(after);
  });

  test.each([
    ['pineapple with chili', ['pineapple', 'chili']],
    ['hot dog with chili', ['hot dog', 'chili']],
    ['two eggs and a pinch of salt', ['two eggs', 'a pinch of salt']],
    ['rice and a squeeze of lime', ['rice', 'a squeeze of lime']],
    ['eggs w/ hot sauce', ['eggs w/ hot sauce']],
    ['lemon pepper chicken', ['lemon pepper chicken']],
  ])('kept as the segmenter returned it: %s', (line, parts) => {
    expect(run(line, parts)).toEqual(parts);
  });
});

describe('dropSeasoningParts, English traps (seat-es9 adversary cut shapes)', () => {
  test.each([
    // `chili` is the dish unless a listed seasoning stands next to it; `pepper` is the vegetable unless `salt` does.
    ['fries with chili and cheese', ['fries', 'chili', 'cheese']],
    ['burger with chili and onions', ['burger', 'chili and onions']],
    ['sausage and pepper hero', ['sausage', 'pepper hero']],
    ['sausage and pepper hero', ['sausage', 'pepper']],
    ['chicken with pepper', ['chicken', 'pepper']],
    ['steak with peppers and onions', ['steak', 'peppers', 'onions']],
    // a line LED by a seasoning word is a name: the seasoning drops only after the line's first food.
    ['salt and vinegar chips', ['salt', 'vinegar chips']],
    ['salt and pepper shrimp', ['salt', 'pepper shrimp']],
    ['chili lime peanuts', ['chili lime', 'peanuts']],
    ['lemon and herb chicken', ['lemon', 'herb chicken']],
    ['cinnamon and raisin bagel', ['cinnamon', 'raisin bagel']],
    // a counted or measured seasoning is a food the user counted; a line of seasonings alone is left as it is.
    ['a beer and a lime', ['a beer', 'a lime']],
    ['salt and pepper', ['salt', 'pepper']],
    // a word the user never typed (a segmenter rewrite) is never dropped; the Spanish list is not read on an English line.
    ['jicama with chile', ['jicama', 'lime']],
    ['tacos and chile', ['tacos', 'chile']],
  ])('kept: %s -> %p', (line, parts) => {
    expect(run(line, parts)).toEqual(parts);
  });

  test.each([
    // s483 refute-es9: a dish name goes on past the cut (the next item starts with pepper / vinegar / lime / lemon / chili).
    ['rice and salt and pepper shrimp', ['rice', 'salt', 'pepper shrimp']],
    ['a sandwich and salt and vinegar chips', ['a sandwich', 'salt', 'vinegar chips']],
    ['chicken, cilantro and lime rice', ['chicken', 'cilantro', 'lime rice']],
    ['fries with salt and vinegar', ['fries', 'salt', 'vinegar']],
    // the live whole-item cut: `chili with lime` is the dish.
    ['cornbread and chili with lime', ['cornbread', 'chili with lime']],
  ])('kept, a dish name or a dish: %s -> %p', (line, parts) => {
    expect(run(line, parts)).toEqual(parts);
  });

  test('a branded part is a product, never a seasoning', () => {
    const items = [it('tacos'), it('hot sauce', 'valentina')];
    expect(texts(dropSeasoningParts('tacos with hot sauce', items).items)).toEqual(['tacos', 'hot sauce']);
  });

  test.each([
    ['turkey chili with lime and cilantro', ['turkey chili', 'lime and cilantro'], ['turkey chili']],
    ['fajitas with peppers and lime', ['fajitas', 'peppers', 'lime'], ['fajitas', 'peppers']],
    ['tea with lemon and honey', ['tea', 'lemon', 'honey'], ['tea', 'honey']],
    ['margarita with salt and lime', ['margarita', 'salt and lime'], ['margarita']],
    ['corn on the cob with butter and salt', ['corn on the cob', 'butter', 'salt'], ['corn on the cob', 'butter']],
    ['salt and vinegar chips and a soda', ['salt and vinegar chips', 'a soda'], ['salt and vinegar chips', 'a soda']],
    // s483 refute-es9 live cuts (deploy 80, warm nosave): `chili WITH lime` is the dish and its lime; `chili AND lime` the seasoning.
    ['rice and chili with lime', ['rice', 'chili', 'lime'], ['rice', 'chili']],
    ['chili with lime', ['chili', 'lime'], ['chili']],
    ['chili with lime and sour cream', ['chili', 'lime', 'sour cream'], ['chili', 'sour cream']],
    ['nachos with chili and lime', ['nachos', 'chili', 'lime'], ['nachos']],
    ['tequila with lime and salt', ['tequila', 'lime', 'salt'], ['tequila']],
  ])('a mixed list keeps every food: %s', (line, parts, after) => {
    expect(run(line, parts)).toEqual(after);
  });

  test('a Spanish line keeps the Spanish rule and never reads the English list', () => {
    expect(run('jicama con chile y limon', ['jicama', 'chile y limon'])).toEqual(['jicama']);
    expect(run('tacos y salt', ['tacos', 'salt'])).toEqual(['tacos', 'salt']);
  });

  test('reports each English drop with its index and text; untouched items are the same objects', () => {
    const items = [it('eggs'), it('salt'), it('pepper')];
    const r = dropSeasoningParts('eggs with salt and pepper', items);
    expect(r.drops).toEqual([{ index: 1, rawText: 'salt' }, { index: 2, rawText: 'pepper' }]);
    expect(r.items[0]).toBe(items[0]);
  });
});
