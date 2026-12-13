import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { compareIdentifier, sha256Canonical } from './CanonicalHashUtils.js';
import type { TimestampSourceUnit } from './DataQualityReport.js';

export const DATASET_MANIFEST_SCHEMA_VERSION = 'data-v1.0.0' as const;

export const IGNORED_KLINE_COLUMNS: readonly string[] = Object.freeze([
  'taker_buy_base_asset_volume',
  'taker_buy_quote_asset_volume',
  'ignore',
]);

export const IGNORED_KLINE_COLUMNS_WITH_FLOW: readonly string[] = Object.freeze([
  'ignore',
]);

export interface DatasetFileManifestEntry {
  readonly filename: string;
  readonly byte_length: number;
  readonly sha256_raw: string;
  readonly source_timestamp_unit: TimestampSourceUnit;
  readonly header_present: boolean;
  readonly row_count: number;
  readonly first_start_time_us: number | null;
  readonly last_start_time_us: number | null;
  readonly close_time_mismatch_count: number;
  readonly ignored_columns: readonly string[];
}

export interface DatasetManifest {
  readonly manifest_schema_version: typeof DATASET_MANIFEST_SCHEMA_VERSION;
  readonly instrument: string;
  readonly interval: string;
  readonly interval_us: number;
  readonly ignored_columns: readonly string[];
  readonly files: readonly DatasetFileManifestEntry[];
  readonly dataset_identity_raw: string;
}

export interface DevPartitionIdentityParams {
  readonly dataset_identity_raw: string;
  readonly partition: 'DEV';
  readonly start_time_us_inclusive: number;
  readonly end_time_us_exclusive: number;
  readonly excluded_holdout_sha256: string;
}

export interface HoldoutPartitionIdentityParams {
  readonly dataset_identity_raw: string;
  readonly partition: 'HOLDOUT';
  readonly start_time_us_inclusive: number;
  readonly end_time_us_exclusive: number;
}

export type PartitionIdentityParams =
  | DevPartitionIdentityParams
  | HoldoutPartitionIdentityParams;

/**
 * Computes `dataset_identity_raw` = SHA-256 over the sequential concatenation of raw file bytes
 * ordered by UTF-16 code-unit lexical filename order (streaming; zero full-file buffering).
 */
export async function computeDatasetIdentityRaw(filePaths: readonly string[]): Promise<string> {
  const sorted = [...filePaths].sort((a, b) =>
    compareIdentifier(path.basename(a), path.basename(b)),
  );
  const hash = createHash('sha256');
  for (const fp of sorted) {
    const stream = fs.createReadStream(fp);
    for await (const chunk of stream) {
      hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  return hash.digest('hex');
}

/**
 * Computes deterministic partition dataset identity (`DEV` or `HOLDOUT`) per D2 design:
 *   DEV:     sha256Canonical({ dataset_identity_raw, partition: 'DEV', start_time_us_inclusive, end_time_us_exclusive, excluded_holdout_sha256 })
 *   HOLDOUT: sha256Canonical({ dataset_identity_raw, partition: 'HOLDOUT', start_time_us_inclusive, end_time_us_exclusive })
 */
export function computePartitionDatasetIdentity(params: PartitionIdentityParams): string {
  if (params.partition === 'DEV') {
    return sha256Canonical({
      dataset_identity_raw: params.dataset_identity_raw,
      partition: 'DEV',
      start_time_us_inclusive: params.start_time_us_inclusive,
      end_time_us_exclusive: params.end_time_us_exclusive,
      excluded_holdout_sha256: params.excluded_holdout_sha256,
    });
  }
  return sha256Canonical({
    dataset_identity_raw: params.dataset_identity_raw,
    partition: 'HOLDOUT',
    start_time_us_inclusive: params.start_time_us_inclusive,
    end_time_us_exclusive: params.end_time_us_exclusive,
  });
}
