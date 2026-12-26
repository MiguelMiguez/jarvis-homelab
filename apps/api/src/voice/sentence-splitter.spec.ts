import { SentenceStreamSplitter, stripMarkdownForSpeech } from './sentence-splitter.js';

describe('sentence-splitter', () => {
  it('strips Markdown formatting and code blocks for natural TTS output', () => {
    const raw = '## Estado\nTodo **bien** en [JARVIS](https://example.local).\n```ts\nconst x = 1;\n```\nListo.';
    expect(stripMarkdownForSpeech(raw)).toBe('Estado Todo bien en JARVIS. Listo.');
  });

  it('emits complete sentences incrementally while skipping abbreviations and decimals', () => {
    const splitter = new SentenceStreamSplitter();
    const out: string[] = [];

    out.push(...splitter.push('Hola Miguel, por ej. el servidor '));
    out.push(...splitter.push('está en 127.0.0.1 funcionando muy bien. '));
    out.push(...splitter.push('¿Querés revisar los logs ahora? '));
    out.push(...splitter.flush());

    expect(out).toEqual([
      'Hola Miguel, por ej. el servidor está en 127.0.0.1 funcionando muy bien.',
      '¿Querés revisar los logs ahora?',
    ]);
  });

  it('ignores fenced code blocks spread across deltas', () => {
    const splitter = new SentenceStreamSplitter();
    const out: string[] = [];

    out.push(...splitter.push('Te dejo el comando: ```bash\n'));
    out.push(...splitter.push('docker ps. echo hola.\n'));
    out.push(...splitter.push('``` Eso es todo por ahora.'));
    out.push(...splitter.flush());

    expect(out).toEqual(['Te dejo el comando:', 'Eso es todo por ahora.']);
  });

  it('splits oversized sentences without punctuation at word boundaries', () => {
    const splitter = new SentenceStreamSplitter(5, 40);
    const out = splitter.push('una frase muy larga sin signos de puntuacion para probar el corte automatico en palabras');
    out.push(...splitter.flush());

    expect(out.length).toBeGreaterThanOrEqual(2);
    for (const part of out) {
      expect(part.length).toBeLessThanOrEqual(40);
    }
  });
});
