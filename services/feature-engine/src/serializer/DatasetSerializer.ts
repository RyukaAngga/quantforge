import { DatasetExport } from '../types.js';

export class DatasetSerializer {
  /**
   * Serializes a DatasetExport container to a deterministic JSON string.
   */
  static serialize(dataset: DatasetExport, indent: number = 2): string {
    return JSON.stringify(dataset, null, indent);
  }

  /**
   * Deserializes a JSON string into a validated DatasetExport container.
   */
  static deserialize(jsonString: string): DatasetExport {
    const parsed = JSON.parse(jsonString);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('DatasetSerializer: invalid dataset JSON structure.');
    }
    if (!parsed.metadata || !Array.isArray(parsed.rows)) {
      throw new Error('DatasetSerializer: missing required metadata or rows fields.');
    }
    return parsed as DatasetExport;
  }

  /**
   * Checks whether two dataset exports have identical content and identical dataset identity.
   * Compares dataset identity, row count, and row feature/target vectors.
   */
  static isDeterministicMatch(a: DatasetExport, b: DatasetExport): boolean {
    if (a.metadata.dataset_identity !== b.metadata.dataset_identity) {
      return false;
    }
    if (a.rows.length !== b.rows.length) {
      return false;
    }

    for (let i = 0; i < a.rows.length; i++) {
      const rowA = a.rows[i];
      const rowB = b.rows[i];

      if (rowA.timestamp_us !== rowB.timestamp_us) return false;
      if (rowA.split_type !== rowB.split_type) return false;
      if (rowA.exclusion_reason !== rowB.exclusion_reason) return false;
      if (rowA.is_ml_ready !== rowB.is_ml_ready) return false;
      if (rowA.target_continuous !== rowB.target_continuous) return false;
      if (rowA.target_class !== rowB.target_class) return false;

      const keysA = Object.keys(rowA.features).sort();
      const keysB = Object.keys(rowB.features).sort();
      if (keysA.length !== keysB.length) return false;

      for (let k = 0; k < keysA.length; k++) {
        const key = keysA[k];
        if (key !== keysB[k]) return false;
        if (rowA.features[key] !== rowB.features[key]) return false;
      }
    }

    return true;
  }
}
