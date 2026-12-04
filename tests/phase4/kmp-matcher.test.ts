import { describe, it, expect } from 'vitest';
import { KMPMatcher } from '../../services/pattern-engine/src/matcher/KMPMatcher.js';

const kmp = new KMPMatcher();

describe('KMPMatcher — computeLPSArray', () => {
  it('returns empty array for empty pattern', () => {
    expect(kmp.computeLPSArray('')).toEqual([]);
  });

  it('all zeros for pattern with no repeating prefix', () => {
    expect(kmp.computeLPSArray('UDN')).toEqual([0, 0, 0]);
  });

  it('correct LPS for AABAAB (using UUDUAUb analogy with UDU)', () => {
    // Pattern "UUUU" → LPS = [0,1,2,3]
    expect(kmp.computeLPSArray('UUUU')).toEqual([0, 1, 2, 3]);
  });

  it('correct LPS for UDUD', () => {
    // UDUD: no proper prefix = suffix for pos 0,1; UDUD pos 2 = UD (len 2)? no…
    // Actually: π[0]=0, π[1]=0 (U≠D), π[2]=1 (U=U), π[3]=0 (D≠D -> use lps[0]=0 -> U=D? no → 0)
    // Wait: pattern='UDUD', π[2]: longest proper prefix of 'UDU' that is suffix = 'U' → 1
    // π[3]: prefix 'UDUD', match pattern[1]='D'==text[3]='D'? → extend to 2 → 'UD'
    expect(kmp.computeLPSArray('UDUD')).toEqual([0, 0, 1, 2]);
  });

  it('correct LPS for single character', () => {
    expect(kmp.computeLPSArray('U')).toEqual([0]);
  });

  it('correct LPS for UUDUUDU', () => {
    // U(0),U(1)→1,D(0)→0,U(0)→0 wait...
    // π[0]=0, π[1]=1 (U=U), π[2]=0 (D≠U, back to lps[0]=0, D≠U → 0)
    // π[3]=1 (U=U), π[4]=2 (U=U), π[5]=1 (D=D→wait no: pattern[5]='U', lps[2-1]=lps[1]=1
    //   pattern[1]='U' == pattern[5]='U'? ... let's trace manually
    // pattern = U U D U U D U (indices 0-6)
    // π[0]=0
    // π[1]: i=1, len=0. pattern[1]='U'==pattern[0]='U'? yes → len=1, π[1]=1
    // π[2]: i=2, len=1. pattern[2]='D'==pattern[1]='U'? no → len=lps[0]=0 → pattern[2]='D'==pattern[0]='U'? no → π[2]=0
    // π[3]: i=3, len=0. pattern[3]='U'==pattern[0]='U'? yes → len=1, π[3]=1
    // π[4]: i=4, len=1. pattern[4]='U'==pattern[1]='U'? yes → len=2, π[4]=2
    // π[5]: i=5, len=2. pattern[5]='D'==pattern[2]='D'? yes → len=3, π[5]=3
    // π[6]: i=6, len=3. pattern[6]='U'==pattern[3]='U'? yes → len=4, π[6]=4
    expect(kmp.computeLPSArray('UUDUUDU')).toEqual([0, 1, 0, 1, 2, 3, 4]);
  });
});

describe('KMPMatcher — search: basic cases', () => {
  it('returns empty for empty text', () => {
    expect(kmp.search('', 'UU')).toEqual([]);
  });

  it('returns empty for empty pattern', () => {
    expect(kmp.search('UUUU', '')).toEqual([]);
  });

  it('returns empty when pattern longer than text', () => {
    expect(kmp.search('UU', 'UUDU')).toEqual([]);
  });

  it('returns empty for no match', () => {
    expect(kmp.search('UDUDUD', 'UUN')).toEqual([]);
  });

  it('finds single match at index 0', () => {
    expect(kmp.search('UDU', 'UDU')).toEqual([0]);
  });

  it('finds single match in middle', () => {
    expect(kmp.search('NNUDUNN', 'UDU')).toEqual([2]);
  });

  it('finds single match at end', () => {
    expect(kmp.search('NNUDU', 'UDU')).toEqual([2]);
  });

  it('finds multiple non-overlapping matches', () => {
    expect(kmp.search('UDUNUDU', 'UDU')).toEqual([0, 4]);
  });
});

describe('KMPMatcher — search: overlapping matches (REQUIRED)', () => {
  it('UUUU + UU → matches at indices [0, 1, 2]', () => {
    expect(kmp.search('UUUU', 'UU')).toEqual([0, 1, 2]);
  });

  it('UUUUU + UU → matches at indices [0, 1, 2, 3]', () => {
    expect(kmp.search('UUUUU', 'UU')).toEqual([0, 1, 2, 3]);
  });

  it('UUUUU + U → matches at all 5 positions', () => {
    expect(kmp.search('UUUUU', 'U')).toEqual([0, 1, 2, 3, 4]);
  });

  it('UDUD + UDUD → single match at 0 (full length)', () => {
    expect(kmp.search('UDUD', 'UDUD')).toEqual([0]);
  });

  it('UDUDUD + UDUD → overlapping matches at 0 and 2', () => {
    expect(kmp.search('UDUDUD', 'UDUD')).toEqual([0, 2]);
  });
});

describe('KMPMatcher — search: edge cases', () => {
  it('pattern length 1', () => {
    expect(kmp.search('UDNU', 'U')).toEqual([0, 3]);
  });

  it('pattern = text (exact match)', () => {
    expect(kmp.search('UDN', 'UDN')).toEqual([0]);
  });

  it('repeated prefix in pattern: UUDUUDU', () => {
    const text = 'NNUUDUUDUNN';
    // Pattern UUDUUDU should match at index 2
    expect(kmp.search(text, 'UUDUUDU')).toEqual([2]);
  });

  it('returns indices in ascending order', () => {
    const result = kmp.search('UDUDUD', 'UDUD');
    expect(result).toEqual([...result].sort((a, b) => a - b));
  });
});

describe('KMPMatcher — time complexity validation (linear-time sanity check)', () => {
  it('handles large input (N=100000, M=5) without timing out', () => {
    const N = 100_000;
    const text = 'U'.repeat(N);
    const pattern = 'UUUUU';
    const start = performance.now();
    const result = kmp.search(text, pattern);
    const elapsed = performance.now() - start;
    // Should have N-M+1 = 99996 matches
    expect(result).toHaveLength(N - pattern.length + 1);
    // Should complete in well under 1 second (O(N+M) is fast)
    expect(elapsed).toBeLessThan(1000);
  });
});
