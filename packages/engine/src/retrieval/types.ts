/**
 * Parsed index data ready for vector search.
 * Raw vectors in row-major order: [numVectors * dims] float32.
 */
export interface IndexData {
  vectors: Float32Array;
  dims: number;
  numVectors: number;
}

/**
 * Result of loading an index file.
 * `undefined` means no index was provided.
 */
export type IndexLoadResult = IndexData | undefined;

/**
 * Options for the retrieval step.
 */
export interface RetrieveOptions {
  /**
   * Blend ratio between retrieved features and original features.
   * 0 = no retrieval (original), 1 = full replacement.
   * @defaultValue 0
   */
  indexRate?: number;
}
