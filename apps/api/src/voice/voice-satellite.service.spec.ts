import { EventEmitter } from 'node:events';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Response } from 'express';
import { vi } from 'vitest';
import { buildWav } from './wav-utils.js';
import {
  isWhisperHallucination,
  SATELLITE_CONVERSATION_TITLE,
  sanitizeForSpeech,
  stripWakeWordPrefix,
  VOICE_SESSION_IDLE_RESET_MS,
  VoiceSatelliteService,
} from './voice-satellite.service.js';

function makeMockResponse() {
  const emitter = new EventEmitter();
  const chunks: string[] = [];
  const res = Object.assign(emitter, {
    writableEnded: false,
    destroyed: false,
    status: vi.fn(() => res),
    setHeader: vi.fn(),
    flushHeaders: vi.fn(),
    write: vi.fn((chunk: string) => {
      chunks.push(chunk);
      return true;
    }),
    end: vi.fn(() => {
      res.writableEnded = true;
    }),
  });
  return { res: res as unknown as Response, chunks };
}

describe('VoiceSatelliteService', () => {
  it('transcribes, streams sentence WAV chunks in order, and audits without transcript text', async () => {
    const config = { voice: { satellite: { secret: 's'.repeat(32), username: 'miguel' } } };
    const prisma = {
      user: {
        findUnique: vi.fn(async () => ({
          id: 'u-1',
          username: 'miguel',
          displayName: 'Miguel',
          role: 'admin',
          disabledAt: null,
        })),
      },
      conversation: {
        findFirst: vi.fn(async () => null),
        create: vi.fn(async () => ({ id: 'conv-voice' })),
      },
    };
    const wyoming = {
      transcribe: vi.fn(async () => '¿Cómo está el servidor hoy?'),
      synthesize: vi.fn(async (text: string) => buildWav(Buffer.from(text, 'utf8'), 22050, 2, 1)),
    };
    const chat = {
      startReply: vi.fn(async () => ({
        subscribe: (cb: (ev: { event: string; data?: Record<string, unknown> }) => void) => {
          setImmediate(() => {
            cb({ event: 'delta', data: { text: 'Todo está funcionando perfecto. ' } });
            cb({ event: 'delta', data: { text: 'Los contenedores están saludables.' } });
            cb({ event: 'done', data: {} });
          });
          return () => undefined;
        },
      })),
      cancelGeneration: vi.fn(async () => null),
    };
    const audit = { record: vi.fn(async () => undefined) };

    const service = new VoiceSatelliteService(
      config as never,
      prisma as never,
      wyoming as never,
      chat as never,
      audit as never,
    );

    const wavBase64 = buildWav(Buffer.alloc(64), 16000, 2, 1).toString('base64');
    const { res, chunks } = makeMockResponse();
    await service.handleTurn({ audioBase64: wavBase64, language: 'es' }, res, '127.0.0.1');

    const events = chunks
      .join('')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string; index?: number; text?: string });

    expect(prisma.conversation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { userId: 'u-1', title: SATELLITE_CONVERSATION_TITLE, sensitivity: 'sensitive' },
      }),
    );
    expect(events[0]).toEqual({ type: 'transcript', text: '¿Cómo está el servidor hoy?', conversationId: 'conv-voice' });
    expect(events.filter((e) => e.type === 'audio').map((e) => e.index)).toEqual([0, 1]);
    expect(events.at(-1)?.type).toBe('done');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'voice.satellite.turn',
        outcome: 'success',
        metadata: { sentenceCount: 2, replyMode: 'audio', conversationId: 'conv-voice' },
      }),
    );
  });

  it('skips TTS and streams text deltas in replyMode=text', async () => {
    const config = { voice: { satellite: { secret: 's'.repeat(32), username: 'miguel' } } };
    const prisma = {
      user: {
        findUnique: vi.fn(async () => ({
          id: 'u-1',
          username: 'miguel',
          displayName: 'Miguel',
          role: 'admin',
          disabledAt: null,
        })),
      },
      conversation: {
        findFirst: vi.fn(async () => ({ id: 'conv-voice' })),
      },
    };
    const wyoming = {
      transcribe: vi.fn(async () => '¿Qué hora es?'),
      synthesize: vi.fn(),
    };
    const chat = {
      startReply: vi.fn(async () => ({
        subscribe: (cb: (ev: { event: string; data?: Record<string, unknown> }) => void) => {
          setImmediate(() => {
            cb({ event: 'delta', data: { text: 'Son las tres ' } });
            cb({ event: 'delta', data: { text: 'de la tarde.' } });
            cb({ event: 'done', data: {} });
          });
          return () => undefined;
        },
      })),
      cancelGeneration: vi.fn(async () => null),
    };
    const audit = { record: vi.fn(async () => undefined) };

    const service = new VoiceSatelliteService(
      config as never,
      prisma as never,
      wyoming as never,
      chat as never,
      audit as never,
    );

    const wavBase64 = buildWav(Buffer.alloc(64), 16000, 2, 1).toString('base64');
    const { res, chunks } = makeMockResponse();
    await service.handleTurn({ audioBase64: wavBase64, language: 'es', replyMode: 'text' }, res, '127.0.0.1');

    const events = chunks
      .join('')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string; text?: string; fullText?: string });

    expect(wyoming.synthesize).not.toHaveBeenCalled();
    expect(events.map((e) => e.type)).toEqual(['transcript', 'delta', 'delta', 'done']);
    expect(events.at(-1)?.fullText).toBe('Son las tres de la tarde.');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'voice.satellite.turn',
        outcome: 'success',
        metadata: { sentenceCount: 0, replyMode: 'text', conversationId: 'conv-voice' },
      }),
    );
  });

  it('rejects with ServiceUnavailableException when the configured user is disabled', async () => {
    const config = { voice: { satellite: { secret: 's'.repeat(32), username: 'miguel' } } };
    const prisma = {
      user: {
        findUnique: vi.fn(async () => ({
          id: 'u-1',
          username: 'miguel',
          displayName: 'Miguel',
          role: 'admin',
          disabledAt: new Date('2026-12-01T00:00:00Z'),
        })),
      },
      conversation: { findFirst: vi.fn() },
    };
    const service = new VoiceSatelliteService(
      config as never,
      prisma as never,
      { transcribe: vi.fn(), synthesize: vi.fn() } as never,
      { startReply: vi.fn(), cancelGeneration: vi.fn() } as never,
      { record: vi.fn() } as never,
    );

    const wavBase64 = buildWav(Buffer.alloc(64), 16000, 2, 1).toString('base64');
    const { res } = makeMockResponse();
    await expect(service.handleTurn({ audioBase64: wavBase64 }, res)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(prisma.conversation.findFirst).not.toHaveBeenCalled();
  });

  it('detects exact Whisper silence hallucinations without dropping real questions', () => {
    expect(isWhisperHallucination('¡Suscríbete!')).toBe(true);
    expect(isWhisperHallucination('Gracias por ver el video.')).toBe(true);
    expect(isWhisperHallucination('Subtítulos realizados por la comunidad de Amara.org')).toBe(true);

    expect(isWhisperHallucination('¿Qué hora es?')).toBe(false);
    expect(isWhisperHallucination('Jarvis, explicame cómo funciona suscribete en YouTube')).toBe(false);
  });

  it('short-circuits without starting a reply when Whisper returns a hallucination', async () => {
    const config = { voice: { satellite: { secret: 's'.repeat(32), username: 'miguel' } } };
    const prisma = {
      user: {
        findUnique: vi.fn(async () => ({
          id: 'u-1',
          username: 'miguel',
          displayName: 'Miguel',
          role: 'admin',
          disabledAt: null,
        })),
      },
      conversation: {
        findFirst: vi.fn(async () => ({ id: 'conv-voice' })),
      },
    };
    const wyoming = { transcribe: vi.fn(async () => 'Suscríbete.'), synthesize: vi.fn() };
    const chat = { startReply: vi.fn(), cancelGeneration: vi.fn() };
    const audit = { record: vi.fn() };

    const service = new VoiceSatelliteService(
      config as never,
      prisma as never,
      wyoming as never,
      chat as never,
      audit as never,
    );

    const wavBase64 = buildWav(Buffer.alloc(64), 16000, 2, 1).toString('base64');
    const { res, chunks } = makeMockResponse();
    await service.handleTurn({ audioBase64: wavBase64, replyMode: 'text' }, res);

    expect(chat.startReply).not.toHaveBeenCalled();
    expect(wyoming.synthesize).not.toHaveBeenCalled();
    const events = chunks
      .join('')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { type: string; text?: string; fullText?: string });
    expect(events).toEqual([
      { type: 'transcript', text: '', conversationId: 'conv-voice' },
      { type: 'done', conversationId: 'conv-voice', fullText: '' },
    ]);
  });

  it('short-circuits with done when STT returns an empty transcript', async () => {
    const config = { voice: { satellite: { secret: 's'.repeat(32), username: 'miguel' } } };
    const prisma = {
      user: {
        findUnique: vi.fn(async () => ({
          id: 'u-1',
          username: 'miguel',
          displayName: 'Miguel',
          role: 'admin',
          disabledAt: null,
        })),
      },
      conversation: {
        findFirst: vi.fn(async () => ({ id: 'conv-voice' })),
      },
    };
    const wyoming = { transcribe: vi.fn(async () => '   '), synthesize: vi.fn() };
    const chat = { startReply: vi.fn(), cancelGeneration: vi.fn() };
    const audit = { record: vi.fn() };

    const service = new VoiceSatelliteService(
      config as never,
      prisma as never,
      wyoming as never,
      chat as never,
      audit as never,
    );

    const wavBase64 = buildWav(Buffer.alloc(64), 16000, 2, 1).toString('base64');
    const { res, chunks } = makeMockResponse();
    await service.handleTurn({ audioBase64: wavBase64 }, res);

    expect(chat.startReply).not.toHaveBeenCalled();
    expect(wyoming.synthesize).not.toHaveBeenCalled();
    const events = chunks.join('').trim().split('\n').map((l) => JSON.parse(l) as { type: string });
    expect(events.map((e) => e.type)).toEqual(['transcript', 'done']);
  });

  it('filters expanded silence outros and repetitive Whisper decoding loops', () => {
    expect(isWhisperHallucination('¡Muchas gracias!')).toBe(true);
    expect(isWhisperHallucination('de la chanada de la chanada de la chanada de la chanada')).toBe(true);
    expect(isWhisperHallucination('gracias gracias gracias')).toBe(true);
    expect(isWhisperHallucination('Prendeme la tele')).toBe(false);
    expect(isWhisperHallucination('Eliminá el recordatorio de comprar leche')).toBe(false);
  });

  it('isolates voice sessions on newSession=true, keeps follow-ups inside 90s, and resets after idle gap', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
      const config = { voice: { satellite: { secret: 's'.repeat(32), username: 'miguel' } } };
      const prisma = {
        user: {
          findUnique: vi.fn(async () => ({
            id: 'u-1',
            username: 'miguel',
            displayName: 'Miguel',
            role: 'admin',
            disabledAt: null,
          })),
        },
        conversation: {
          findFirst: vi.fn(async () => ({ id: 'conv-voice' })),
        },
      };
      const wyoming = {
        transcribe: vi.fn(async () => 'Hey Jarvis, prendeme la tele'),
        synthesize: vi.fn(async (text: string) => buildWav(Buffer.from(text, 'utf8'), 22050, 2, 1)),
      };
      const chat = {
        startReply: vi.fn(async () => ({
          subscribe: (cb: (ev: { event: string; data?: Record<string, unknown> }) => void) => {
            queueMicrotask(() => {
              cb({ event: 'delta', data: { text: '✅ **Listo**, ya la prendí.' } });
              cb({ event: 'done', data: {} });
            });
            return () => undefined;
          },
        })),
        cancelGeneration: vi.fn(async () => null),
      };
      const audit = { record: vi.fn(async () => undefined) };

      const service = new VoiceSatelliteService(
        config as never,
        prisma as never,
        wyoming as never,
        chat as never,
        audit as never,
      );
      const wavBase64 = buildWav(Buffer.alloc(64), 16000, 2, 1).toString('base64');

      // 1) First turn with wake word starts an isolated voice context and strips the wake-word prefix.
      await service.handleTurn({ audioBase64: wavBase64, newSession: true }, makeMockResponse().res);
      expect(chat.startReply).toHaveBeenNthCalledWith(
        1,
        expect.anything(),
        'conv-voice',
        { content: 'prendeme la tele' },
        { maxHistoryMessages: 0, voiceMode: true },
      );
      expect(wyoming.synthesize).toHaveBeenCalledWith('Listo, ya la prendí.');

      // 2) Follow-up 10s later keeps only messages from the active voice session.
      vi.advanceTimersByTime(10_000);
      wyoming.transcribe.mockResolvedValueOnce('subile el volumen');
      await service.handleTurn({ audioBase64: wavBase64, newSession: false }, makeMockResponse().res);
      expect(chat.startReply).toHaveBeenNthCalledWith(
        2,
        expect.anything(),
        'conv-voice',
        { content: 'subile el volumen' },
        { historySince: new Date('2026-12-28T12:00:00Z'), voiceMode: true },
      );

      // 3) After idle timeout (>90s), context resets cleanly even when newSession is false.
      vi.advanceTimersByTime(VOICE_SESSION_IDLE_RESET_MS + 1_000);
      wyoming.transcribe.mockResolvedValueOnce('creame un recordatorio');
      await service.handleTurn({ audioBase64: wavBase64, newSession: false }, makeMockResponse().res);
      expect(chat.startReply).toHaveBeenNthCalledWith(
        3,
        expect.anything(),
        'conv-voice',
        { content: 'creame un recordatorio' },
        { maxHistoryMessages: 0, voiceMode: true },
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('strips wake word prefixes and cleans markdown/emojis for TTS', () => {
    expect(stripWakeWordPrefix('Hey Jarvis, prendeme la tele')).toBe('prendeme la tele');
    expect(stripWakeWordPrefix('Jarvis')).toBe('Jarvis');
    expect(sanitizeForSpeech('⚠️ **Error** en [Notion](https://notion.so): `404`')).toBe('Error en Notion: 404');
  });
});
