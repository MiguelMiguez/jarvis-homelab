import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import net from 'node:net';
import { AppConfigService } from '../config/app-config.service.js';
import { buildWav, type PcmAudio } from './wav-utils.js';

export interface WyomingEvent {
  type: string;
  data?: Record<string, unknown>;
  payload?: Buffer;
}

const CHUNK_BYTES = 4096;
const DEFAULT_TIMEOUT_MS = 30_000;

/** Serializes a single Wyoming protocol event (header JSON line + optional data + optional binary payload). */
export function encodeWyomingEvent(event: WyomingEvent): Buffer {
  const dataBuf = event.data && Object.keys(event.data).length > 0 ? Buffer.from(JSON.stringify(event.data), 'utf8') : null;
  const payloadBuf = event.payload && event.payload.length > 0 ? event.payload : null;
  const header: Record<string, unknown> = { type: event.type };
  if (dataBuf) header.data_length = dataBuf.length;
  if (payloadBuf) header.payload_length = payloadBuf.length;
  const headerBuf = Buffer.from(`${JSON.stringify(header)}\n`, 'utf8');
  return Buffer.concat([headerBuf, ...(dataBuf ? [dataBuf] : []), ...(payloadBuf ? [payloadBuf] : [])]);
}

/** Incremental parser for incoming Wyoming TCP frames. */
export class WyomingFrameReader {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): WyomingEvent[] {
    this.buffer = this.buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.buffer, chunk]);
    const events: WyomingEvent[] = [];

    while (true) {
      const nl = this.buffer.indexOf(0x0a);
      if (nl === -1) break;

      const headerLine = this.buffer.subarray(0, nl).toString('utf8');
      const header = JSON.parse(headerLine) as {
        type: string;
        data?: Record<string, unknown>;
        data_length?: number;
        payload_length?: number;
      };
      const dataLen = header.data_length ?? 0;
      const payloadLen = header.payload_length ?? 0;
      const totalLen = nl + 1 + dataLen + payloadLen;
      if (this.buffer.length < totalLen) break;

      let data = header.data;
      if (dataLen > 0) {
        const rawData = this.buffer.subarray(nl + 1, nl + 1 + dataLen).toString('utf8');
        data = { ...data, ...(JSON.parse(rawData) as Record<string, unknown>) };
      }
      const payload = payloadLen > 0 ? Buffer.from(this.buffer.subarray(nl + 1 + dataLen, totalLen)) : undefined;
      this.buffer = this.buffer.subarray(totalLen);
      events.push({ type: header.type, data, payload });
    }

    return events;
  }
}

/**
 * Local-only Wyoming TCP client for faster-whisper (STT) and Piper (TTS) (ADR-0008).
 * Audio never leaves the homelab.
 */
@Injectable()
export class WyomingClient {
  constructor(private readonly config: AppConfigService) {}

  get status() {
    const v = this.config.voice;
    return {
      sttConfigured: v.stt !== null,
      ttsConfigured: v.tts !== null,
      wakeWordConfigured: v.wakeWord !== null,
      satelliteConfigured: v.satellite !== null,
      visionConfigured: this.config.vision !== null,
    };
  }

  async transcribe(audio: PcmAudio, language = 'es', timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
    const target = this.config.voice.stt;
    if (!target) {
      throw new ServiceUnavailableException('STT local (Wyoming faster-whisper) no está configurado.');
    }

    return this.runSession<string>(target.host, target.port, timeoutMs, (socket, resolve, reject) => {
      const reader = new WyomingFrameReader();
      socket.on('data', (chunk: Buffer) => {
        try {
          for (const ev of reader.push(chunk)) {
            if (ev.type === 'transcript') {
              const text = typeof ev.data?.text === 'string' ? ev.data.text.trim() : '';
              resolve(text);
              return;
            }
            if (ev.type === 'error') {
              reject(new ServiceUnavailableException(`Wyoming STT error: ${String(ev.data?.text ?? 'unknown')}`));
              return;
            }
          }
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Malformed Wyoming STT frame'));
        }
      });

      socket.write(encodeWyomingEvent({ type: 'transcribe', data: { language } }));
      socket.write(
        encodeWyomingEvent({
          type: 'audio-start',
          data: { rate: audio.rate, width: audio.width, channels: audio.channels },
        }),
      );
      for (let offset = 0; offset < audio.pcm.length; offset += CHUNK_BYTES) {
        const slice = audio.pcm.subarray(offset, Math.min(offset + CHUNK_BYTES, audio.pcm.length));
        socket.write(
          encodeWyomingEvent({
            type: 'audio-chunk',
            data: { rate: audio.rate, width: audio.width, channels: audio.channels },
            payload: slice,
          }),
        );
      }
      socket.write(encodeWyomingEvent({ type: 'audio-stop' }));
    });
  }

  async synthesize(text: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Buffer> {
    const target = this.config.voice.tts;
    if (!target) {
      throw new ServiceUnavailableException('TTS local (Wyoming Piper) no está configurado.');
    }

    return this.runSession<Buffer>(target.host, target.port, timeoutMs, (socket, resolve, reject) => {
      const reader = new WyomingFrameReader();
      const chunks: Buffer[] = [];
      let rate = 22_050;
      let width = 2;
      let channels = 1;

      socket.on('data', (chunk: Buffer) => {
        try {
          for (const ev of reader.push(chunk)) {
            if (ev.type === 'audio-start' && ev.data) {
              if (typeof ev.data.rate === 'number') rate = ev.data.rate;
              if (typeof ev.data.width === 'number') width = ev.data.width;
              if (typeof ev.data.channels === 'number') channels = ev.data.channels;
            } else if (ev.type === 'audio-chunk' && ev.payload) {
              chunks.push(ev.payload);
            } else if (ev.type === 'audio-stop') {
              resolve(buildWav(Buffer.concat(chunks), rate, width, channels));
              return;
            } else if (ev.type === 'error') {
              reject(new ServiceUnavailableException(`Wyoming TTS error: ${String(ev.data?.text ?? 'unknown')}`));
              return;
            }
          }
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Malformed Wyoming TTS frame'));
        }
      });

      socket.write(encodeWyomingEvent({ type: 'synthesize', data: { text } }));
    });
  }

  private runSession<T>(
    host: string,
    port: number,
    timeoutMs: number,
    handler: (socket: net.Socket, resolve: (val: T) => void, reject: (err: Error) => void) => void,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const socket = net.createConnection({ host, port });

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        fn();
      };

      const timer = setTimeout(() => {
        finish(() => reject(new ServiceUnavailableException('Timeout comunicando con el servicio Wyoming local.')));
      }, timeoutMs);

      socket.on('error', () => {
        finish(() => reject(new ServiceUnavailableException('No se pudo conectar con el servicio Wyoming local.')));
      });

      socket.on('end', () => {
        if (!settled) {
          finish(() => reject(new ServiceUnavailableException('Conexión Wyoming cerrada antes de completar.')));
        }
      });

      socket.on('connect', () => {
        handler(
          socket,
          (value) => finish(() => resolve(value)),
          (err) => finish(() => reject(err)),
        );
      });
    });
  }
}
