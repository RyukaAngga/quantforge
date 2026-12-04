import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const STATISTICAL_ENGINE_SRC = resolve(
  import.meta.dirname ?? process.cwd(),
  '../../services/statistical-engine/src',
);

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

const FORBIDDEN_IMPORT_PATTERNS = [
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

const FORBIDDEN_TERMS = [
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
  /\bapiKey\b/,
  /\bapi_key\b/i,
  /\bprivate.*key\b/i,
];

describe('Phase 5 Boundary Audit — No Forbidden Imports or Terms', () => {
  const tsFiles = collectTsFiles(STATISTICAL_ENGINE_SRC);

  it('verifies source files exist in services/statistical-engine/src', () => {
    expect(tsFiles.length).toBeGreaterThan(0);
  });

  it('contains no imports from Phase 6+ or execution-layer packages or heavy external ML libs', () => {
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
        `Phase 5 boundary violation — forbidden imports detected:\n${violations.join('\n')}`,
      );
    }
    expect(violations).toHaveLength(0);
  });

  it('contains no trading execution, risk, or credential terminology in logic', () => {
    const violations: string[] = [];

    for (const file of tsFiles) {
      const content = readFileSync(file, 'utf-8');
      const lines = content.split('\n');

      for (const pattern of FORBIDDEN_TERMS) {
        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
          const line = lines[lineNum];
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
        `Phase 5 boundary violation — forbidden terms detected:\n${violations.join('\n')}`,
      );
    }
    expect(violations).toHaveLength(0);
  });
});
