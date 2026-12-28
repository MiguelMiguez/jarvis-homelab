import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Response } from 'express';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { ChatService } from '../chat/chat.service.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { SatelliteTurnRequestDto } from './dto/voice.dto.js';
import { SentenceStreamSplitter } from './sentence-splitter.js';
import { extractPcmFromWav } from './wav-utils.js';
import { WyomingClient } from './wyoming.client.js';

export const SATELLITE_CONVERSATION_TITLE = 'Voz manos libres';
/** Inactivity gap after which a voice conversation automatically starts a clean context. */
export const VOICE_SESSION_IDLE_RESET_MS = 90_000;

const WAKE_WORD_PREFIX_RE =
  /^\s*(?:(?:hey|che|ok|oye|hola|ey)[\s,!.:;-]+)?(?:jarvis|charvis|yarvis|sharvis|harvis|jarbis|charbis)(?:[\s,!.:;-]+|$)/i;

/** Removes a leading wake-word greeting only when meaningful command text follows it. */
export function stripWakeWordPrefix(text: string): string {
  const trimmed = text.trim();
  const stripped = trimmed.replace(WAKE_WORD_PREFIX_RE, '').trim();
  return stripped.length >= 2 ? stripped : trimmed;
}

/** Strips basic Markdown decorations and status emojis before sending text to Piper TTS. */
export function sanitizeForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`#>~]+/g, '')
    .replace(/(?:✅|⚠️|❌|ℹ️|🤖|🔧|📋)+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const WHISPER_HALLUCINATIONS = new Set<string>([
  'suscribete',
  'suscribete al canal',
  'suscribete a mi canal',
  'suscribete a nuestro canal',
  'suscribete y dale like',
  'suscribanse',
  'no olvides suscribirte',
  'dale like y suscribete',
  'gracias por ver',
  'gracias por ver el video',
  'gracias por ver este video',
  'muchas gracias por ver',
  'muchas gracias por ver el video',
  'muchas gracias',
  'gracias',
  'gracias a todos',
  'gracias por su atencion',
  'gracias por mirar',
  'gracias por vernos',
  'subtitulos realizados por la comunidad de amara org',
  'subtitulos por la comunidad de amara org',
  'subtitulos en espanol',
  'amara org',
  'adios',
  'hasta luego',
  'nos vemos',
  'chao',
  'thank you for watching',
  'thanks for watching',
  'thank you',
  'thanks',
  'please subscribe',
  'like and subscribe',
  'subscribe',
  'you',
  'bye',
  'ok',
  'si',
  'eh',
  'mmm',
]);

/** Detects repetitive n-gram Whisper decoding loops such as "de la chanada de la chanada ...". */
function isRepetitiveHallucination(normalized: string): boolean {
  const tokens = normalized.split(' ').filter(Boolean);
  if (tokens.length < 3) return false;
  for (let n = 1; n <= 5; n++) {
    if (tokens.length < n * 3) continue;
    // Consecutive identical n-grams repeated >= 3 times.
    for (let i = 0; i <= tokens.length - n * 3; i++) {
      const phrase = tokens.slice(i, i + n).join(' ');
      if (
        tokens.slice(i + n, i + n * 2).join(' ') === phrase &&
        tokens.slice(i + n * 2, i + n * 3).join(' ') === phrase
      ) {
        return true;
      }
    }
    // Single n-gram dominating >= 60% of a >= 6-token transcript.
    if (tokens.length >= 6) {
      const counts = new Map<string, number>();
      for (let i = 0; i <= tokens.length - n; i += n) {
        const phrase = tokens.slice(i, i + n).join(' ');
        counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
      }
      for (const count of counts.values()) {
        if (count >= 3 && count * n >= tokens.length * 0.6) return true;
      }
    }
  }
  return false;
}

/** Detects exact whole-transcript Whisper silence/YouTube-outro hallucinations and repetition loops. */
export function isWhisperHallucination(text: string): boolean {
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return false;
  return WHISPER_HALLUCINATIONS.has(normalized) || isRepetitiveHallucination(normalized);
}

function writeNdjson(res: Response, payload: Record<string, unknown>): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`${JSON.stringify(payload)}\n`);
}

/**
 * Orchestrates one hands-free voice turn (ADR-0027):
 * WAV -> Wyoming STT -> ChatService (sensitive/local-only) -> sentence-by-sentence Wyoming TTS
 * streamed as NDJSON so the satellite starts speaking while the LLM is still generating.
 */
@Injectable()
export class VoiceSatelliteService {
  private readonly logger = new Logger(VoiceSatelliteService.name);
  private readonly sessions = new Map<string, { startedAt: Date; lastTurnAt: Date }>();

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly wyoming: WyomingClient,
    private readonly chat: ChatService,
    private readonly audit: AuditService,
  ) {}

  async handleTurn(dto: SatelliteTurnRequestDto, res: Response, ipAddress?: string): Promise<void> {
    const satellite = this.config.voice.satellite;
    if (!satellite) {
      throw new ServiceUnavailableException('Voice satellite is not configured');
    }

    const userRecord = await this.prisma.user.findUnique({
      where: { username: satellite.username },
      select: { id: true, username: true, displayName: true, role: true, disabledAt: true },
    });
    if (!userRecord || userRecord.disabledAt !== null) {
      throw new ServiceUnavailableException('Configured voice satellite user is missing or disabled');
    }

    const user: AuthenticatedUser = {
      id: userRecord.id,
      username: userRecord.username,
      displayName: userRecord.displayName,
      role: userRecord.role,
    };

    const conversation = await this.resolveConversation(user, dto.conversationId);
    const replyMode = dto.replyMode ?? 'audio';
    const wav = Buffer.from(dto.audioBase64, 'base64');
    const pcm = extractPcmFromWav(wav);

    // Begin NDJSON stream once input validation & user lookup succeeded.
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let cancelGeneration: (() => Promise<unknown>) | undefined;
    res.on('close', () => {
      closed = true;
      if (cancelGeneration) void cancelGeneration();
    });

    try {
      const rawTranscript = (await this.wyoming.transcribe(pcm, dto.language ?? 'es')).trim();
      const filtered = isWhisperHallucination(rawTranscript);
      if (filtered) {
        this.logger.debug('Ignored Whisper silence hallucination');
      }
      const transcript = filtered ? '' : stripWakeWordPrefix(rawTranscript);
      writeNdjson(res, { type: 'transcript', text: transcript, conversationId: conversation.id });

      if (!transcript || closed) {
        writeNdjson(res, { type: 'done', conversationId: conversation.id, fullText: '' });
        res.end();
        return;
      }

      const now = new Date();
      const prevSession = this.sessions.get(conversation.id);
      const expired = !prevSession || now.getTime() - prevSession.lastTurnAt.getTime() > VOICE_SESSION_IDLE_RESET_MS;
      const startFresh = dto.newSession === true || expired;
      const startOptions = startFresh
        ? { maxHistoryMessages: 0, voiceMode: true }
        : { historySince: prevSession.startedAt, voiceMode: true };
      if (startFresh) {
        this.sessions.set(conversation.id, { startedAt: now, lastTurnAt: now });
      } else {
        prevSession.lastTurnAt = now;
      }

      const generation = await this.chat.startReply(
        user,
        conversation.id,
        { content: transcript },
        startOptions,
      );
      cancelGeneration = () => this.chat.cancelGeneration(user, conversation.id).catch(() => undefined);

      const splitter = new SentenceStreamSplitter();
      let fullText = '';
      let sentenceIndex = 0;
      let synthChain = Promise.resolve();

      const enqueueSentence = (sentence: string) => {
        if (replyMode !== 'audio') return;
        const spoken = sanitizeForSpeech(sentence);
        if (!spoken) return;
        const idx = sentenceIndex++;
        synthChain = synthChain.then(async () => {
          if (closed) return;
          const audioWav = await this.wyoming.synthesize(spoken);
          if (closed) return;
          writeNdjson(res, {
            type: 'audio',
            index: idx,
            text: spoken,
            audioBase64: audioWav.toString('base64'),
            mimeType: 'audio/wav',
          });
        });
      };

      await new Promise<void>((resolve, reject) => {
        const unsubscribe = generation.subscribe((event) => {
          if (event.event === 'delta') {
            fullText += event.data.text;
            if (replyMode === 'text') {
              writeNdjson(res, { type: 'delta', text: event.data.text });
            } else {
              for (const sentence of splitter.push(event.data.text)) {
                enqueueSentence(sentence);
              }
            }
          } else if (event.event === 'done') {
            cancelGeneration = undefined;
            if (replyMode === 'audio') {
              for (const sentence of splitter.flush()) {
                enqueueSentence(sentence);
              }
            }
            unsubscribe();
            resolve();
          } else if (event.event === 'error') {
            cancelGeneration = undefined;
            unsubscribe();
            reject(new Error(event.data.message || 'Voice reply generation failed'));
          }
        });
      });

      await synthChain;
      writeNdjson(res, { type: 'done', conversationId: conversation.id, fullText });

      await this.audit.record({
        actor: { type: 'user', userId: user.id },
        action: 'voice.satellite.turn',
        outcome: 'success',
        target: { type: 'conversation', id: conversation.id },
        metadata: { sentenceCount: sentenceIndex, replyMode, conversationId: conversation.id },
        ipAddress,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Voice satellite turn failed';
      this.logger.warn(`Voice satellite turn failed: ${message}`);
      writeNdjson(res, { type: 'error', message });
    } finally {
      if (!res.writableEnded) res.end();
    }
  }

  private async resolveConversation(user: AuthenticatedUser, conversationId?: string): Promise<{ id: string }> {
    if (conversationId) {
      const existing = await this.prisma.conversation.findFirst({
        where: { id: conversationId, userId: user.id, archivedAt: null },
        select: { id: true, sensitivity: true },
      });
      if (!existing) {
        throw new NotFoundException('Voice conversation not found');
      }
      if (existing.sensitivity !== 'sensitive') {
        await this.prisma.conversation.update({
          where: { id: existing.id },
          data: { sensitivity: 'sensitive' },
        });
      }
      return { id: existing.id };
    }

    const dedicated = await this.prisma.conversation.findFirst({
      where: {
        userId: user.id,
        title: SATELLITE_CONVERSATION_TITLE,
        sensitivity: 'sensitive',
        archivedAt: null,
      },
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    if (dedicated) return dedicated;

    return this.prisma.conversation.create({
      data: {
        userId: user.id,
        title: SATELLITE_CONVERSATION_TITLE,
        sensitivity: 'sensitive',
      },
      select: { id: true },
    });
  }
}
