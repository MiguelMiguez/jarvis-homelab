import { describe, expect, it } from 'vitest';
import {
  appendTranscript,
  base64ToBytes,
  bytesToBase64,
  createAudioBlob,
  createSilentWavBytes,
  encodePcm16Wav,
  formatRecordingLimit,
  maxSampleCount,
  normalizeAudioMimeType,
  playbackError,
  VoiceError,
  wavByteLength,
} from './audio';

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));

describe('encodePcm16Wav', () => {
  it('writes a valid RIFF/WAVE PCM 16-bit mono header', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1]);
    const bytes = encodePcm16Wav(samples, 16_000);
    const view = new DataView(bytes.buffer);

    expect(bytes.length).toBe(44 + samples.length * 2);
    expect(bytes.length).toBe(wavByteLength(samples.length));
    expect(ascii(bytes, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + samples.length * 2);
    expect(ascii(bytes, 8, 4)).toBe('WAVE');
    expect(ascii(bytes, 12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000); // byte rate
    expect(view.getUint16(32, true)).toBe(2); // block align
    expect(view.getUint16(34, true)).toBe(16); // bits per sample
    expect(ascii(bytes, 36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
  });

  it('encodes samples little-endian and clamps out-of-range values', () => {
    const bytes = encodePcm16Wav(new Float32Array([0, 1, -1, 2, -2]), 16_000);
    const view = new DataView(bytes.buffer);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(0x7fff);
    expect(view.getInt16(48, true)).toBe(-0x8000);
    expect(view.getInt16(50, true)).toBe(0x7fff);
    expect(view.getInt16(52, true)).toBe(-0x8000);
  });

  it('produces a header-only file for empty input', () => {
    const bytes = encodePcm16Wav(new Float32Array(0), 16_000);
    expect(bytes.length).toBe(44);
    expect(new DataView(bytes.buffer).getUint32(40, true)).toBe(0);
  });
});

describe('voice limits', () => {
  it('60 s at 16 kHz fits under the API payload limit', () => {
    expect(maxSampleCount(16_000, 60_000, 2_500_000)).toBe(960_000);
    expect(wavByteLength(maxSampleCount())).toBeLessThanOrEqual(2_500_000);
  });

  it('caps by payload size when the time limit would exceed it', () => {
    expect(maxSampleCount(16_000, 120_000, 2_500_000)).toBe(Math.floor((2_500_000 - 44) / 2));
  });

  it('formats the recording limit for labels', () => {
    expect(formatRecordingLimit(60_000)).toBe('60 s');
    expect(formatRecordingLimit(30_000)).toBe('30 s');
    expect(formatRecordingLimit(90_000)).toBe('1 min 30 s');
    expect(formatRecordingLimit(120_000)).toBe('2 min');
  });
});

describe('bytesToBase64', () => {
  it('matches a naive per-byte encoding for chunked input', () => {
    const bytes = new Uint8Array(0x8000 * 2 + 3).map((_, i) => i % 256);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    expect(bytesToBase64(bytes)).toBe(btoa(binary));
  });
});

describe('appendTranscript', () => {
  it('sets the transcript on an empty draft and appends with a space otherwise', () => {
    expect(appendTranscript('', ' hola ', 100)).toBe('hola');
    expect(appendTranscript('Decime   ', 'la hora', 100)).toBe('Decime la hora');
  });

  it('ignores empty transcripts and respects the max length', () => {
    expect(appendTranscript('texto', '   ', 100)).toBe('texto');
    expect(appendTranscript('abc', 'defgh', 6)).toBe('abc de');
  });
});

describe('createSilentWavBytes', () => {
  it('encodes a short, all-silent WAV with the requested duration and sample rate', () => {
    const bytes = createSilentWavBytes(100, 8_000);
    const view = new DataView(bytes.buffer);
    expect(ascii(bytes, 0, 4)).toBe('RIFF');
    expect(view.getUint32(24, true)).toBe(8_000);
    expect(view.getUint32(40, true)).toBe(800 * 2);
    expect(bytes.subarray(44).every((byte) => byte === 0)).toBe(true);
  });

  it('always contains at least one sample', () => {
    expect(createSilentWavBytes(0, 8_000).length).toBe(wavByteLength(1));
  });
});

describe('base64ToBytes', () => {
  it('roundtrips with bytesToBase64 (including chunked input)', () => {
    const bytes = new Uint8Array(0x8000 * 2 + 7).map((_, i) => (i * 31) % 256);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    expect(base64ToBytes('')).toEqual(new Uint8Array(0));
  });

  it('throws a VoiceError on malformed base64', () => {
    expect(() => base64ToBytes('not base64!!')).toThrow(VoiceError);
  });
});

describe('normalizeAudioMimeType', () => {
  it('accepts audio/* types and drops parameters', () => {
    expect(normalizeAudioMimeType('audio/wav')).toBe('audio/wav');
    expect(normalizeAudioMimeType('audio/x-wav')).toBe('audio/x-wav');
    expect(normalizeAudioMimeType('Audio/MPEG')).toBe('audio/mpeg');
    expect(normalizeAudioMimeType('audio/ogg; codecs=opus')).toBe('audio/ogg');
    expect(normalizeAudioMimeType('audio/vnd.wave+x.y-z')).toBe('audio/vnd.wave+x.y-z');
  });

  it('rejects non-audio or malformed types', () => {
    expect(normalizeAudioMimeType('')).toBeNull();
    expect(normalizeAudioMimeType('text/html')).toBeNull();
    expect(normalizeAudioMimeType('video/mp4')).toBeNull();
    expect(normalizeAudioMimeType('audio/')).toBeNull();
    expect(normalizeAudioMimeType('audio/wav/x')).toBeNull();
    expect(normalizeAudioMimeType('audio/wav,<script>')).toBeNull();
    expect(normalizeAudioMimeType(`audio/${'a'.repeat(65)}`)).toBeNull();
  });
});

describe('createAudioBlob', () => {
  it('builds a typed blob with the decoded bytes', async () => {
    const bytes = createSilentWavBytes(10, 8_000);
    const blob = createAudioBlob(bytesToBase64(bytes), 'audio/wav; rate=8000');
    expect(blob.type).toBe('audio/wav');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  });

  it('throws the generic playback VoiceError for a non-audio MIME type', () => {
    expect(() => createAudioBlob('AAAA', 'text/html')).toThrow(
      new VoiceError('No se pudo reproducir el audio.'),
    );
  });
});

describe('playbackError', () => {
  it('asks the user to tap again when autoplay is blocked', () => {
    const error = playbackError(new DOMException('blocked', 'NotAllowedError'));
    expect(error.message).toBe('El navegador bloqueó el audio. Tocá de nuevo el botón para reproducir.');
    expect(error.cause).toBeInstanceOf(DOMException);
  });

  it('uses a generic message for other failures', () => {
    expect(playbackError(new DOMException('bad', 'NotSupportedError')).message).toBe('No se pudo reproducir el audio.');
    expect(playbackError('x').message).toBe('No se pudo reproducir el audio.');
  });
});
