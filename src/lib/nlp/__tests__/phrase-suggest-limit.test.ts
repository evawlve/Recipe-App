import { inflightCount, MAX_INFLIGHT_PER_USER, _resetInflightForTests } from '../parse-rate-limit';
import { SUGGEST_PER_DAY, SUGGEST_PER_MINUTE, takeSuggestSlot, _resetSuggestLimitForTests } from '../phrase-suggest-limit';

const T0 = 1_800_000_000_000;
const take = (user: string, at: number) => {
  const slot = takeSuggestSlot(user, at);
  if (slot.ok) slot.release();
  return slot.ok ? 'ok' : slot.over;
};

beforeEach(() => { _resetInflightForTests(); _resetSuggestLimitForTests(); });

describe('takeSuggestSlot', () => {
  test('six a minute, sliding', () => {
    const first = Array.from({ length: SUGGEST_PER_MINUTE }, (_, i) => take('a', T0 + i * 1_000));
    expect(first).toEqual(Array(SUGGEST_PER_MINUTE).fill('ok'));
    expect(take('a', T0 + 59_999)).toBe('minute');
    expect(take('a', T0 + 60_000)).toBe('ok');
    expect(take('b', T0 + 59_999)).toBe('ok');
  });
  test('forty a day, and a refused tap does not count', () => {
    for (let i = 0; i < SUGGEST_PER_DAY; i += 1) expect(take('a', T0 + i * 60_000)).toBe('ok');
    expect(take('a', T0 + SUGGEST_PER_DAY * 60_000)).toBe('day');
    expect(take('a', T0 + 24 * 3_600_000)).toBe('ok');
    expect(take('a', T0 + 24 * 3_600_000)).toBe('day');
  });
  test('in flight: its own slots, never the food log\'s', () => {
    const held = Array.from({ length: MAX_INFLIGHT_PER_USER }, () => takeSuggestSlot('a', T0));
    expect(takeSuggestSlot('a', T0)).toEqual({ ok: false, over: 'inflight' });
    expect(inflightCount('a')).toBe(0);
    held.forEach((slot) => { if (slot.ok) { slot.release(); slot.release(); } });
    expect(inflightCount('suggest:a')).toBe(0);
    expect(take('a', T0)).toBe('ok');
  });
});
