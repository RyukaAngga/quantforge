/**
 * KMPMatcher — Phase 4 System 1 Knuth-Morris-Pratt exact sequence matcher.
 *
 * FROZEN CONTRACT (phase_4_contract_reconciliation.md § 3):
 *
 *   Algorithm: Knuth-Morris-Pratt (KMP) exact string matching.
 *   Time Complexity: O(N + M) guaranteed, where N = text length, M = pattern length.
 *
 *   Overlapping Matches:
 *     When a match is found at index i, resume from j = π[M-1] to capture
 *     overlapping occurrences.
 *     Example: text = "UUUU", pattern = "UU" → indices [0, 1, 2].
 *
 *   SEQUENCE BOUNDARY CONTRACT:
 *     The caller is responsible for splitting the SymbolToken sequence at
 *     null tokens and boundary events BEFORE passing to search().
 *     KMPMatcher operates only on contiguous valid symbol strings.
 *
 *     KMP MUST NOT match across:
 *       - null/INSUFFICIENT_HISTORY/INVALID_INPUT boundaries
 *       - instrument boundaries
 *       - interval boundaries
 *       - dataset partition boundaries
 *
 *     These invariants are enforced in PatternEngine (pipeline orchestrator).
 */
export class KMPMatcher {
  /**
   * Computes the KMP Longest Proper Prefix which is also Suffix (LPS) array.
   * aka the "failure function" or "prefix function π".
   *
   * π[j] = length of the longest proper prefix of pattern[0..j] that is also a suffix.
   * Time Complexity: O(M)
   *
   * @param pattern  Symbol string (e.g. 'UDU'). Must be non-empty.
   * @returns LPS array of length M.
   */
  computeLPSArray(pattern: string): number[] {
    const M = pattern.length;
    if (M === 0) return [];

    const lps = new Array<number>(M).fill(0);
    let len = 0; // length of the previous longest prefix suffix
    let i = 1;

    while (i < M) {
      if (pattern[i] === pattern[len]) {
        len++;
        lps[i] = len;
        i++;
      } else {
        if (len !== 0) {
          // Use the previously computed lps to try shorter prefix
          len = lps[len - 1];
          // Don't increment i here
        } else {
          lps[i] = 0;
          i++;
        }
      }
    }

    return lps;
  }

  /**
   * KMP search: returns all starting indices in `text` where `pattern` occurs.
   * Supports overlapping matches.
   *
   * CONTRACT: Both `text` and `pattern` MUST be contiguous valid symbol strings
   * (containing only 'U', 'D', 'N'). The caller must have already split the
   * token sequence at null/invalid/boundary positions before calling this method.
   *
   * Time Complexity: O(N + M)
   *
   * @param text     Contiguous symbol string (e.g. 'UUDUUD').
   * @param pattern  Pattern to search for (e.g. 'UU').
   * @returns Sorted array of 0-based start indices of all matches (including overlapping).
   */
  search(text: string, pattern: string): number[] {
    const N = text.length;
    const M = pattern.length;

    if (M === 0 || N === 0 || M > N) return [];

    const lps = this.computeLPSArray(pattern);
    const matches: number[] = [];

    let i = 0; // index into text
    let j = 0; // index into pattern

    while (i < N) {
      if (text[i] === pattern[j]) {
        i++;
        j++;
      }

      if (j === M) {
        // Match found at text[i - M .. i - 1]
        matches.push(i - M);
        // Resume from lps[M-1] to capture overlapping matches
        j = lps[M - 1];
      } else if (i < N && text[i] !== pattern[j]) {
        if (j !== 0) {
          j = lps[j - 1];
        } else {
          i++;
        }
      }
    }

    return matches;
  }
}
