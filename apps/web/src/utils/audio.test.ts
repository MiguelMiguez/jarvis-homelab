import { describe, expect, it } from 'vitest';
import {
  appendTranscript,
  bytesToBase64,
  encodePcm16Wav,
  formatRecordingLimit,
  maxSampleCount,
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
