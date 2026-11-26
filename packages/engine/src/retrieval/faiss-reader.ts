/**
 * Parse a Faiss IVF,Flat binary index file into flat vectors.
 *
 * Falls back to a simple flat binary format:
 *   [uint32 dims][uint32 count][float32 * dims * count]
 *
 * Faiss IVF,Flat binary format (little-endian):
 *   [File]  uint32 magic (0x78696146), uint32 ver_major, uint32 ver_minor
 *   [Index] uint64 this, string type_name, int64 d, int64 ntotal,
 *           int64 metric_type, float metric_arg, uint8 is_trained
 *   [IVF]   int64 nlist, int64 code_size
 *   [Lists] for each of nlist: uint64 size, int64[size] ids,
 *           uint64 codes_bytes, uint8[codes_bytes] codes
 *   [Quant] uint64 this, string "Flat", int64 d, int64 ntotal(=nlist),
 *           int64 metric_type, float metric_arg, uint8 is_trained,
 *           float32[ntotal * d] centroids
 *
 * Reconstruction: vector[i] = centroids[list_i] + residual_code[i]
 */

const FAISS_MAGIC = 0x78696146;

interface ParsedFaiss {
  vectors: Float32Array;
  dims: number;
  numVectors: number;
}

function readFaiss(buffer: ArrayBuffer): ParsedFaiss {
  const v = new DataView(buffer);
  let off = 0;

  const u32 = () => { const x = v.getUint32(off, true); off += 4; return x; };
  const u64 = () => {
    const lo = v.getUint32(off, true);
    const hi = v.getUint32(off + 4, true);
    off += 8;
    return hi * 0x100000000 + lo;
  };
  const i64 = () => {
    const lo = v.getUint32(off, true);
    const hi = v.getInt32(off + 4, true);
    off += 8;
    return hi * 0x100000000 + lo;
  };
  const f32 = () => { const x = v.getFloat32(off, true); off += 4; return x; };
  const readStr = () => {
    const len = u32();
    const s = new TextDecoder().decode(new Uint8Array(buffer, off, len));
    off += len;
    return s;
  };
  const readF32s = (n: number) => {
    const a = new Float32Array(buffer, off, n);
    off += n * 4;
    return a;
  };

  // File header
  if (u32() !== FAISS_MAGIC) throw new Error("Not a Faiss index file (bad magic)");
  u32(); u32(); // version

  // Index header
  u64(); // this_ptr
  const typeName = readStr();
  if (!typeName.startsWith("IVF")) {
    throw new Error(`Unsupported Faiss index type: "${typeName}". Only IVF,Flat is supported.`);
  }
  const dims = i64();
  const ntotal = i64();
  i64(); // metric_type
  f32();  // metric_arg
  off += 1; // is_trained (uint8)

  // IVF header
  const nlist = i64();
  const codeSize = i64(); // bytes per code

  // Read inverted lists — store per-list residuals
  const residuals: Float32Array[] = new Array(nlist);
  const listIds: Int32Array[] = new Array(nlist);

  for (let i = 0; i < nlist; i++) {
    const size = u64();
    if (size === 0) {
      residuals[i] = new Float32Array(0);
      listIds[i] = new Int32Array(0);
      continue;
    }
    // ids — int64 pairs, extract lo 32 bits
    const ids = new Int32Array(size);
    for (let j = 0; j < size; j++) {
      ids[j] = u32(); // lo 32 bits
      u32();          // hi 32 bits (discard)
    }
    listIds[i] = ids;

    // codes
    const codesBytes = u64();
    const floatsPerCode = codeSize / 4;
    residuals[i] = readF32s(size * floatsPerCode);
  }

  // Quantizer (Flat)
  u64();        // this_ptr
  readStr();    // "Flat"
  i64();        // d (should match dims)
  i64();        // ntotal (should equal nlist)
  i64();        // metric_type
  f32();        // metric_arg
  off += 1;     // is_trained
  const centroids = readF32s(nlist * dims);

  // Reconstruct: vector = centroid + residual
  const vectors = new Float32Array(ntotal * dims);
  let dst = 0;
  for (let listIdx = 0; listIdx < nlist; listIdx++) {
    const residual = residuals[listIdx];
    const listSize = residual.length / dims;
    const centroidOff = listIdx * dims;
    for (let j = 0; j < listSize; j++) {
      const base = j * dims;
      for (let k = 0; k < dims; k++) {
        vectors[dst++] = centroids[centroidOff + k] + residual[base + k];
      }
    }
  }

  return { vectors, dims, numVectors: ntotal };
}

function readFlatBinary(buffer: ArrayBuffer): ParsedFaiss {
  const header = new Uint32Array(buffer, 0, 2);
  const dims = header[0];
  const numVectors = header[1];
  const vectors = new Float32Array(buffer, 8, dims * numVectors);
  return { vectors, dims, numVectors };
}

export function parseIndex(buffer: ArrayBuffer): ParsedFaiss {
  // Try Faiss format first, fall back to flat binary
  if (buffer.byteLength < 4) throw new Error("Index file too small");

  const magic = new DataView(buffer).getUint32(0, true);
  if (magic === FAISS_MAGIC) return readFaiss(buffer);

  // Flat binary fallback: [uint32 dims][uint32 count][float32...]
  return readFlatBinary(buffer);
}
