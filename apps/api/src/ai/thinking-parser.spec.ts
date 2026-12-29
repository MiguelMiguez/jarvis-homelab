import { ThinkingTagParser } from './thinking-parser.js';

describe('ThinkingTagParser', () => {
  it('passes plain text through unchanged as delta chunks', () => {
    const parser = new ThinkingTagParser();
    expect([...parser.push('Hola '), ...parser.push('mundo'), ...parser.flush()]).toEqual([
      { type: 'delta', text: 'Hola ' },
      { type: 'delta', text: 'mundo' },
    ]);
  });

  it('splits embedded <think>...</think> blocks cleanly even across chunk boundaries', () => {
    const parser = new ThinkingTagParser();
    const out = [
      ...parser.push('Antes <thi'),
      ...parser.push('nk>Paso 1'),
      ...parser.push(' y paso 2</th'),
      ...parser.push('ink>Respuesta final'),
      ...parser.flush(),
    ];
    expect(out).toEqual([
      { type: 'delta', text: 'Antes ' },
      { type: 'thinking', text: 'Paso 1' },
      { type: 'thinking', text: ' y paso 2' },
      { type: 'delta', text: 'Respuesta final' },
    ]);
  });

  it('handles multiple think blocks and flushes partial tag-like suffixes', () => {
    const parser = new ThinkingTagParser();
    const out = [
      ...parser.push('<think>uno</think>medio<think>dos</think>fin <t'),
      ...parser.flush(),
    ];
    expect(out).toEqual([
      { type: 'thinking', text: 'uno' },
      { type: 'delta', text: 'medio' },
      { type: 'thinking', text: 'dos' },
      { type: 'delta', text: 'fin ' },
      { type: 'delta', text: '<t' },
    ]);
  });

  it('flushes unclosed think content as thinking', () => {
    const parser = new ThinkingTagParser();
    expect([...parser.push('<think>razonando...'), ...parser.flush()]).toEqual([
      { type: 'thinking', text: 'razonando...' },
    ]);
  });
});
