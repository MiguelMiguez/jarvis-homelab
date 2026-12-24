import { describe, expect, it, vi } from 'vitest';
import type { MessageSpeechControls } from '../../../interfaces';
import { speakMessageActions } from './voiceActions';

const speech = (onToggle: MessageSpeechControls['onToggle']): MessageSpeechControls => ({
  enabled: true,
  disabled: false,
  speakingId: null,
  onToggle,
});

describe('speakMessageActions', () => {
  it('reads assistant markdown without syntax', () => {
    const onToggle = vi.fn<MessageSpeechControls['onToggle']>();
    const actions = speakMessageActions(speech(onToggle), 'm1', '**Listo**. Corré `uptime`:\n```bash\nuptime\n```');
    actions?.[0]?.onClick?.();
    expect(onToggle).toHaveBeenCalledWith('m1', 'Listo. Corré uptime:\n\nuptime');
  });

  it('returns no action for blank text', () => {
    expect(speakMessageActions(speech(vi.fn()), 'm1', '   ')).toBeUndefined();
  });
});
