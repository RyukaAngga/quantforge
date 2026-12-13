#!/usr/bin/env node
/**
 * QuantForge — Git-Tag-Based Protected Baseline Verifier (Zero Dependencies)
 *
 * Verifies that all protected Phase 1–5.1 roots and files in the current working tree
 * match the exact Git tree at a specified tag (default: phase5.1-accepted), with zero
 * tracked modifications/deletions/additions and zero untracked files in protected roots.
 *
 * Usage:
 *   node tools/baseline/verify-against-tag.mjs [--tag <tag-name>]
 */

import { spawnSync } from 'node:child_process';

export const PROTECTED_ROOTS = [
  'packages',
  'infra',
  'services/market-data',
  'services/market-state',
  'services/feature-engine',
  'services/pattern-engine',
  'services/statistical-engine',
  'services/signal-engine',
  'services/paper-execution',
  'services/strategy-lab',
  'services/context-intelligence',
  'services/live-market-adapter',
  'services/context-fusion',
  'services/context-replay',
  'tests/phase1',
  'tests/phase2',
  'tests/phase3',
  'tests/phase4',
  'tests/phase4_1',
  'tests/phase5',
  'tests/phase5_2a',
  'tests/phase5_2b',
  'tests/phase5_3',
  'tests/phase6',
  'tests/phase6_1',
  'tests/phase6_5',
  'tests/phase7',
  'tests/phase7_5',
  'tests/phase8',
  'tests/phase9',
  'tests/phase9_1',
  'tests/phase10',
  'docs',
  '.agents',
];

export const PROTECTED_FILES = ['AGENTS.md', 'package-lock.json'];

const ALL_PROTECTED_PATHS = [...PROTECTED_ROOTS, ...PROTECTED_FILES];

export const DEFAULT_BASELINE_TAG = 'phase5.3-accepted';

/**
 * Pinned commit SHA-1 for known immutable baseline tags so accidental or malicious
 * tag re-pointing (`git tag -f`) is detected immediately.
 */
export const PINNED_TAG_COMMITS = Object.freeze({
  'phase5.3-accepted': '5eabb6c042138b3ed85a0f8397016b6e6008dc62',
  'phase10-accepted': 'ec1798c2104f761f34e92143c60c5aff1802bc33',
  'phase9.1-accepted': '348ef9d3ef7f0b6f6f144ab47cd7b0be460211c3',
  'phase9-accepted': '749ed33458029b7d03c022132f9e62b0f3df2e6a',
  'phase8-accepted': '3e297a52cfb039660be814c7f45ededae2a569b9',
  'phase7.5-accepted': 'e8e65f1d501987c544cd8aae91ad1f28b9153c1e',
  'phase7-accepted': '90916e9d8055c7072b47b90a215e90b029aec11b',
  'phase6.5-accepted': '51eb116b357f0b1ac57f0250d413a44717b95ac1',
  'phase6.1-accepted': 'e1f3e342c1a796e80e4d0602282e6535697ac6de',
  'phase6-accepted': '255492763c92ad4a3fa7358d28d3547bf9cd1dee',
  'phase5.2b-v2-accepted': 'd11c205330a022f02749613399218af506b1f292',
  'phase5.2b-accepted': '2c1d90b56e51b68385d00c1ae6debb461cd19d53',
  'phase5.2a-accepted': '5406fe17eb1c9ebbb172946cca3494766c1600c7',
  'phase4.1-accepted': 'be43d9d6849bec40aaedb6c18340882d5b2999da',
  'phase5.1-accepted': '69adcaf6cb2c3e543d64b76bd855343d79ad7b0b',
  'baseline-m1-phase5.0': '356d296cb345553de9dfe400aa6a534e5f36e4fa',
});

function parseArgs(argv) {
  let tag = DEFAULT_BASELINE_TAG;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tag') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
        console.error('ERROR: --tag requires a tag name argument.');
        process.exit(2);
      }
      tag = argv[++i];
    } else if (arg.startsWith('--tag=')) {
      tag = arg.slice('--tag='.length);
      if (!tag) {
        console.error('ERROR: --tag= requires a non-empty tag name.');
        process.exit(2);
      }
    } else {
      console.error(`ERROR: Unknown argument "${arg}". Usage: --tag <tag-name>`);
      process.exit(2);
    }
  }
  return { tag };
}

function runGit(args, cwd) {
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });
}

function main() {
  const { tag } = parseArgs(process.argv.slice(2));

  // Resolve repository / worktree root
  const topRes = runGit(['rev-parse', '--show-toplevel'], process.cwd());
  if (topRes.status !== 0) {
    console.error('PROTECTED_BASELINE_TAG_VERIFICATION: FAIL — Not inside a git repository');
    if (topRes.stderr) console.error(topRes.stderr.trim());
    process.exit(2);
  }
  const repoRoot = topRes.stdout.trim();

  // (i) Verify tag exists and resolve tag object + commit SHA
  const tagRef = `refs/tags/${tag}`;
  const tagObjRes = runGit(['rev-parse', '--verify', '--quiet', tagRef], repoRoot);
  if (tagObjRes.status !== 0 || !tagObjRes.stdout.trim()) {
    console.error(`PROTECTED_BASELINE_TAG_VERIFICATION: FAIL — Tag "${tag}" does not exist (${tagRef})`);
    process.exit(2);
  }
  const tagObjectSha = tagObjRes.stdout.trim();

  const commitRes = runGit(['rev-parse', '--verify', '--quiet', `${tagRef}^{commit}`], repoRoot);
  if (commitRes.status !== 0 || !commitRes.stdout.trim()) {
    console.error(`PROTECTED_BASELINE_TAG_VERIFICATION: FAIL — Tag "${tag}" does not resolve to a commit`);
    process.exit(2);
  }
  const tagCommitSha = commitRes.stdout.trim();

  // Verify pinned commit for known baseline tags (detects tag re-pointing / mutation)
  if (Object.prototype.hasOwnProperty.call(PINNED_TAG_COMMITS, tag)) {
    const expectedCommit = PINNED_TAG_COMMITS[tag];
    if (tagCommitSha !== expectedCommit) {
      console.error(
        `PROTECTED_BASELINE_TAG_VERIFICATION: FAIL — Tag "${tag}" points to unexpected commit (tag may have been moved!)`,
      );
      console.error(`  Expected commit: ${expectedCommit}`);
      console.error(`  Actual commit:   ${tagCommitSha}`);
      process.exit(1);
    }
  }

  console.log(`Repository root: ${repoRoot}`);
  console.log(`Tag: ${tag}`);
  console.log(`Tag object: ${tagObjectSha}`);
  console.log(`Resolved commit: ${tagCommitSha}`);
  if (Object.prototype.hasOwnProperty.call(PINNED_TAG_COMMITS, tag)) {
    console.log(`Pinned commit verified: ${PINNED_TAG_COMMITS[tag]}`);
  }
  console.log(`Protected roots (${PROTECTED_ROOTS.length}): ${PROTECTED_ROOTS.join(', ')}`);
  console.log(`Protected files (${PROTECTED_FILES.length}): ${PROTECTED_FILES.join(', ')}`);

  // (ii) Tracked diff against tag across all protected roots/files (no renames)
  const diffRes = runGit(
    ['diff', '--name-status', '--no-renames', tagCommitSha, '--', ...ALL_PROTECTED_PATHS],
    repoRoot,
  );
  if (diffRes.status !== 0) {
    console.error('PROTECTED_BASELINE_TAG_VERIFICATION: FAIL — git diff execution error');
    if (diffRes.stderr) console.error(diffRes.stderr.trim());
    process.exit(2);
  }
  const diffExceptions = diffRes.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  // (iii) Untracked files inside protected roots/files (respecting .gitignore)
  const untrackedRes = runGit(
    ['ls-files', '--others', '--exclude-standard', '--', ...ALL_PROTECTED_PATHS],
    repoRoot,
  );
  if (untrackedRes.status !== 0) {
    console.error('PROTECTED_BASELINE_TAG_VERIFICATION: FAIL — git ls-files execution error');
    if (untrackedRes.stderr) console.error(untrackedRes.stderr.trim());
    process.exit(2);
  }
  const untrackedExceptions = untrackedRes.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  // (iv) Report summary and any exceptions
  console.log(`Tracked diff exceptions: ${diffExceptions.length}`);
  console.log(`Untracked exceptions: ${untrackedExceptions.length}`);

  if (diffExceptions.length > 0 || untrackedExceptions.length > 0) {
    if (diffExceptions.length > 0) {
      console.error('--- Tracked diff exceptions ---');
      for (const line of diffExceptions) console.error(`  ${line}`);
    }
    if (untrackedExceptions.length > 0) {
      console.error('--- Untracked exceptions in protected roots ---');
      for (const file of untrackedExceptions) console.error(`  ?? ${file}`);
    }
    console.error('PROTECTED_BASELINE_TAG_VERIFICATION: FAIL');
    process.exit(1);
  }

  console.log('PROTECTED_BASELINE_TAG_VERIFICATION: PASS');
  process.exit(0);
}

main();
