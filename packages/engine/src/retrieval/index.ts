export type { IndexData, IndexLoadResult, RetrieveOptions } from "./types";

import type { HubertFeatures } from "../feature/types";
import type { IndexData, IndexLoadResult, RetrieveOptions } from "./types";
import { parseIndex } from "./faiss-reader";

/**
 * Load and parse an index file (Faiss IVF,Flat or flat binary).
 */
export async function loadIndex(file: File): Promise<IndexLoadResult> {
  const buffer = await file.arrayBuffer();
  try {
    const { vectors, dims, numVectors } = parseIndex(buffer);
    return { vectors, dims, numVectors };
  } catch (err) {
    console.warn(
      `Failed to parse index file "${file.name}": ${(err as Error).message}`,
    );
    return undefined;
  }
}

/**
 * Top-k nearest neighbor search using cosine similarity (dot product).
 * Assumes index vectors are L2-normalized (Faiss IndexFlatIP convention).
 *
 * Returns arrays of [k] indices and scores for each query vector.
 */
function searchKnn(
  queries: Float32Array,
  index: Float32Array,
  dims: number,
  numQueries: number,
  k: number,
): { indices: Int32Array; scores: Float32Array } {
  const numVectors = index.length / dims;
  const outIdx = new Int32Array(numQueries * k);
  const outScores = new Float32Array(numQueries * k);

  for (let qi = 0; qi < numQueries; qi++) {
    const qOff = qi * dims;
    // Track top-k via insertion into sorted mini-buffer
    const topIdx = new Int32Array(k).fill(-1);
    const topScore = new Float32Array(k).fill(-Infinity);

    for (let vi = 0; vi < numVectors; vi++) {
      // Dot product
      let dot = 0;
      const vOff = vi * dims;
      for (let d = 0; d < dims; d++) {
        dot += queries[qOff + d] * index[vOff + d];
      }
      // Insert into top-k
      for (let j = 0; j < k; j++) {
        if (dot > topScore[j]) {
          // Shift down
          for (let m = k - 1; m > j; m--) {
            topScore[m] = topScore[m - 1];
            topIdx[m] = topIdx[m - 1];
          }
          topScore[j] = dot;
          topIdx[j] = vi;
          break;
        }
      }
    }

    const outOff = qi * k;
    for (let j = 0; j < k; j++) {
      outIdx[outOff + j] = topIdx[j];
      outScores[outOff + j] = topScore[j];
    }
  }

  return { indices: outIdx, scores: outScores };
}

/**
 * Apply retrieval-based feature replacement.
 *
 * For each frame:
 *   1. Find top-8 nearest neighbors in the index (cosine similarity)
 *   2. Weight by 1/score², normalize
 *   3. Weighted average of top-8 features
 *   4. Blend: output = retrieved * indexRate + original * (1 - indexRate)
 */
export function retrieveFeatures(
  features: HubertFeatures,
  indexData: IndexLoadResult,
  options: RetrieveOptions = {},
): HubertFeatures {
  const { indexRate = 0 } = options;

  if (!indexData || indexRate <= 0 || indexData.numVectors === 0) {
    return features;
  }

  const { vectors, dims, numVectors } = indexData;
  const frameCount = features.frameCount;
  const k = Math.min(8, numVectors);

  // Ensure features match index dimensions
  if (dims !== features.featureSize) {
    console.warn(
      `Index dimension (${dims}) != feature dimension (${features.featureSize}), skipping retrieval`,
    );
    return features;
  }

  const { indices, scores } = searchKnn(
    features.hiddenStates,
    vectors,
    dims,
    frameCount,
    k,
  );

  // Weighted average + blend
  const blended = new Float32Array(frameCount * dims);
  const rate = Math.min(1, Math.max(0, indexRate));

  for (let fi = 0; fi < frameCount; fi++) {
    const outOff = fi * dims;
    const srcOff = fi * dims;
    const topOff = fi * k;

    if (k === 0) {
      // No results — copy original
      for (let d = 0; d < dims; d++) {
        blended[outOff + d] = features.hiddenStates[srcOff + d];
      }
      continue;
    }

    // Compute weights: 1/score², normalize
    let totalWeight = 0;
    const weights = new Float32Array(k);
    for (let j = 0; j < k; j++) {
      const s = scores[topOff + j];
      if (s <= 0) {
        weights[j] = 0;
      } else {
        weights[j] = 1 / (s * s);
        totalWeight += weights[j];
      }
    }

    if (totalWeight > 0) {
      for (let j = 0; j < k; j++) {
        weights[j] /= totalWeight;
      }

      // Weighted average of retrieved vectors
      const retrieved = new Float32Array(dims);
      for (let j = 0; j < k; j++) {
        const idx = indices[topOff + j];
        if (idx < 0) continue;
        const vOff = idx * dims;
        const w = weights[j];
        for (let d = 0; d < dims; d++) {
          retrieved[d] += vectors[vOff + d] * w;
        }
      }

      // Blend
      for (let d = 0; d < dims; d++) {
        blended[outOff + d] =
          retrieved[d] * rate + features.hiddenStates[srcOff + d] * (1 - rate);
      }
    } else {
      // All zero scores — copy original
      for (let d = 0; d < dims; d++) {
        blended[outOff + d] = features.hiddenStates[srcOff + d];
      }
    }
  }

  return {
    ...features,
    hiddenStates: blended,
  };
}
