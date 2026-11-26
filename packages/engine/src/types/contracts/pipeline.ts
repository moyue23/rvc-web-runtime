import type { EngineState } from "../runtime/runtime";
import type { SessionBackend } from "../../model/sessionFactory";

/**
 * External input files for one pipeline run.
 */
export type PipelineFiles = {
  model: File;
  audio: File;
  contentVec: File;
  rmvpe: File;
  index?: File;
};

/**
 * Events emitted by the pipeline to report observable milestones.
 */
export type PipelineEvent =
  | { type: "stage"; stage: EngineState }
  | { type: "chunk"; current: number; total: number };

/**
 * Optional callbacks for observing pipeline state and chunk progress.
 */
export type PipelineCallbacks = {
  onEvent?: (event: PipelineEvent) => void;
};

/**
 * Pipeline runtime options.
 */
export interface PipelineOptions {
  speakerId?: number;
  chunkDuration?: number;
  padDuration?: number;
  inputSampleRate?: number;
  outputSampleRate?: number;
  pitchShift?: number;
  /** Enable F0 median filtering for pitch smoothing (default: true) */
  medianFilter?: boolean;
  /** Window size for median filter (must be odd, default: 3) */
  medianFilterWindow?: number;
  /** Use aggressive median filtering (larger window, stronger smoothing) */
  aggressiveMedianFilter?: boolean;
  /** Backend for the RVC voice model (default: "wasm") */
  rvcBackend?: SessionBackend;
  /** Backend for ContentVec feature extraction (default: "wasm") */
  contentVecBackend?: SessionBackend;
  /** Backend for RMVPE pitch estimation (default: "wasm") */
  rmvpeBackend?: SessionBackend;
  /**
   * Index retrieval blend ratio (0-1).
   * 0 = no retrieval, 1 = full replacement with index features.
   * Requires `PipelineFiles.index` to be provided.
   * @defaultValue 0
   */
  indexRate?: number;
  /**
   * Maximum allowed input audio duration in seconds.
   * Audio exceeding this limit will be rejected before processing.
   * Set to 0 or Infinity to disable (not recommended).
   * @defaultValue 600 (10 minutes)
   */
  maxAudioDuration?: number;
  /**
   * Delay in milliseconds between processing each chunk.
   * Gives the GPU/CPU time to recover and prevents system freeze
   * when processing long audio.
   * @defaultValue 50
   */
  chunkDelayMs?: number;
}
