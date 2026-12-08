import { defaultParts } from '../lib/nutritionix';
import type { NixLink, NixModifier } from '../lib/nutritionix';
import { fdaRound } from '../lib/fda-round';
import { decodeEntities, panelOf, slugify } from '../lib/text';
import { PANEL_FIELDS } from '../../../src/lib/chains/snapshot';

// s483 MENUS-PRIVATE R3-ii: the per-chain adapter suites leave the public repo (their copies run in the private arm), and
// with them the only public tests of three shared helpers. Re-pinned here on INVENTED input: no chain's page, name or number.
// Each case fails on a named change to the helper (seat-menus4's R3-ii mutation kit: x02, x15, n01-n12; refute-menus4's y04, y10, y14, y22).

const nut = (o: Record<string, number | null> = {}): Record<string, number | null> => ({
  calories: 120.5, totalFat: 4.44, saturatedFat: 1.11, transFat: 0, cholesterol: 3.2, sodium: 141.7,
  totalCarb: 15.55, fiber: 1.25, sugars: 2.5, protein: 6.66, servingWeight: 50, ...o,
});
const MODS: NixModifier[] = [
  { id: 1, name: 'Glorp Patty (each)', nutrition: nut() },
  { id: 2, name: 'SNORF Sauce', nutrition: nut({ calories: 41, servingWeight: 0 }) },
  { id: 3, name: 'Glorp Patty', nutrition: nut() },
  { id: 4, name: 'Quib Relish', nutrition: nut({ fiber: null }) },
];
const clean = (raw: string) => raw.replace(/ \(each\)$/, '');
const link = (id: number, o: Partial<NixLink> = {}): NixLink => ({ id, quantity: 1, servingSize: 1, servingWeightGrams: 75, ...o });

describe('defaultParts: the Nutritionix default modifiers as item parts (invented file)', () => {
  it('one part per default: contribution = modifier x servingWeightGrams / servingWeight at 4 dp, kcalPublished FDA-rounded', () => {
    const d = defaultParts('zz-chain', 'zz-', MODS, clean);
    expect(d.parts('Glorp Stack', [link(1)])).toEqual([{
      componentKey: 'zz-glorp-patty', portionLabel: null, quantity: null, grams: 75, isDefault: true, kcalPublished: 180,
      contribution: { kcal: 180.75, proteinG: 9.99, carbsG: 23.325, fatG: 6.66, satFatG: 1.665, transFatG: 0, cholesterolMg: 4.8,
        sodiumMg: 212.55, fiberG: 1.875, sugarG: 3.75, addedSugarG: null },
      contributionBasis: 'modifier panel x servingWeightGrams / modifier servingWeight (else x servingSize), 4 dp',
      without: null,
    }]);
  });
  it('no servingWeight: the factor is servingSize, and 0 grams is null', () => {
    const [p] = defaultParts('zz-chain', 'zz-', MODS, clean).parts('Glorp Stack', [link(2, { servingSize: 2, servingWeightGrams: 0 })]);
    expect([p.grams, p.contribution.kcal, p.kcalPublished, p.componentKey]).toEqual([null, 82, 80, 'zz-snorf-sauce']);
  });
  it('one component per modifier, first-use order, removal key lowercased, no portions', () => {
    const d = defaultParts('zz-chain', 'zz-', MODS, clean);
    d.parts('Glorp Stack', [link(2, { servingWeightGrams: 0 }), link(1)]);
    d.parts('Glorp Melt', [link(1)]);
    expect(d.components()).toEqual([
      { key: 'zz-snorf-sauce', name: 'SNORF Sauce', removalKeys: ['snorf sauce'], portions: [] },
      { key: 'zz-glorp-patty', name: 'Glorp Patty', removalKeys: ['glorp patty'], portions: [] },
    ]);
  });
  it('throws on a quantity other than 1, a modifier listed twice, two modifiers with one key, a missing one, a field not a number', () => {
    const d = () => defaultParts('zz-chain', 'zz-', MODS, clean);
    expect(() => d().parts('A', [link(1, { quantity: 2 })])).toThrow('quantity 2, not 1');
    expect(() => d().parts('A', [link(1), link(1)])).toThrow('twice');
    expect(() => d().parts('A', [link(1), link(3)])).toThrow('appears twice');
    expect(() => d().parts('A', [link(9)])).toThrow('not in modifiers');
    expect(() => d().parts('A', [link(4)])).toThrow('fiber is not a number');
    expect(() => d().parts('A', [link(2, { servingSize: 0, servingWeightGrams: 0 })])).toThrow('no serving factor');
  });
});

describe('text helpers the adapters share (invented input)', () => {
  it('decodeEntities: decimal and hex numeric entities and the named ones', () => {
    expect(decodeEntities('Glorp&#39;s &#x2019; &rsquo; &amp; caf&eacute;&nbsp;stack&reg;')).toBe('Glorp\'s ’ ’ & café stack®');
  });
  it('panelOf: the given fields kept, every other panel field null', () => {
    const p = panelOf({ kcal: 123, proteinG: 4.5 });
    expect(Object.keys(p).sort()).toEqual([...PANEL_FIELDS].sort());
    expect(p).toEqual({ ...Object.fromEntries(PANEL_FIELDS.map((f) => [f, null])), kcal: 123, proteinG: 4.5 });
  });
  it('decodeEntities: an unknown named entity is kept as written', () => {
    expect(decodeEntities('Glorp &zorp; Stack &amp; Fries')).toBe('Glorp &zorp; Stack & Fries');
  });
  it('slugify: no dash at either end', () => {
    expect(slugify('(Glorp Stack!)')).toBe('glorp-stack');
    expect(slugify('-- Quib Relish --')).toBe('quib-relish');
  });
  it('fdaRound sodium: 5 to 140 mg go to the nearest 5, above to the nearest 10', () => {
    expect([137, 132, 141, 146].map((v) => fdaRound('sodium', v))).toEqual([135, 130, 140, 150]);
  });
});
