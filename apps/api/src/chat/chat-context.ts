import type { ChatMessage } from '../ai/llm.types.js';
import type { MessageRole } from '../generated/prisma/client.js';

/**
 * Persona only. It is NOT a security control (security-model.md): permissions, tools and
 * data egress are enforced in code, whatever the model is told or tricked into saying.
 */
export const SYSTEM_PROMPT = [
  'Sos JARVIS, el asistente del homelab de la casa.',
  'Respondé en el idioma del usuario, de forma breve y precisa.',
  'Si no sabés algo o no tenés datos, decilo; no inventes estados del servidor ni de la casa.',
].join(' ');

/** Max messages and characters of history sent to the model (fits ~8k-token contexts). */
export const HISTORY_MAX_MESSAGES = 40;
export const HISTORY_MAX_CHARS = 24_000;

export interface StoredMessage {
  role: MessageRole;
  content: string;
}

/**
 * Builds the prompt: system persona + the most recent history that fits the budget + the new
 * user message. Oldest messages are dropped first; the new message is always included.
 */
export function buildContext(history: StoredMessage[], newUserMessage: string): ChatMessage[] {
  const relevant = history
    .filter((m): m is StoredMessage & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
    .slice(-HISTORY_MAX_MESSAGES);

  let budget = HISTORY_MAX_CHARS - newUserMessage.length;
  const kept: ChatMessage[] = [];
  for (let i = relevant.length - 1; i >= 0; i--) {
    const message = relevant[i]!;
    if (message.content.length > budget) break;
    budget -= message.content.length;
    kept.unshift({ role: message.role, content: message.content });
  }

  return [{ role: 'system', content: SYSTEM_PROMPT }, ...kept, { role: 'user', content: newUserMessage }];
}

export function titleFrom(content: string): string {
  const line = content.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}
