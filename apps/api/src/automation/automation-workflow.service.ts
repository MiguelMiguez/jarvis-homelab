import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { AgentRegistry, DISCOVER_TOOL_ID, isFallbackOrchestrator } from '../agents/agent-registry.js';
import { AiService, GAMING_HOLD_PROVIDER } from '../ai/ai.service.js';
import type { ChatMessage, LlmToolSpec, ToolCall } from '../ai/llm.types.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { buildSystemPrompt } from '../chat/chat-context.js';
import { GamingModeStateService } from '../gaming/gaming-mode.state.js';
import { ProfileService } from '../profile/profile.service.js';
import { MAX_DISCOVERED_TOOLS_PER_CALL, MAX_TOTAL_STAGE_TOOLS } from '../tools/semantic-tool-retriever.service.js';
import { ToolError } from '../tools/tool-error.js';
import { ToolRegistry } from '../tools/tool-registry.js';
import type { ToolDefinition } from '../tools/tool.types.js';
import { ToolsService } from '../tools/tools.service.js';

const MAX_TOOL_MESSAGE_CHARS = 5_000;
const WORKFLOW_TIMEOUT_MS = 180_000;
const WORKFLOW_MAX_OUTPUT_TOKENS = 1_200;
const WORKFLOW_TEMPERATURE = 0.2;

const HEADLESS_SUFFIX =
  'Ejecución automática programada (sin usuario interactivo): ejecutá todos los pasos en orden sin hacer preguntas. NUNCA invoques herramientas de escritura en el mismo paso que herramientas de lectura: primero ejecutá solo las lecturas y esperá sus resultados reales. En web.search usá consultas cortas de 3–6 palabras clave sin frases de fecha largas (para noticias de Argentina y del mundo hacé 2 búsquedas separadas). Escribí titulares reales, resúmenes concisos y links reales [Título](URL). PROHIBIDO escribir placeholders como [Noticia 1](URL1) o inventar datos. Si creás o editás una página, incluí su título y URL real en el resumen final.';

function capToolContent(text: string): string {
  return text.length > MAX_TOOL_MESSAGE_CHARS
    ? `${text.slice(0, MAX_TOOL_MESSAGE_CHARS - 16)}\n[...truncado...]`
    : text;
}

function unlockDiscoveredWorkflowTools(
  safeById: ReadonlyMap<string, ToolDefinition>,
  toolSpecs: LlmToolSpec[],
  readToolIds: Set<string>,
  writeToolIds: Set<string>,
  result: unknown,
): string[] {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return [];
  const matches = (result as { matches?: unknown }).matches;
  if (!Array.isArray(matches)) return [];

  const existing = new Set(toolSpecs.map((s) => s.name));
  const unlocked: string[] = [];

  for (const match of matches) {
    if (unlocked.length >= MAX_DISCOVERED_TOOLS_PER_CALL) break;
    if (toolSpecs.length >= MAX_TOTAL_STAGE_TOOLS) break;
    const id =
      match && typeof match === 'object' && typeof (match as { id?: unknown }).id === 'string'
        ? (match as { id: string }).id
        : undefined;
    if (!id || existing.has(id)) continue;
    const tool = safeById.get(id);
    if (!tool) continue;

    existing.add(tool.id);
    toolSpecs.push({
      name: tool.id,
      description: tool.description,
      parameters: tool.parameters,
    });
    if (tool.category === 'read') readToolIds.add(tool.id);
    else writeToolIds.add(tool.id);
    unlocked.push(tool.id);
  }

  return unlocked;
}

export interface AutomationWorkflowResult {
  summary: string;
  toolsExecuted: string[];
}

/**
 * Headless bounded L0/L1 workflow runner for `assistant_prompt` scheduled automations.
 * Invariants:
 * - Local LLM only (`sensitivity: 'sensitive'`, `pinnedRoute: true`).
 * - Skips cleanly when Gaming Mode is active (GPU reserved).
 * - Strictly L0/L1 tools only (never L2/L3, never recursive `automation.*`).
 * - Every tool call flows through `ToolsService.invoke` (validated + audited).
 */
@Injectable()
export class AutomationWorkflowService {
  private readonly logger = new Logger(AutomationWorkflowService.name);

  constructor(
    private readonly ai: AiService,
    private readonly profile: ProfileService,
    private readonly gaming: GamingModeStateService,
    @Inject(forwardRef(() => ToolRegistry)) private readonly registry: ToolRegistry,
    @Inject(forwardRef(() => ToolsService)) private readonly tools: ToolsService,
    @Inject(forwardRef(() => AgentRegistry)) private readonly agents: AgentRegistry,
  ) {}

  async run(user: AuthenticatedUser, prompt: string, _now = new Date()): Promise<AutomationWorkflowResult> {
    if (await this.gaming.isActive()) {
      throw new Error('Omitida: Modo Juego activo (GPU reservada).');
    }

    const route = await this.ai.resolveRoute({ sensitivity: 'sensitive' });
    if (route.kind === 'hold' || route.provider.locality !== 'local') {
      throw new Error('Omitida: proveedor local no disponible.');
    }

    const signal = AbortSignal.timeout(WORKFLOW_TIMEOUT_MS);
    const safeTools = this.registry
      .availableTo(user.role)
      .filter((t) => t.riskLevel !== 'L2' && !t.id.startsWith('automation.') && t.isAvailable?.() !== false);
    const safeById = new Map(safeTools.filter((t) => t.id !== DISCOVER_TOOL_ID).map((t) => [t.id, t]));
    const activeAgent = this.agents.resolve('auto', prompt);
    const offeredTools =
      typeof this.agents.selectToolsForTurn === 'function'
        ? (
            await this.agents.selectToolsForTurn({
              agent: activeAgent,
              routingMode: isFallbackOrchestrator(activeAgent) ? 'fallback' : 'auto',
              userMessage: prompt,
              candidates: safeTools,
              signal,
            })
          ).offeredTools
        : this.agents.filterTools(activeAgent, safeTools);
    const readToolIds = new Set(offeredTools.filter((t) => t.category === 'read').map((t) => t.id));
    const writeToolIds = new Set(offeredTools.filter((t) => t.category === 'write').map((t) => t.id));
    const toolSpecs: LlmToolSpec[] = offeredTools.map((t) => ({
      name: t.id,
      description: t.description,
      parameters: t.parameters,
    }));

    const personalContext = await this.profile.getPromptContext(user, prompt);
    const systemPrompt = [
      buildSystemPrompt(
        personalContext,
        {
          hasTools: offeredTools.length > 0,
          hasPersonalTools: offeredTools.some((t) => t.personal === true),
          offeredToolIds: offeredTools.map((t) => t.id),
        },
        null,
        activeAgent,
      ),
      HEADLESS_SUFFIX,
    ].join('\n\n');

    const workingMessages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: prompt },
    ];

    const maxSteps = Math.max(activeAgent.maxSteps, 8);
    const toolsExecuted: string[] = [];
    let finalText = '';

    for (let step = 0; step < maxSteps; step++) {
      const allowTools = step < maxSteps - 1 && toolSpecs.length > 0;
      const stream = this.ai.streamChat({
        userId: user.id,
        providerId: route.provider.id,
        temperature: WORKFLOW_TEMPERATURE,
        maxOutputTokens: WORKFLOW_MAX_OUTPUT_TOKENS,
        messages: workingMessages,
        tools: allowTools ? toolSpecs : undefined,
        sensitivity: 'sensitive',
        signal,
        continuation: step > 0,
        pinnedRoute: true,
      });

      let stepText = '';
      const stepCalls: ToolCall[] = [];
      let heldByGaming = false;

      for await (const event of stream) {
        if (event.type === 'start') {
          if (event.provider === GAMING_HOLD_PROVIDER) heldByGaming = true;
        } else if (event.type === 'delta') {
          stepText += event.text;
        } else if (event.type === 'tool_calls') {
          stepCalls.push(...event.calls);
        }
      }

      if (heldByGaming) {
        throw new Error('Omitida: Modo Juego activo (GPU reservada).');
      }

      if (stepText.trim()) {
        finalText = stepText.trim();
      }

      if (stepCalls.length === 0 || step === maxSteps - 1) {
        break;
      }

      workingMessages.push({ role: 'assistant', content: stepText, toolCalls: stepCalls });

      const hasReadCall = stepCalls.some((c) => readToolIds.has(c.name));
      for (const call of stepCalls) {
        if (call.name.startsWith('automation.')) {
          workingMessages.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: JSON.stringify({ error: true, code: 'forbidden', message: 'Las automatizaciones no pueden invocar automation.*.' }),
          });
          continue;
        }
        if (hasReadCall && writeToolIds.has(call.name)) {
          this.logger.debug(`Deferred write tool ${call.name} until read calls in the same step finish.`);
          workingMessages.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: JSON.stringify({
              deferred: true,
              message:
                'Esperá los resultados reales de las herramientas de lectura de este paso antes de invocar esta escritura en el paso siguiente (sin placeholders).',
            }),
          });
          continue;
        }
        try {
          const outcome = await this.tools.invoke({
            toolId: call.name,
            rawArguments: call.arguments,
            user,
            source: 'llm',
            providerLocality: 'local',
          });
          if (outcome.status === 'succeeded') {
            toolsExecuted.push(call.name);
            const unlocked =
              call.name === DISCOVER_TOOL_ID
                ? unlockDiscoveredWorkflowTools(safeById, toolSpecs, readToolIds, writeToolIds, outcome.result)
                : [];
            const payload =
              unlocked.length > 0 &&
              outcome.result &&
              typeof outcome.result === 'object' &&
              !Array.isArray(outcome.result)
                ? { ...(outcome.result as Record<string, unknown>), unlockedTools: unlocked }
                : (outcome.result ?? null);
            workingMessages.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: capToolContent(JSON.stringify(payload)),
            });
          } else {
            workingMessages.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: JSON.stringify({
                status: 'pending_approval',
                note: 'Las acciones L2 no se ejecutan automáticamente.',
              }),
            });
          }
        } catch (error) {
          const code = error instanceof ToolError ? error.code : 'execution_failed';
          const message = error instanceof ToolError ? error.message : 'Tool execution failed';
          this.logger.warn(`Workflow tool ${call.name} failed (${code}): ${message}`);
          workingMessages.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: JSON.stringify({ error: true, code, message }),
          });
        }
      }
    }

    const summary =
      finalText ||
      (toolsExecuted.length > 0
        ? `Flujo completado. Herramientas ejecutadas: ${[...new Set(toolsExecuted)].join(', ')}.`
        : 'Flujo ejecutado sin texto de salida.');

    return { summary, toolsExecuted };
  }
}
