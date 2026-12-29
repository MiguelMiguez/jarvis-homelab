import { describe, expect, it } from 'vitest';
import type { PendingReply } from '../../interfaces';
import { AGENT_ANIMATIONS, deriveAgentAnimationState, formatElapsedTime } from './agentAnimations';

const basePending = (overrides: Partial<PendingReply> = {}): PendingReply => ({
  content: '',
  status: 'streaming',
  ...overrides,
});

describe('agentAnimations', () => {
  it('defines config entries for all 8 states with null placeholder assets', () => {
    const states = Object.keys(AGENT_ANIMATIONS);
    expect(states).toEqual(['idle', 'listening', 'transcribing', 'thinking', 'searching', 'working', 'speaking', 'error']);
    for (const config of Object.values(AGENT_ANIMATIONS)) {
      expect(config.label.length).toBeGreaterThan(0);
      expect(config.hint.length).toBeGreaterThan(0);
    }
  });

  it('prioritizes listening and transcribing over streaming/speaking/error', () => {
    expect(deriveAgentAnimationState({ voiceStatus: 'recording', isStreaming: true, error: 'boom' })).toEqual({
      state: 'listening',
    });
    expect(deriveAgentAnimationState({ voiceStatus: 'transcribing', isStreaming: true })).toEqual({
      state: 'transcribing',
    });
  });

  it('classifies running tools into searching vs working and falls back to thinking', () => {
    expect(
      deriveAgentAnimationState({
        voiceStatus: 'idle',
        isStreaming: true,
        pending: basePending({
          toolActivity: [{ callId: 'c1', toolId: 'web.search', status: 'running' }],
        }),
      }),
    ).toEqual({ state: 'searching', detail: 'web.search' });

    expect(
      deriveAgentAnimationState({
        voiceStatus: 'idle',
        isStreaming: true,
        pending: basePending({
          toolActivity: [{ callId: 'c2', toolId: 'knowledge.navigate', status: 'running' }],
        }),
      }),
    ).toEqual({ state: 'searching', detail: 'knowledge.navigate' });

    expect(
      deriveAgentAnimationState({
        voiceStatus: 'idle',
        isStreaming: true,
        pending: basePending({
          toolActivity: [{ callId: 'c3', toolId: 'home.call_service', status: 'running' }],
        }),
      }),
    ).toEqual({ state: 'working', detail: 'home.call_service' });

    expect(
      deriveAgentAnimationState({
        voiceStatus: 'idle',
        isStreaming: true,
        pending: basePending({
          liveStatus: { phase: 'thinking', label: 'Razonando…' },
        }),
      }),
    ).toEqual({ state: 'thinking', detail: 'Razonando…' });
  });

  it('maps speaking, error and idle states cleanly', () => {
    expect(deriveAgentAnimationState({ voiceStatus: 'speaking', isStreaming: false })).toEqual({
      state: 'speaking',
    });
    expect(deriveAgentAnimationState({ voiceStatus: 'error', isStreaming: false, error: 'Sin mic' })).toEqual({
      state: 'error',
      detail: 'Sin mic',
    });
    expect(deriveAgentAnimationState({ voiceStatus: 'idle', isStreaming: false })).toEqual({
      state: 'idle',
    });
  });

  it('formats elapsed recording time as mm:ss', () => {
    expect(formatElapsedTime(0)).toBe('00:00');
    expect(formatElapsedTime(9)).toBe('00:09');
    expect(formatElapsedTime(65)).toBe('01:05');
  });
});
