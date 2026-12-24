import { describe, expect, it } from 'vitest';
import { chatHeaderBadges } from './chatHeader';

describe('chatHeaderBadges', () => {
  it('shows only the sensitivity badge when idle', () => {
    const badges = chatHeaderBadges('standard', null);
    expect(badges).toHaveLength(1);
    expect(badges[0]).toMatchObject({ id: 'sensitivity', label: 'Estándar', variant: 'neutral', icon: undefined });
  });

  it('adds a lock icon for sensitive conversations', () => {
    expect(chatHeaderBadges('sensitive', null)[0]?.icon).toBeDefined();
  });

  it('adds progress badges while connecting / streaming', () => {
    expect(chatHeaderBadges('standard', { content: '', status: 'connecting' })[1]).toMatchObject({
      label: 'Procesando…',
      variant: 'info',
      dot: true,
    });
    expect(chatHeaderBadges('standard', { content: '', status: 'streaming', model: 'qwen' })[1]).toMatchObject({
      label: 'Generando · qwen',
      variant: 'accent',
    });
    expect(chatHeaderBadges('standard', { content: '', status: 'error' })).toHaveLength(1);
  });

  it('labels resuming and stopping replies', () => {
    expect(chatHeaderBadges('standard', { content: '', status: 'connecting', resumed: true })[1]?.label).toBe('Reanudando…');
    expect(chatHeaderBadges('standard', { content: 'x', status: 'streaming', cancelling: true })[1]?.label).toBe('Deteniendo…');
  });
});
