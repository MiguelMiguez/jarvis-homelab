import { VOICE_LIMITS } from '../config/limits';

/** Error whose message is safe to show to the user as-is (Spanish). */
export class VoiceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'VoiceError';
  }
}

export function isVoiceError(error: unknown): error is VoiceError {
  return error instanceof VoiceError;
}

const WAV_HEADER_BYTES = 44;
const BYTES_PER_SAMPLE = 2;

/** Total size of a mono PCM 16-bit WAV with `sampleCount` samples. */
export function wavByteLength(sampleCount: number): number {
  return WAV_HEADER_BYTES + sampleCount * BYTES_PER_SAMPLE;
}

/** Max samples that fit both the recording time limit and the API payload limit. */
export function maxSampleCount(
  sampleRate: number = VOICE_LIMITS.sampleRate,
  maxRecordingMs: number = VOICE_LIMITS.maxRecordingMs,
  maxWavBytes: number = VOICE_LIMITS.maxWavBytes,
): number {
  const byTime = Math.floor((sampleRate * maxRecordingMs) / 1000);
  const byBytes = Math.floor((maxWavBytes - WAV_HEADER_BYTES) / BYTES_PER_SAMPLE);
  return Math.max(0, Math.min(byTime, byBytes));
}

/** Encodes mono float samples ([-1, 1], clamped) as a RIFF/WAVE PCM 16-bit little-endian file. */
export function encodePcm16Wav(samples: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const numSamples = samples.length;
  const dataBytes = numSamples * BYTES_PER_SAMPLE;
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * BYTES_PER_SAMPLE, true); // byte rate
  view.setUint16(32, BYTES_PER_SAMPLE, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = WAV_HEADER_BYTES;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += BYTES_PER_SAMPLE;
  }
  return new Uint8Array(buffer);
}

/** Base64 without blowing the call stack on large buffers (chunked String.fromCharCode). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Decodes standard base64 into bytes (inverse of bytesToBase64). Throws VoiceError on malformed
 * input so callers can surface it directly.
 */
export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  let binary: string;
  try {
    binary = atob(base64);
  } catch (cause) {
    throw new VoiceError('No se pudo reproducir el audio.', { cause });
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const AUDIO_MIME_PATTERN = /^audio\/[\w.+-]{1,64}$/;

/**
 * Returns the bare `audio/<subtype>` (lower-cased, parameters such as `;codecs=` dropped) when the
 * server-provided MIME type is a plausible audio type, otherwise `null`.
 */
export function normalizeAudioMimeType(mimeType: string): string | null {
  const essence = (mimeType.split(';', 1)[0] ?? '').trim().toLowerCase();
  return AUDIO_MIME_PATTERN.test(essence) ? essence : null;
}

/**
 * Builds a Blob of synthesized audio from base64 + server MIME type. Throws VoiceError when the
 * MIME type is not `audio/*` or the payload is not valid base64.
 */
export function createAudioBlob(audioBase64: string, mimeType: string): Blob {
  const type = normalizeAudioMimeType(mimeType);
  if (!type) throw new VoiceError('No se pudo reproducir el audio.');
  return new Blob([base64ToBytes(audioBase64)], { type });
}

/**
 * Bytes of a mono PCM 16-bit WAV containing only silence. Wrapped in a Blob object URL (CSP
 * `media-src 'self' blob:` forbids `data:`) and played synchronously inside a user gesture to unlock
 * an HTMLAudioElement before any network await, so the real clip can later play on the same element
 * under the browser autoplay policy.
 */
export function createSilentWavBytes(durationMs = 100, sampleRate = 8_000): Uint8Array<ArrayBuffer> {
  const sampleCount = Math.max(1, Math.round((sampleRate * durationMs) / 1000));
  return encodePcm16Wav(new Float32Array(sampleCount), sampleRate);
}

/** Maps an HTMLMediaElement.play() rejection to a user-facing Spanish VoiceError. */
export function playbackError(cause: unknown): VoiceError {
  const name = cause instanceof DOMException || cause instanceof Error ? cause.name : '';
  if (name === 'NotAllowedError') {
    return new VoiceError('El navegador bloqueó el audio. Tocá de nuevo el botón para reproducir.', { cause });
  }
  return new VoiceError('No se pudo reproducir el audio.', { cause });
}

/** Appends a dictated transcript to the current draft (space-separated), capped at `maxChars`. */
export function appendTranscript(draft: string, transcript: string, maxChars: number): string {
  const text = transcript.trim();
  if (!text) return draft;
  const base = draft.trimEnd();
  const joined = base ? `${base} ${text}` : text;
  return joined.slice(0, maxChars);
}

/** "60 s" / "1 min 30 s" for labels and tooltips. */
export function formatRecordingLimit(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0 || totalSeconds === 60) return `${totalSeconds} s`;
  return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds} s`;
}

/**
 * Browser-only: decodes a MediaRecorder blob (webm/ogg/mp4), downmixes + resamples to 16 kHz mono
 * and returns a base64 WAV, truncated to the voice limits. Throws VoiceError with a Spanish message.
 */
export async function recordingToWavBase64(blob: Blob): Promise<string> {
  if (blob.size === 0) throw new VoiceError('No se grabó audio. Intentá de nuevo.');
  if (typeof AudioContext === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    throw new VoiceError('Tu navegador no soporta el procesamiento de audio necesario para transcribir.');
  }

  const arrayBuffer = await blob.arrayBuffer();
  const audioCtx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
  } catch (cause) {
    throw new VoiceError(
      'Tu navegador no pudo decodificar el audio grabado (formato no soportado). Probá con otro navegador.',
      { cause },
    );
  } finally {
    void audioCtx.close().catch(() => undefined);
  }

  const { sampleRate } = VOICE_LIMITS;
  const targetLength = Math.min(Math.max(1, Math.ceil(decoded.duration * sampleRate)), maxSampleCount());
  let rendered: AudioBuffer;
  try {
    const offline = new OfflineAudioContext(1, targetLength, sampleRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    rendered = await offline.startRendering();
  } catch (cause) {
    throw new VoiceError('No se pudo convertir el audio grabado a 16 kHz.', { cause });
  }
  return bytesToBase64(encodePcm16Wav(rendered.getChannelData(0), sampleRate));
}
