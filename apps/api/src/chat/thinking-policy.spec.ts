import { QWEN3_FAST_PRESET, QWEN3_THINKING_PRESET, resolveSamplingPolicy } from './thinking-policy.js';

describe('resolveSamplingPolicy (qwen3:8b)', () => {
  it('uses fast mode for greetings, voice mode, synthesis, and simple lookups', () => {
    expect(
      resolveSamplingPolicy({
        userMessage: 'Hola, ¿todo bien?',
        voiceMode: false,
        hasTools: true,
        planStrategy: 'direct',
        composedAgentCount: 0,
        expectedMutations: 0,
      }),
    ).toEqual({
      think: false,
      temperature: QWEN3_FAST_PRESET.temperature,
      topP: QWEN3_FAST_PRESET.topP,
      topK: QWEN3_FAST_PRESET.topK,
      maxOutputTokens: QWEN3_FAST_PRESET.maxOutputTokens,
    });

    expect(
      resolveSamplingPolicy({
        userMessage: 'Prendé la luz del living y revisá logs de Docker',
        voiceMode: true,
        hasTools: true,
        planStrategy: 'staged_multi_objective',
        composedAgentCount: 2,
        expectedMutations: 1,
      }),
    ).toMatchObject({ think: false, maxOutputTokens: QWEN3_FAST_PRESET.voiceMaxOutputTokens });

    expect(
      resolveSamplingPolicy({
        userMessage: 'Consolidar',
        voiceMode: false,
        isSynthesis: true,
        hasTools: false,
        planStrategy: 'staged_multi_objective',
        composedAgentCount: 2,
        expectedMutations: 0,
      }),
    ).toMatchObject({ think: false, temperature: 0.3, topP: 0.8, topK: 20 });

    expect(
      resolveSamplingPolicy({
        userMessage: '¿Qué hora es?',
        voiceMode: false,
        hasTools: true,
        planStrategy: 'direct',
        composedAgentCount: 0,
        expectedMutations: 0,
      }),
    ).toMatchObject({ think: false });
  });

  it('uses reasoning mode with non-greedy sampling for complex, multi-stage, mutation, or diagnostic turns', () => {
    for (const input of [
      { userMessage: 'Revisá el error en los logs de postgres y compará las métricas', expectedMutations: 0, planStrategy: 'direct' as const, composedAgentCount: 0 },
      { userMessage: 'Creá un recordatorio para mañana', expectedMutations: 1, planStrategy: 'direct' as const, composedAgentCount: 0 },
      { userMessage: 'Buscá noticias y guardalas en Notion', expectedMutations: 0, planStrategy: 'staged_multi_objective' as const, composedAgentCount: 2 },
      { userMessage: 'Revisá estado', expectedMutations: 0, planStrategy: 'direct' as const, composedAgentCount: 2 },
    ]) {
      expect(
        resolveSamplingPolicy({ ...input, voiceMode: false, hasTools: true }),
      ).toEqual({
        think: true,
        temperature: QWEN3_THINKING_PRESET.temperature,
        topP: QWEN3_THINKING_PRESET.topP,
        topK: QWEN3_THINKING_PRESET.topK,
        maxOutputTokens: QWEN3_THINKING_PRESET.maxOutputTokens,
      });
    }
  });

  it('respects explicit dto.think and dto.temperature overrides', () => {
    expect(
      resolveSamplingPolicy({
        userMessage: 'Hola',
        voiceMode: true,
        hasTools: false,
        planStrategy: 'direct',
        composedAgentCount: 0,
        expectedMutations: 0,
        explicitThink: true,
        explicitTemperature: 0.9,
      }),
    ).toMatchObject({ think: true, temperature: 0.9, topP: 0.95, topK: 20 });

    expect(
      resolveSamplingPolicy({
        userMessage: 'Debuggeá este stacktrace y creá un issue',
        voiceMode: false,
        hasTools: true,
        planStrategy: 'staged_multi_objective',
        composedAgentCount: 2,
        expectedMutations: 1,
        explicitThink: false,
        explicitTemperature: 0.1,
      }),
    ).toMatchObject({ think: false, temperature: 0.1, topP: 0.8, topK: 20 });
  });
});
