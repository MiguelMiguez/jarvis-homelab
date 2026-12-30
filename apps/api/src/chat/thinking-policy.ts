import type { PlanStrategy } from './chat-trace.types.js';

export interface SamplingPolicyInput {
  userMessage: string;
  voiceMode: boolean;
  isSynthesis?: boolean;
  hasTools: boolean;
  planStrategy: PlanStrategy;
  composedAgentCount: number;
  expectedMutations: number;
  explicitThink?: boolean;
  explicitTemperature?: number;
}

export interface SamplingPolicy {
  think: boolean;
  temperature: number;
  topP: number;
  topK: number;
  maxOutputTokens: number;
}

export const QWEN3_THINKING_PRESET = {
  temperature: 0.6,
  topP: 0.95,
  topK: 20,
  maxOutputTokens: 2_048,
} as const;

export const QWEN3_FAST_PRESET = {
  temperature: 0.3,
  topP: 0.8,
  topK: 20,
  maxOutputTokens: 1_536,
  voiceMaxOutputTokens: 400,
} as const;

const GREETING_RE =
  /^(?:hola|buenas|buenos dias|buenas tardes|buenas noches|que tal|todo bien|como estas|hey|hi|hello|gracias|chau|nos vemos)[!?.¿¡,\s]*$/i;

const REASONING_CUE_RE =
  /\b(debug|depur|stacktrace|error|falla|fallo|diagnost|por que|porque|analiz|compara|arquitect|refactor|planific|estrateg|disena|investig|resumen|resumi|resume|multi|cadena|paso a paso|logs|metricas|smart|backup|latencia|bottleneck|cuello de botella|issue|pull request|diff|commit|automatiz)\b/i;

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim();
}

/**
 * Adaptive thinking + sampling policy tuned for `qwen3:8b` on RTX 2060 12GB (ADR-0030).
 *
 * - Reasoning mode (`think: true`): multi-stage, multi-domain, mutations, diagnostics, code/homelab,
 *   research/comparisons, or long complex tool prompts. Uses `temperature: 0.6, top_p: 0.95, top_k: 20`
 *   to avoid greedy reasoning loops and caps output tokens at 2048.
 * - Fast mode (`think: false`): voice mode, final synthesis, greetings, and simple single-read lookups.
 *   Uses `temperature: 0.3, top_p: 0.8, top_k: 20` for crisp low-latency replies.
 *
 * Always respects explicit user overrides (`explicitThink`, `explicitTemperature`).
 */
export function resolveSamplingPolicy(input: SamplingPolicyInput): SamplingPolicy {
  let think: boolean;
  if (input.explicitThink !== undefined) {
    think = input.explicitThink;
  } else if (input.voiceMode || input.isSynthesis) {
    think = false;
  } else {
    const norm = normalize(input.userMessage);
    if (!norm || GREETING_RE.test(norm)) {
      think = false;
    } else if (
      input.planStrategy !== 'direct' ||
      input.composedAgentCount >= 2 ||
      input.expectedMutations >= 1 ||
      REASONING_CUE_RE.test(norm) ||
      (input.hasTools && norm.length >= 160)
    ) {
      think = true;
    } else {
      think = false;
    }
  }

  if (think) {
    return {
      think: true,
      temperature: input.explicitTemperature ?? QWEN3_THINKING_PRESET.temperature,
      topP: QWEN3_THINKING_PRESET.topP,
      topK: QWEN3_THINKING_PRESET.topK,
      maxOutputTokens: input.voiceMode ? QWEN3_FAST_PRESET.voiceMaxOutputTokens : QWEN3_THINKING_PRESET.maxOutputTokens,
    };
  }

  return {
    think: false,
    temperature: input.explicitTemperature ?? QWEN3_FAST_PRESET.temperature,
    topP: QWEN3_FAST_PRESET.topP,
    topK: QWEN3_FAST_PRESET.topK,
    maxOutputTokens: input.voiceMode ? QWEN3_FAST_PRESET.voiceMaxOutputTokens : QWEN3_FAST_PRESET.maxOutputTokens,
  };
}
