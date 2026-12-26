import { VOICE_LIMITS } from '../config/limits';

const ABBREVIATIONS = /(?:^|\s)(?:ej|sr|sra|srta|dr|dra|ing|lic|etc|aprox|pág|pag|fig|nro|no|vs|p\.ej)\.$/i;

function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/[>*#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitLongChunk(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const out: string[] = [];
  let remaining = text;
  while (remaining.length > maxChars) {
    let cut = remaining.lastIndexOf(' ', maxChars);
    if (cut < Math.floor(maxChars / 2)) cut = maxChars;
    const part = remaining.slice(0, cut).trim();
    if (part) out.push(part);
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) out.push(remaining);
  return out;
}

/**
 * Splits a Markdown assistant reply into ordered, natural spoken chunks for sequential
 * Piper TTS playback (stays under VOICE_LIMITS.synthesizeMaxChars per request).
 */
export function splitSpeechSentences(text: string, maxChunkChars = 360): string[] {
  const limit = Math.max(20, Math.min(maxChunkChars, VOICE_LIMITS.synthesizeMaxChars));
  const cleaned = stripMarkdownForSpeech(text);
  if (!cleaned) return [];

  const chunks: string[] = [];
  let start = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '…') continue;
    const next = cleaned[i + 1];
    if (next !== undefined && next !== ' ') continue;
    if (ch === '.') {
      const candidate = cleaned.slice(start, i + 1);
      if (ABBREVIATIONS.test(candidate)) continue;
      if (/\d/.test(cleaned[i - 1] ?? '') && next !== ' ') continue;
    }
    const sentence = cleaned.slice(start, i + 1).trim();
    if (sentence.length >= 12) {
      chunks.push(...splitLongChunk(sentence, limit));
      start = i + 1;
    }
  }

  const tail = cleaned.slice(start).trim();
  if (tail) chunks.push(...splitLongChunk(tail, limit));
  return chunks;
}
