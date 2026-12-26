import { describe, expect, it } from 'vitest';
import { splitSpeechSentences } from './speechText';

describe('splitSpeechSentences', () => {
  it('strips Markdown and code blocks before splitting sentences', () => {
    const input = '## Resumen\nTodo **bien** en [JARVIS](https://jarvis.ts.net).\n```bash\ndocker ps\n```\nListo para seguir.';
    expect(splitSpeechSentences(input)).toEqual([
      'Resumen Todo bien en JARVIS.',
      'Listo para seguir.',
    ]);
  });

  it('keeps abbreviations intact and splits long sentences cleanly', () => {
    const input = 'Por ej. el servidor responde rápido. Esta es una frase muy larga que debe cortarse respetando los límites de palabras para enviar a Piper.';
    const parts = splitSpeechSentences(input, 60);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    expect(parts[0]).toBe('Por ej. el servidor responde rápido.');
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(60);
    }
  });
});
