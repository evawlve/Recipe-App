/**
 * Parse quantity tokens to extract numeric values and fractions
 * Handles integers, decimals, unicode fractions, word fractions, ranges, and fractions attached to numbers
 */

// Unicode fractions mapping
const UNICODE_FRACTIONS: Record<string, number> = {
  '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3,
  '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875
};
Object.setPrototypeOf(UNICODE_FRACTIONS, null); // s483 PROTO-KEY: a user word never reads an inherited key

/**
 * Extract a number with optional attached unicode fraction (e.g., "2½" -> 2.5)
 */
function parseNumberWithFraction(token: string): { whole: number; fraction: number } | null {
  // Check if token contains a unicode fraction
  for (const [frac, value] of Object.entries(UNICODE_FRACTIONS)) {
    if (token.includes(frac)) {
      // Extract the number part (everything before the fraction)
      const numPart = token.replace(frac, '').trim();
      const whole = numPart ? parseFloat(numPart) : 0;
      if (!isNaN(whole)) {
        return { whole, fraction: value };
      }
    }
  }
  return null;
}

/**
 * Check if a token contains a range separator and split it
 */
function splitRangeToken(token: string): { first: string; separator: string; second: string } | null {
  // Check for hyphen, en-dash, or em-dash in the token
  const rangePattern = /^(.+?)([-–—])(.+)$/;
  const match = token.match(rangePattern);
  if (match) {
    return {
      first: match[1],
      separator: match[2],
      second: match[3]
    };
  }
  return null;
}

/**
 * Parse a range (e.g., "2-3", "2–3", "2 to 3") and return the average
 * Returns null if no range separator is found
 * Handles both separate tokens ("2", "-", "3") and combined tokens ("2-3")
 */
function parseRange(tokens: string[], startIdx: number): { qty: number; consumed: number } | null {
  if (startIdx >= tokens.length) return null;

  let firstNum: number | null = null;
  let secondNum: number | null = null;
  let i = startIdx;
  let consumed = 0;

  // Check if first token contains a range separator (e.g., "2-3")
  const firstToken = tokens[i];
  const rangeSplit = splitRangeToken(firstToken);

  if (rangeSplit) {
    // Token contains range separator - parse both parts
    const firstWithFraction = parseNumberWithFraction(rangeSplit.first);
    if (firstWithFraction) {
      firstNum = firstWithFraction.whole + firstWithFraction.fraction;
    } else {
      const num = parseFloat(rangeSplit.first);
      if (!isNaN(num)) {
        firstNum = num;
      } else {
        return null;
      }
    }

    const secondWithFraction = parseNumberWithFraction(rangeSplit.second);
    if (secondWithFraction) {
      secondNum = secondWithFraction.whole + secondWithFraction.fraction;
    } else {
      const num = parseFloat(rangeSplit.second);
      if (!isNaN(num)) {
        secondNum = num;
      } else {
        return null;
      }
    }

    // Return average of range
    if (firstNum !== null && secondNum !== null) {
      return { qty: (firstNum + secondNum) / 2, consumed: 1 };
    }
    return null;
  }

  // Try to parse first number (may have fraction attached)
  const firstWithFraction = parseNumberWithFraction(firstToken);

  if (firstWithFraction) {
    firstNum = firstWithFraction.whole + firstWithFraction.fraction;
    consumed = 1;
    i++;
  } else {
    const num = parseFloat(firstToken);
    if (!isNaN(num)) {
      firstNum = num;
      consumed = 1;
      i++;
    } else {
      return null;
    }
  }

  // Must have a range separator to be a range
  if (i >= tokens.length) return null;

  const separator = tokens[i];
  const isRangeSeparator =
    separator === '-' ||
    separator === '–' || // en-dash
    separator === '—' || // em-dash
    separator === 'to' ||
    separator === 'To';

  if (!isRangeSeparator) {
    // Not a range
    return null;
  }

  consumed++; // consume separator
  i++;

  // Parse second number (may have fraction attached)
  if (i >= tokens.length) {
    // Range separator but no second number - not a valid range
    return null;
  }

  const secondToken = tokens[i];
  const secondWithFraction = parseNumberWithFraction(secondToken);

  if (secondWithFraction) {
    secondNum = secondWithFraction.whole + secondWithFraction.fraction;
    consumed++;
  } else {
    const num = parseFloat(secondToken);
    if (!isNaN(num)) {
      secondNum = num;
      consumed++;
    } else {
      // Second number invalid - not a valid range
      return null;
    }
  }

  // Return average of range
  if (firstNum !== null && secondNum !== null) {
    return { qty: (firstNum + secondNum) / 2, consumed };
  }

  return null;
}

/**
 * A percentage or a leanness ratio is a MODIFIER, never a count.
 *
 * `parseFloat('93%')` is 93 and `'85/15'` reads as the fraction 85/15, so until
 * 2026-08-24 `2% milk` parsed as qty 2 -- every one of the 90 MappingEventLog
 * events for that line billed 500 g / 226 kcal, two label servings -- and
 * `93% lean ground turkey` as qty 93 (10,416 g). Neither is a count; the token
 * belongs to the food's name and stays there. Downstream that is already
 * handled: normalizeIngredientName() strips 50-100% unless `lean` follows, so
 * `100% whole wheat bread` still keys as `whole wheat bread`, while `2% milk`
 * keeps its fat-percent identity (the live FoodMapping keys `2% fairlife milk`,
 * `2% dairy milk pure` show that shape). A leanness ratio is two integers that
 * sum to 100 (85/15, 80/20, 93/7); a real fraction (`1/2`, `3/4`) never does.
 * Owner (mobile repo): sync-docs/reports/2026-08-24_the-leanness-default-fires-on-meats-the-corpus-never-labels.md §5.
 */
export function isPercentOrLeannessRatioToken(token: string): boolean {
  if (/^\d+(?:\.\d+)?%$/.test(token)) return true;
  const m = /^(\d{1,3})\/(\d{1,3})$/.exec(token);
  return !!m && Number(m[1]) + Number(m[2]) === 100;
}

export function parseQuantityTokens(tokens: string[]): { qty: number; consumed: number } | null {
  if (tokens.length === 0) return null;
  // A leading `2%` / `93%` / `85/15` is a modifier on the food, not a quantity (see above).
  if (isPercentOrLeannessRatioToken(tokens[0])) return null;

  let qty = 0;
  let consumed = 0;
  let i = 0;

  // First, try to parse as a range (handles "2-3", "1½-2", etc.)
  const rangeResult = parseRange(tokens, i);
  if (rangeResult) {
    return rangeResult;
  }

  // Handle unicode fractions as standalone tokens
  if (UNICODE_FRACTIONS[tokens[0]]) {
    return { qty: UNICODE_FRACTIONS[tokens[0]], consumed: 1 };
  }

  // Handle word fractions
  const wordFractions: Record<string, number> = {
    'half': 0.5, 'quarter': 0.25, 'third': 1 / 3
  };
  Object.setPrototypeOf(wordFractions, null); // s483 PROTO-KEY: a user word never reads an inherited key

  if (wordFractions[tokens[0]]) {
    return { qty: wordFractions[tokens[0]], consumed: 1 };
  }

  // Handle "<N> and [a|one] <fraction>": "2 and a half", "one and a half",
  // "3 and a quarter", "1 and 1/2", "2 and 2/3", "1 and three quarters".
  // N is a whole number in digits or one..twelve (a LOCAL map: "dozen" and
  // "couple" are not whole counts here, and "a"/"an" is never N).
  // The fraction is half / quarter / third / "three quarters" or a proper
  // "n/d" token (numerator < denominator). Words compare lowercased.
  {
    const AND_FRACTION_WHOLES: Record<string, number> = {
      one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
      nine: 9, ten: 10, eleven: 11, twelve: 12,
    };
    Object.setPrototypeOf(AND_FRACTION_WHOLES, null); // s483 PROTO-KEY: a user word never reads an inherited key
    const lower = tokens.map((t) => t.toLowerCase());
    const whole = /^\d+$/.test(tokens[0])
      ? Number(tokens[0])
      : AND_FRACTION_WHOLES[lower[0]];
    if (whole !== undefined && lower[1] === 'and') {
      let j = 2;
      if (lower[j] === 'a' || lower[j] === 'one') j += 1;
      let frac: number | undefined;
      let fracTokens = 1;
      const f = lower[j];
      if (f === 'half') frac = 0.5;
      else if (f === 'quarter') frac = 0.25;
      else if (f === 'third') frac = 1 / 3;
      else if (f === 'three' && lower[j + 1] === 'quarters') {
        frac = 0.75;
        fracTokens = 2;
      } else if (f !== undefined) {
        const m = /^(\d+)\/(\d+)$/.exec(f);
        if (m && Number(m[1]) < Number(m[2])) frac = Number(m[1]) / Number(m[2]);
      }
      if (frac !== undefined) {
        return { qty: whole + frac, consumed: j + fracTokens };
      }
    }
  }

  // Handle word-number quantities: "two eggs" -> 2, "a dozen eggs" -> 12,
  // "a couple of eggs" -> 2. Deliberately placed AFTER the "<N> and [a|one] <fraction>"
  // block above so that block still sees the literal "one"/"a" tokens.
  // "a"/"an" is NOT a number on its own (bare "a bagel" already defaults to
  // qty 1); it only counts here as the article in "a dozen"/"a couple"/"a few".
  // "a few" is a COUNT word like "a couple" (3, as "a couple" is 2) -- NOT the gram
  // table the 2026-08-17 prose report section 6.5 declines (that ban covers "a bit of" /
  // "a splash of" / "a drizzle of" / "some"); the grams still come from the record's
  // per-unit serving.
  // s456 NW: English 13-99 and hundreds, so `thirty grams` = `30 grams` (ASC row 31); `forty thieves` counts as `40 thieves` does.
  const WORD_NUMBERS: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
    nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12, couple: 2, few: 3,
    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
    hundred: 100,
  };
  Object.setPrototypeOf(WORD_NUMBERS, null); // s483 PROTO-KEY: a user word never reads an inherited key
  const article = tokens[0].toLowerCase();
  const hasArticle =
    (article === 'a' || article === 'an') &&
    tokens.length >= 2 &&
    (tokens[1].toLowerCase() === 'dozen' || tokens[1].toLowerCase() === 'couple' ||
      tokens[1].toLowerCase() === 'few' || tokens[1].toLowerCase() === 'hundred');
  const numIdx = hasArticle ? 1 : 0;
  const compound = readEnglishCompound(tokens, numIdx);
  if (compound) return compound;
  const word = tokens[numIdx].toLowerCase();
  if (WORD_NUMBERS[word] !== undefined) {
    let wordConsumed = numIdx + 1;
    // Consume an optional partitive "of": "a couple of eggs", "couple of eggs".
    if (tokens[wordConsumed]?.toLowerCase() === 'of') wordConsumed += 1;
    return { qty: WORD_NUMBERS[word], consumed: wordConsumed };
  }

  // Handle "number fraction" pattern (e.g., "1 1/2", "4 1/2")
  if (tokens.length >= 2) {
    const firstNum = parseFloat(tokens[0]);
    if (!isNaN(firstNum)) {
      // Check if second token is fraction like "1/2"
      if (tokens[1].includes('/')) {
        const parts = tokens[1].split('/');
        if (parts.length === 2) {
          const n = parseFloat(parts[0]);
          const d = parseFloat(parts[1]);
          if (!isNaN(n) && !isNaN(d) && d !== 0) {
            return { qty: firstNum + (n / d), consumed: 2 };
          }
        }
      }
    }
  }

  // Handle number with attached unicode fraction (e.g., "2½", "1¼")
  const numberWithFraction = parseNumberWithFraction(tokens[0]);
  if (numberWithFraction) {
    return { qty: numberWithFraction.whole + numberWithFraction.fraction, consumed: 1 };
  }

  // Handle "number fraction" pattern (e.g., "2 ½", "1 ¼") - space between number and fraction
  if (tokens.length >= 2) {
    const firstNum = parseFloat(tokens[0]);
    if (!isNaN(firstNum) && UNICODE_FRACTIONS[tokens[1]]) {
      return { qty: firstNum + UNICODE_FRACTIONS[tokens[1]], consumed: 2 };
    }
  }

  // Handle simple fractions like "1/2"
  if (tokens[0].includes('/')) {
    const parts = tokens[0].split('/');
    if (parts.length === 2) {
      const numerator = parseFloat(parts[0]);
      const denominator = parseFloat(parts[1]);
      if (!isNaN(numerator) && !isNaN(denominator) && denominator !== 0) {
        return { qty: numerator / denominator, consumed: 1 };
      }
    }
  }

  // Handle simple numbers (integers and decimals)
  const num = parseFloat(tokens[0]);
  if (!isNaN(num)) {
    qty = num;
    consumed = 1;
  } else {
    return null;
  }

  return { qty, consumed };
}

const UNITS_1_9: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
Object.setPrototypeOf(UNITS_1_9, null); // s483 PROTO-KEY: a user word never reads an inherited key
const TENS_20_90: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
Object.setPrototypeOf(TENS_20_90, null); // s483 PROTO-KEY: a user word never reads an inherited key
/** 21-99 at tokens[k]: "twenty five" (2 tokens) or "twenty-five" (1 token). */
function readTensUnits(tokens: string[], k: number): { qty: number; consumed: number } | null {
  const t = tokens[k]?.toLowerCase();
  if (t === undefined) return null;
  const h = /^([a-z]+)-([a-z]+)$/.exec(t);
  if (h && TENS_20_90[h[1]] !== undefined && UNITS_1_9[h[2]] !== undefined) return { qty: TENS_20_90[h[1]] + UNITS_1_9[h[2]], consumed: 1 };
  const nxt = tokens[k + 1]?.toLowerCase();
  if (TENS_20_90[t] !== undefined && nxt !== undefined && UNITS_1_9[nxt] !== undefined) return { qty: TENS_20_90[t] + UNITS_1_9[nxt], consumed: 2 };
  return null;
}
const ONE_TO_NINETEEN: Record<string, number> = { ...UNITS_1_9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
Object.setPrototypeOf(ONE_TO_NINETEEN, null); // s483 PROTO-KEY: a user word never reads an inherited key
/** 1-99 at tokens[k]. */
function readOneToNinetyNine(tokens: string[], k: number): { qty: number; consumed: number } | null {
  const tu = readTensUnits(tokens, k);
  if (tu) return tu;
  const t = tokens[k]?.toLowerCase();
  if (t === undefined) return null;
  if (ONE_TO_NINETEEN[t] !== undefined) return { qty: ONE_TO_NINETEEN[t], consumed: 1 };
  if (TENS_20_90[t] !== undefined) return { qty: TENS_20_90[t], consumed: 1 };
  return null;
}
/** The multi-token English compounds (s456 NW): "<1-9|a|an> hundred [and] [1-99]", and 21-99. The opening article is at k-1 when k = 1. */
function readEnglishCompound(tokens: string[], k: number): { qty: number; consumed: number } | null {
  const t = tokens[k]?.toLowerCase();
  if (t === undefined) return null;
  let base: number | null = null;
  let at = k;
  if (t === 'hundred') { base = 100; at = k + 1; }
  else if (UNITS_1_9[t] !== undefined && tokens[k + 1]?.toLowerCase() === 'hundred') { base = UNITS_1_9[t] * 100; at = k + 2; }
  if (base !== null) {
    const andAt = tokens[at]?.toLowerCase() === 'and' ? at + 1 : at;
    const rest = readOneToNinetyNine(tokens, andAt);
    if (rest) return { qty: base + rest.qty, consumed: andAt + rest.consumed };
    return { qty: base, consumed: at };
  }
  const tu = readTensUnits(tokens, k);
  return tu ? { qty: tu.qty, consumed: k + tu.consumed } : null;
}
