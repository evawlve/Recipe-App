/**
 * Qualifier detection and extraction
 * Handles common qualifiers like: large, raw, diced, boneless, skinless, etc.
 */

// Common qualifiers that appear in ingredient names
const QUALIFIERS = new Set([
  'large', 'small', 'medium',
  'long', 'short', 'tall',  // Size descriptors (long banana → large banana)
  'jumbo', 'extra-large', 'xl',  // Additional sizes
  'raw', 'cooked', 'diced', 'chopped', 'minced', 'sliced', 'grated', 'shredded',
  'boneless', 'skinless', 'bone-in', 'skin-on',
  'finely', 'coarsely', 'roughly',
  'packed', 'loose', 'heaping', 'level',
  'fresh', 'frozen', 'dried', 'canned',
  'whole', 'halved', 'quartered',
  'peeled', 'unpeeled',
  'seeded', 'unseeded',
  'stemmed', 'destemmed'
]);

// Qualifiers that change the IDENTITY of the food (not just its prep/size).
// Used by deriveCacheKeyName (src/lib/mapping/cache-key-core.ts) to append
// discriminators to cache keys: "cooked quinoa" must not share a key with
// "quinoa" (dry), "canned tuna" not with "tuna".
// Keep this list tiny — every entry splits the cache keyspace.
//
// Membership here is necessary but NOT sufficient: a token must also survive
// extractQualifiers() into parsed.qualifiers, or deriveCacheKeyName never sees
// it. 'raw'/'dried'/'canned' were added 2026-08-01 — they were already being
// captured as qualifiers and then dropped at the key.
//
// 'whole' WAS the standing counter-example — src/lib/parse/unit.ts classifies it
// as a count unit, so "whole milk" used to reach here with qualifiers=[] and
// derive key "milk", identical to bare "milk". Closed 2026-08-04: the parser now
// declines to consume `whole` as a unit when the line matches the `whole` half of
// PROTECTED_PRODUCT_PHRASES (normalization-rules.ts), which is the list that
// already draws the identity-vs-portion line. Membership in THIS set is still
// necessary but not sufficient — the token has to survive the parser first, and
// that is where the fix lives, not here.
//
// The gate is deliberately narrow: "1 whole banana" and "whole egg" keep the
// count-unit reading, because there `whole` really is the portion.
export const IDENTITY_QUALIFIERS = new Set([
  'cooked',
  'whole',
  'raw',
  'dried',
  'canned',
]);

// Multi-word qualifiers (must be checked in order)
const MULTI_WORD_QUALIFIERS = [
  'finely chopped',
  'finely minced',
  'coarsely chopped',
  'roughly chopped',
  'bone-in',
  'skin-on'
];

/**
 * Map non-standard size qualifiers to standard serving sizes.
 * Used when selecting serving sizes for produce (e.g., "1 long banana" → "1 large banana")
 */
export const SIZE_ALIASES: Record<string, string> = {
  'long': 'large',      // 1 long banana → 1 large banana
  'short': 'small',
  'tall': 'large',
  'jumbo': 'extra-large',
  'xl': 'extra-large',
};

/**
 * Check if a token is a qualifier
 */
export function isQualifier(token: string): boolean {
  const normalized = token.toLowerCase().trim();
  return QUALIFIERS.has(normalized);
}

/**
 * `boneless` names a DIFFERENT FOOD on a line about wings: boneless wings are breaded white-meat bites, not wings
 * with the bone taken out (Chili's prints `8 Count Boneless Wings - Buffalo` at 44 g carbs / 36 g protein, its bone-in
 * row at 6 g / 74 g). Lifting it read `6 boneless wings` as `wings` (cache key `wing`, a raw bone-in wing record cold)
 * and `chilis 16 count boneless wings nashville hot` as the bone-in chain row. On every other line (`boneless skinless
 * chicken breast`, `boneless pork chop`) it says how the cut was trimmed and stays a qualifier, so those keys do not
 * move. `bone-in` stays a qualifier everywhere: bone-in wings ARE wings. (s481 BONELESS-DROPPED)
 */
const WING_NOUNS = new Set(['wing', 'wings']);
export function bonelessIsIdentity(tokens: string[]): boolean {
  return tokens.some(t => WING_NOUNS.has(t.toLowerCase()));
}

/**
 * Extract qualifiers from tokens
 * Returns array of qualifier strings and the remaining tokens
 */
export function extractQualifiers(tokens: string[]): { qualifiers: string[]; remainingTokens: string[] } {
  const qualifiers: string[] = [];
  const remaining: string[] = [];
  const keepBoneless = bonelessIsIdentity(tokens);
  let i = 0;

  while (i < tokens.length) {
    // Check for multi-word qualifiers first
    let foundMultiWord = false;
    for (const multiWord of MULTI_WORD_QUALIFIERS) {
      const words = multiWord.split(' ');
      if (i + words.length <= tokens.length) {
        const candidate = tokens.slice(i, i + words.length).join(' ').toLowerCase();
        if (candidate === multiWord) {
          qualifiers.push(multiWord);
          i += words.length;
          foundMultiWord = true;
          break;
        }
      }
    }

    if (foundMultiWord) continue;

    // Check single-word qualifier
    if (isQualifier(tokens[i]) && !(keepBoneless && tokens[i].toLowerCase() === 'boneless')) {
      qualifiers.push(tokens[i].toLowerCase());
      i++;
    } else {
      remaining.push(tokens[i]);
      i++;
    }
  }

  return { qualifiers, remainingTokens: remaining };
}

/**
 * Extract qualifiers from parentheses (e.g., "onion (diced)" -> ["diced"])
 */
export function extractQualifiersFromParentheses(text: string): string[] {
  const qualifiers: string[] = [];
  // Match content in parentheses: (diced), (finely chopped), etc.
  const parenPattern = /\(([^)]+)\)/g;
  let match;

  while ((match = parenPattern.exec(text)) !== null) {
    const content = match[1].trim();
    // Split by comma if multiple qualifiers in parentheses
    const parts = content.split(',').map(p => p.trim()).filter(p => p.length > 0);
    qualifiers.push(...parts);
  }

  return qualifiers;
}

