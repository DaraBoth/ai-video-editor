/**
 * Whisper via Transformers.js — zero-server local transcription (§ stack).
 * WebGPU backend when available, WASM otherwise. Models stream from the HF
 * hub on first use (CORS fetches — fine under COEP) and are cached by the
 * browser Cache API afterwards.
 */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

env.allowLocalModels = false;

export type WhisperSize = 'tiny' | 'base' | 'small';
export type WhisperDevice = 'webgpu' | 'wasm';

export interface TranscribedWord {
  text: string;
  startUs: number;
  endUs: number;
}

export interface TranscriptResult {
  text: string;
  words: TranscribedWord[];
  language?: string;
}

export interface ModelProgress {
  pct: number;
  message: string;
}

let asrPromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
let loadedKey = '';

export function getAsr(
  size: WhisperSize,
  device: WhisperDevice,
  onProgress?: (progress: ModelProgress) => void,
): Promise<AutomaticSpeechRecognitionPipeline> {
  const key = `${size}:${device}`;
  if (asrPromise && loadedKey === key) return asrPromise;

  loadedKey = key;
  // transformers.js pipeline() overloads exceed TS's union complexity budget —
  // call through a narrowed signature instead.
  const createPipeline = pipeline as unknown as (
    task: string,
    model: string,
    options: Record<string, unknown>,
  ) => Promise<AutomaticSpeechRecognitionPipeline>;

  // `_timestamped` exports carry cross-attentions — required for
  // return_timestamps: 'word' (plain exports throw at inference time).
  asrPromise = createPipeline('automatic-speech-recognition', `onnx-community/whisper-${size}_timestamped`, {
    device,
    dtype: device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
    progress_callback: (info: unknown) => {
      const p = info as { status?: string; file?: string; progress?: number };
      if (p.status === 'progress' && typeof p.progress === 'number') {
        onProgress?.({
          pct: Math.round(p.progress),
          message: `downloading ${p.file ?? 'model'}`,
        });
      }
    },
  });
  return asrPromise;
}

interface AsrChunk {
  text: string;
  timestamp: [number, number | null];
}

export async function transcribePcm(
  asr: AutomaticSpeechRecognitionPipeline,
  pcm: Float32Array,
): Promise<TranscriptResult> {
  const output = (await asr(pcm, {
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: 'word',
  })) as { text: string; chunks?: AsrChunk[] };

  const words: TranscribedWord[] = [];
  let lastEndS = 0;
  for (const chunk of output.chunks ?? []) {
    const text = chunk.text.trim();
    if (!text) continue;
    const startS = chunk.timestamp[0] ?? lastEndS;
    const endS = chunk.timestamp[1] ?? startS + 0.25;
    lastEndS = endS;
    words.push({
      text,
      startUs: Math.round(startS * 1_000_000),
      endUs: Math.round(endS * 1_000_000),
    });
  }

  return { text: output.text.trim(), words };
}
