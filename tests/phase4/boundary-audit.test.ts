import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

/**
 * Phase Boundary Audit Test
 *
 * Verifies that services/pattern-engine contains ZERO code that would violate
 * the Phase 4 boundary. Specifically checks for:
 *
 * 1. Forbidden dependency imports (ML engine, signal engine, risk engine,
 *    execution engine, exchange adapters, credential providers).
 * 2. Forbidden conceptual terms that must not appear in source files.
 * 3. Phase 5+ package imports.
 */

const PATTERN_ENGINE_SRC = resolve(
  import.meta.dirname ?? process.cwd(),
  '../../services/pattern-engine/src',
);

/** Recursively collect all .ts files under a directory. */
function collectTsFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

/**
 * Forbidden import targets — these represent Phase 5+ or execution-layer packages.
 * Pattern-engine MUST NOT import from any of these.
 */
const FORBIDDEN_IMPORT_PATTERNS = [
  /@quantforge\/ml-engine/,
  /@quantforge\/signal-engine/,
  /@quantforge\/risk-engine/,
  /@quantforge\/execution-engine/,
  /@quantforge\/exchange-adapter/,
  /@quantforge\/credential/,
  /tensorflow/i,
  /torch/i,
  /sklearn/i,
  /onnx/i,
];

/**
 * Forbidden terms that MUST NOT appear in pattern-engine source code.
 * These indicate boundary violations.
 */
const FORBIDDEN_TERMS = [
  // ML model terms
  /\blogistic\b/i,
  /\bridge\b.*\bregression\b/i,
  /\bneural\b.*\bnetwork\b/i,
  /\bml.*model\b/i,
  /\bmodel\.predict\b/i,
  /\binference\b/i,
  /\bconfidence.*score\b/i,
  /\bwin.*rate\b/i,

  // Trading/execution terms
  /\bplace.*order\b/i,
  /\bsubmit.*order\b/i,
  /\bBUY.*signal\b/i,
  /\bSELL.*signal\b/i,
  /\bposition.*sizing\b/i,
  /\brisk.*management\b/i,
  /\bstop.*loss\b/i,
  /\btake.*profit\b/i,
  /\bleverage\b/i,
  /\bmargin\b/i,

  // Credential terms
  /\bapiKey\b/,
  /\bapi_key\b/i,
  /\bprivate.*key\b/i,
  /\bsecret\b/i,
];

describe('Phase 4 Boundary Audit — No Forbidden Imports', () => {
  const tsFiles = collectTsFiles(PATTERN_ENGINE_SRC);

  it('should find TypeScript source files to audit', () => {
    expect(tsFiles.length).toBeGreaterThan(0);
  });

  it('contains no imports from Phase 5+ or execution-layer packages', () => {
    const violations: string[] = [];

    for (const file of tsFiles) {
      const content = readFileSync(file, 'utf-8');
      const lines = content.split('\n');

      for (const pattern of FORBIDDEN_IMPORT_PATTERNS) {
        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
          const line = lines[lineNum];
          if (pattern.test(line)) {
            violations.push(
              `[FORBIDDEN IMPORT] ${file}:${lineNum + 1} → "${line.trim()}"`,
            );
          }
        }
      }
    }

    if (violations.length > 0) {
      throw new Error(
        `Phase 4 boundary violation — forbidden imports detected:\n${violations.join('\n')}`,
      );
    }
    expect(violations).toHaveLength(0);
  });
});

describe('Phase 4 Boundary Audit — No Forbidden Terms in Source', () => {
  const tsFiles = collectTsFiles(PATTERN_ENGINE_SRC);

  it('contains no ML model, execution, or credential terminology in source', () => {
    const violations: string[] = [];

    for (const file of tsFiles) {
      const content = readFileSync(file, 'utf-8');
      const lines = content.split('\n');

      for (const pattern of FORBIDDEN_TERMS) {
        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
          const line = lines[lineNum];
          // Skip comment lines that describe what is NOT present (documentation)
          const trimmed = line.trim();
          if (
            trimmed.startsWith('//') ||
            trimmed.startsWith('*') ||
            trimmed.startsWith('/*') ||
            trimmed.startsWith('* ')
          ) {
            continue;
          }
          if (pattern.test(line)) {
            violations.push(
              `[FORBIDDEN TERM] ${file}:${lineNum + 1} → "${line.trim()}"`,
            );
          }
        }
      }
    }

    if (violations.length > 0) {
      throw new Error(
        `Phase 4 boundary violation — forbidden terms detected:\n${violations.join('\n')}`,
      );
    }
    expect(violations).toHaveLength(0);
  });
});

describe('Phase 4 Boundary Audit — Only Allowed Package Dependencies', () => {
  /**
   * Allowed import prefixes for services/pattern-engine:
   *   @quantforge/event-schema
   *   @quantforge/domain
   *   @quantforge/logging
   *   @quantforge/market-state
   *   @quantforge/feature-engine
   *   node:* (Node.js built-ins)
   *   relative imports (./*)
   */
  const ALLOWED_QUANTFORGE_PACKAGES = new Set([
    '@quantforge/event-schema',
    '@quantforge/domain',
    '@quantforge/logging',
    '@quantforge/market-state',
    '@quantforge/feature-engine',
  ]);

  it('all @quantforge/* imports are from allowed packages only', () => {
    const tsFiles = collectTsFiles(PATTERN_ENGINE_SRC);
    const violations: string[] = [];

    for (const file of tsFiles) {
      const content = readFileSync(file, 'utf-8');
      const lines = content.split('\n');

      for (let lineNum = 0; lineNum < lines.length; lineNum++) {
        const line = lines[lineNum];
        const importMatch = line.match(/from\s+['"](@quantforge\/[^'"]+)['"]/);
        if (importMatch) {
          const pkg = importMatch[1];
          // Check if the root package name is in the allowed list
          const rootPkg = pkg.split('/').slice(0, 2).join('/');
          if (!ALLOWED_QUANTFORGE_PACKAGES.has(rootPkg)) {
            violations.push(
              `[FORBIDDEN DEPENDENCY] ${file}:${lineNum + 1} → imports "${rootPkg}"`,
            );
          }
        }
      }
    }

    if (violations.length > 0) {
      throw new Error(
        `Phase 4 boundary violation — unauthorized dependencies:\n${violations.join('\n')}`,
      );
    }
    expect(violations).toHaveLength(0);
  });
});
