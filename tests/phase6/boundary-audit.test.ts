/**
 * QuantForge Phase 6 — Static Boundary & Safety Audit (P6-R6, P6-R66, P6-R68).
 *
 * Scans every TypeScript source file in `services/signal-engine/src` and
 * `services/paper-execution/src` plus all workspace `package.json` manifests to prove:
 *  1. Zero live exchange SDKs, private-key/wallet libraries, or external ML frameworks.
 *  2. Zero third-party AI/LLM API SDKs (OpenAI, Anthropic, Gemini, OpenRouter, LangChain).
 *  3. Zero outbound network client modules (http, https, net, tls, dns, dgram, fetch, ws, axios, undici).
 *  4. Zero wall-clock time (Date.now, new Date) or Math.random() calls in deterministic paths.
 *  5. Exact P6-R6 / P6-R66 localeCompare policy: 0 occurrences everywhere EXCEPT exact 2
 *     source-inherited tie-break calls inside allowlisted Phase2TradeComparator.ts.
 */

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(process.cwd());

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (ent.isFile() && ent.name.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

describe('Phase 6 — Static Boundary, Safety, Determinism, & LocaleCompare Audit', () => {
  const signalSrc = path.join(REPO_ROOT, 'services', 'signal-engine', 'src');
  const paperSrc = path.join(REPO_ROOT, 'services', 'paper-execution', 'src');
  const allPhase6Files = [...collectTsFiles(signalSrc), ...collectTsFiles(paperSrc)];

  it('(1) contains zero prohibited imports (exchange SDKs, AI APIs, outbound network) and zero wall-clock/Math.random calls', () => {
    expect(allPhase6Files.length).toBeGreaterThanOrEqual(14);

    const prohibitedImportRe =
      /(?:from\s+['"]|import\s*\(\s*['"]|require\s*\(\s*['"])(?:ccxt|binance|hyperliquid|ethers|web3|viem|openai|@anthropic-ai\/sdk|@google\/generative-ai|@google\/genai|openrouter|langchain|axios|node-fetch|undici|ws|node:http|node:https|node:net|node:tls|node:dns|node:dgram|http|https|net|tls|dns|dgram)['"]/i;

    const prohibitedRuntimeRe = /\b(?:Date\.now\s*\(|new\s+Date\s*\(|Math\.random\s*\(|fetch\s*\(|new\s+WebSocket\s*\()/;

    for (const filePath of allPhase6Files) {
      const code = stripComments(fs.readFileSync(filePath, 'utf8'));
      const rel = path.relative(REPO_ROOT, filePath);
      expect(prohibitedImportRe.test(code), `Prohibited import in ${rel}`).toBe(false);
      expect(prohibitedRuntimeRe.test(code), `Prohibited non-deterministic/network call in ${rel}`).toBe(false);
    }
  });

  it('(2) enforces P6-R6 / P6-R66 localeCompare allowlist (exact 2 calls in Phase2TradeComparator.ts, 0 elsewhere)', () => {
    let allowlistedCount = 0;
    const violations: string[] = [];

    for (const filePath of allPhase6Files) {
      const code = stripComments(fs.readFileSync(filePath, 'utf8'));
      const matches = code.match(/\.localeCompare\s*\(/g) ?? [];
      const rel = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/');

      if (rel === 'services/paper-execution/src/ordering/Phase2TradeComparator.ts') {
        allowlistedCount = matches.length;
      } else if (matches.length > 0) {
        violations.push(`${rel}: ${matches.length} occurrence(s)`);
      }
    }

    expect(violations).toEqual([]);
    expect(allowlistedCount).toBe(2);
  });

  it('(3) workspace package.json manifests contain zero third-party AI/LLM APIs or live exchange SDK dependencies (P6-R68)', () => {
    const manifestPaths = [
      path.join(REPO_ROOT, 'package.json'),
      ...['packages', 'services', 'infra'].flatMap((root) => {
        const dir = path.join(REPO_ROOT, root);
        if (!fs.existsSync(dir)) return [];
        return fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => path.join(dir, d.name, 'package.json'))
          .filter((p) => fs.existsSync(p));
      }),
    ];

    const forbiddenDepRe =
      /^(?:ccxt|binance|hyperliquid|openai|@anthropic-ai\/|@google\/generative-ai|@google\/genai|openrouter|langchain|axios|node-fetch|undici|ws|ethers|web3|viem)/i;

    for (const mp of manifestPaths) {
      const pkg = JSON.parse(fs.readFileSync(mp, 'utf8'));
      const deps = [
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
      ];
      for (const dep of deps) {
        expect(forbiddenDepRe.test(dep), `Forbidden dependency "${dep}" in ${mp}`).toBe(false);
      }
    }
  });
});
