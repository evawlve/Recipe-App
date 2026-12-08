import { CON_KEEP_WHOLE, splitSpanishCon } from '../spanish-con-split';
import { KEPT_DISH_NAMES } from '../kept-dish-names';

type It = { rawText: string; mealType: string; brand: string; normalizedForm: string };
const it_ = (rawText: string, normalizedForm = rawText, brand = ''): It => ({ rawText, mealType: 'breakfast', brand, normalizedForm });
const texts = (items: It[]): string[] => splitSpanishCon(items).items.map(i => i.rawText);

describe('splitSpanishCon: two foods (Diego 2026-12-01)', () => {
  it.each([
    ['huevos con chorizo', ['huevos', 'chorizo']],
    ['pan con mantequilla', ['pan', 'mantequilla']],
    ['huevos con jamon', ['huevos', 'jamon']],
    ['huevos con jamón', ['huevos', 'jamón']],
    ['cereal con leche', ['cereal', 'leche']],
    ['papas con huevo', ['papas', 'huevo']],
    ['dos huevos con chorizo', ['dos huevos', 'chorizo']],
    ['pan con dos cucharadas de mantequilla', ['pan', 'dos cucharadas de mantequilla']],
    ['una ensalada pequeña con aguacate', ['una ensalada pequeña', 'aguacate']],
    ['pollo con arroz', ['pollo', 'arroz']],
    ['Huevos CON Chorizo', ['Huevos', 'Chorizo']],
    ['pan  con   mantequilla', ['pan', 'mantequilla']],
    ['pan con mantequilla con mermelada', ['pan', 'mantequilla', 'mermelada']],
    ['arroz con pollo con frijoles', ['arroz con pollo', 'frijoles']],
  ])('%s -> %j', (raw, parts) => {
    expect(texts([it_(raw)])).toEqual(parts);
  });

  it('parts keep mealType and brand, and carry normalizedForm ""', () => {
    const { items, splits } = splitSpanishCon([it_('huevos con chorizo', 'huevos con chorizo')]);
    expect(items).toEqual([
      { rawText: 'huevos', mealType: 'breakfast', brand: '', normalizedForm: '' },
      { rawText: 'chorizo', mealType: 'breakfast', brand: '', normalizedForm: '' },
    ]);
    expect(splits).toEqual([{ index: 0, rawText: 'huevos con chorizo', parts: ['huevos', 'chorizo'] }]);
  });

  it('splits in place among other items', () => {
    expect(texts([it_('cafe'), it_('pan con mantequilla'), it_('un jugo')])).toEqual(['cafe', 'pan', 'mantequilla', 'un jugo']);
  });
});

describe('splitSpanishCon: kept whole', () => {
  it.each([...KEPT_DISH_NAMES, ...CON_KEEP_WHOLE])('kept name %s', (name) => {
    const items = [it_(name)];
    const out = splitSpanishCon(items);
    expect(out.items[0]).toBe(items[0]);
    expect(out.splits).toEqual([]);
  });

  it.each([
    'una taza de arroz con pollo', 'un café con leche', 'un vaso de leche con chocolate', 'una hamburguesa doble con queso',
    'un cuarto de libra con queso', 'una barra de chocolate con leche', 'galletas con chispas de chocolate', 'un plato de arroz con frijoles',
    'huevos con sal', 'agua con hielo', 'café con canela', 'té con limón', 'huevos con sal y pimienta',
    'un licuado hecho con platano', 'tacos preparados con carne', 'con refresco', 'pan con', 'conchas', 'pan concha', 'chili con carne',
    'tacos con todo', 'dos tacos de pollo con cebolla y cilantro', 'chiles rellenos con queso', 'mona de pascua bañada con huevo sorpresa',
    'pan cubierto con chocolate', 'un burrito que hice con arroz', 'un vaso de agua con azúcar', 'pollo con mole',
    // s485 SPLIT-EXTRA: the con part is inside the dish (the 2026-12-08 home-week audit lines first)
    'una taza de avena con leche', 'media taza de avena con leche', 'dos tazas de avena con leche', 'un tazón de avena con leche',
    'un plato de avena con leche', 'una avena con leche', 'una avena con leche y una manzana', 'atole con leche', 'un atole con leche',
    'un vaso de atole con leche', 'dos atoles con leche', 'un burrito de frijoles con queso', 'dos burritos de frijoles con queso',
    'un burrito de frijol con queso', 'dos burritos de frijol con queso', 'Un Burrito De Frijoles Con Queso', 'un atole con leche de almendra',
  ])('%s', (raw) => {
    const items = [it_(raw)];
    const out = splitSpanishCon(items);
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toBe(items[0]);
  });

  // s483 CON-DIM: a listed diminutive counts as its base word inside a kept name, on a Spanish line.
  it.each([
    'un cafecito con leche', 'una lechita con chocolate', 'un arrocito con frijolitos', 'una aguita con miel', 'cafecito con leche',
    'una tacita de lechita con chocolate', 'unas fresitas con crema',
  ])('diminutive kept whole: %s', (raw) => {
    const items = [it_(raw)];
    const out = splitSpanishCon(items);
    expect(out.items[0]).toBe(items[0]);
    expect(out.splits).toEqual([]);
  });

  it.each([
    ['unos huevitos con chorizo', ['unos huevitos', 'chorizo']],
    ['una lechita con fresa', ['una lechita', 'fresa']],
    ['lechita con chocolate', ['lechita', 'chocolate']],
    ['un cafecito con leche con pan', ['un cafecito con leche', 'pan']],
    // the fast-path list is masked FIRST: an overlap with CON_KEEP_WHOLE (`chocolate con leche`) keeps the fast-path name
    ['una lechita con chocolate con lechita', ['una lechita con chocolate', 'lechita']],
  ])('diminutive still split: %s -> %j', (raw, parts) => {
    expect(texts([it_(raw)])).toEqual(parts);
  });

  // s485 SPLIT-EXTRA: still two foods, each measured or a longer name the list must not reach (the module comment)
  it.each([
    ['avena con leche', ['avena', 'leche']],
    ['dos galletas de avena con leche', ['dos galletas de avena', 'leche']],
    ['un licuado de avena con leche', ['un licuado de avena', 'leche']],
    ['avena con platano', ['avena', 'platano']],
    ['dos quesadillas de harina con queso', ['dos quesadillas de harina', 'queso']],
    ['quesadillas con queso', ['quesadillas', 'queso']],
    ['una taza de nescafe con leche', ['una taza de nescafe', 'leche']],
    ['gelatina de fresa con leche', ['gelatina de fresa', 'leche']],
    ['un burrito de pollo con queso', ['un burrito de pollo', 'queso']],
    ['frijoles con queso', ['frijoles', 'queso']],
    ['un tamal con atole', ['un tamal', 'atole']],
  ])('s485 SPLIT-EXTRA still split: %s -> %j', (raw, parts) => {
    expect(texts([it_(raw)])).toEqual(parts);
  });

  it('a branded item is never split', () => {
    const items = [it_('nachos con queso', 'nachos con queso', 'taco bell')];
    expect(splitSpanishCon(items).items[0]).toBe(items[0]);
  });

  it('a part another item already carries leaves the host as it is (the segmenter echo)', () => {
    const items = [it_('un pozole rojo con dos tostadas', 'pozole rojo'), it_('dos tostadas')];
    const out = splitSpanishCon(items);
    expect(out.items).toHaveLength(2);
    expect(out.items[0]).toBe(items[0]);
    expect(out.splits).toEqual([]);
  });

  it('never mutates its input', () => {
    const items = [it_('huevos con chorizo')];
    const copy = JSON.parse(JSON.stringify(items));
    splitSpanishCon(items);
    expect(items).toEqual(copy);
  });

  it('every CON_KEEP_WHOLE entry is lowercase ascii, has a con joiner, and is not already in KEPT_DISH_NAMES', () => {
    for (const name of CON_KEEP_WHOLE) {
      expect(name).toMatch(/^[a-z ]+$/);
      expect(name).toMatch(/\bcon\b/);
      expect(KEPT_DISH_NAMES).not.toContain(name);
    }
  });
});
