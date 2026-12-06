/**
 * s481 BONELESS-DROPPED: `boneless` on a line about wings names a different food (breaded white-meat bites), so the
 * parser keeps it in the name there; everywhere else it stays a trim qualifier. Owner: `bonelessIsIdentity()` in
 * src/lib/parse/qualifiers.ts.
 */
import * as path from 'path';
import { parseIngredientLine } from '../ingredient-line';
import { normalizeIngredientName } from '../../mapping/normalization-rules';
import { deriveCacheKeyName } from '../../mapping/cache-key-core';
import { chainLaneDecision, loadChainMenus } from '../../chains/reader';

const key = (line: string): string => {
  const parsed = parseIngredientLine(line);
  if (!parsed) throw new Error(`parseIngredientLine returned null for "${line}"`);
  return deriveCacheKeyName(normalizeIngredientName(parsed.name).cleaned, parsed);
};

describe('boneless is identity on a wings line', () => {
  it.each<[string, string, number]>([
    ['boneless wings', 'boneless wings', 1],
    ['6 boneless wings', 'boneless wings', 6],
    ['boneless chicken wings', 'boneless chicken wings', 1],
    ['boneless buffalo wings', 'boneless buffalo wings', 1],
    ['bdubs boneless wings', 'bdubs boneless wings', 1],
  ])('%j keeps boneless in the name', (line, name, qty) => {
    const p = parseIngredientLine(line)!;
    expect(p.name).toBe(name);
    expect(p.qty).toBe(qty);
    expect(p.qualifiers ?? []).not.toContain('boneless');
  });

  it('no longer shares a cache key with bare or bone-in wings', () => {
    expect(key('6 boneless wings')).toBe('boneless wing');
    expect(key('10 bone-in wings')).toBe('wing');
    expect(key('wings')).toBe('wing');
  });

  it('leaves every other boneless line a qualifier, so their keys do not move', () => {
    for (const [line, name] of [
      ['boneless skinless chicken breast', 'chicken breast'],
      ['boneless pork chop', 'pork chop'],
      ['boneless chicken thigh', 'chicken thigh'],
      ['10 bone-in wings', 'wings'],
    ]) {
      const p = parseIngredientLine(line)!;
      expect(p.name).toBe(name);
    }
    expect(parseIngredientLine('boneless pork chop')!.qualifiers).toEqual(['boneless']);
    expect(parseIngredientLine('10 bone-in wings')!.qualifiers).toEqual(['bone-in']);
  });
});

describe('the chain reader sees the boneless row (real menus, switch forced on in a pure call)', () => {
  const menus = loadChainMenus(path.join(__dirname, '..', '..', '..', '..', 'chains', 'menus'));

  it('fires the boneless row, not the bone-in row', () => {
    const r = chainLaneDecision('chilis 16 count boneless wings nashville hot', menus);
    expect(r.fires).toBe(true);
    expect(r.decision.kind === 'hit' && r.decision.item.key).toBe('chilis-16-count-boneless-wings-nashville-hot');
    expect(r.wire!.nutrition.calories).toBe(2030);
  });

  it('a bone-in line still reads the bone-in row', () => {
    const r = chainLaneDecision('chilis 16 count wings nashville hot', menus);
    expect(r.decision.kind === 'hit' && r.decision.item.key).toBe('chilis-16-count-wings-nashville-hot');
  });
});
