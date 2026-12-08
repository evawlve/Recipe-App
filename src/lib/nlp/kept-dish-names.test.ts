import { KEPT_DISH_NAMES, maskKeptDishNames } from './kept-dish-names';

describe('maskKeptDishNames', () => {
  it.each([
    ['arroz con pollo', 'arroz_con_pollo'],
    ['un café con leche', 'un café_con_leche'],
    ['CAFÉ CON LECHE', 'CAFÉ_CON_LECHE'],
    ['arroz  con   pollo', 'arroz_con_pollo'],
  ])('masks %s', (input, expected) => {
    expect(maskKeptDishNames(input)).toBe(expected);
  });

  it.each([
    'arroz con pollos', 'xarroz con pollo', 'pan con mantequilla', 'huevos con jamón', 'conch fritters', 'arroz con\npollo',
  ])('leaves %j unchanged', (input) => {
    expect(maskKeptDishNames(input)).toBe(input);
  });

  // s483 CON-DIM: a listed Spanish diminutive stands for its base word (foldSpanishDiminutives()), on a Spanish line only.
  it.each([
    ['un cafecito con leche', 'un cafecito_con_leche'],
    ['una lechita con chocolate', 'una lechita_con_chocolate'],
    ['un arrocito con pollo', 'un arrocito_con_pollo'],
    ['unas fresitas con crema', 'unas fresitas_con_crema'],
    ['cafecito con leche', 'cafecito_con_leche'],
    ['una tacita de lechita con chocolate', 'una tacita de lechita_con_chocolate'],
    ['un cafecito con leche caliente', 'un cafecito_con_leche caliente'],
    ['Un CAFECITO  con   leche', 'Un CAFECITO_con_leche'],
  ])('masks the diminutive %s', (input, expected) => {
    expect(maskKeptDishNames(input)).toBe(expected);
  });

  it.each([
    'lechita con chocolate', 'una lechita con fresa', 'unos huevitos con chorizo', 'un cafecito', 'un cafecito con\nleche',
    'una lechita con chocolates', 'un pancito con mantequilla', 'a cafecito with milk',
  ])('leaves the diminutive line %j unchanged', (input) => {
    expect(maskKeptDishNames(input)).toBe(input);
  });

  it('keeps the length of a single-spaced line (spanish-con-split maps offsets back)', () => {
    for (const t of ['un cafecito con leche', 'una tacita de lechita con chocolate', 'arroz con pollo', 'un cafecito con leche y pan']) {
      expect(maskKeptDishNames(t)).toHaveLength(t.length);
    }
  });

  it('every kept entry is lowercase ascii words and contains a con|y joiner', () => {
    for (const name of KEPT_DISH_NAMES) {
      expect(name).toMatch(/^[a-z ]+$/);
      expect(name).toMatch(/\b(con|y)\b/);
    }
  });
});
