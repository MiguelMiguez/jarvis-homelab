import { useEffect, useMemo, useState } from 'react';
import type { AgentInfo } from '../../interfaces';
import { isAbortError } from '../../services/api';
import { listAgents } from '../../services/agents.service';
import type { ModelOption } from './useChatModels';

export const AUTO_AGENT_ID = 'auto';

/** Loads sequential specialist agents from GET /agents and tracks the selected agent id. */
export function useChatAgents() {
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [agentId, setAgentId] = useState<string>(AUTO_AGENT_ID);

  useEffect(() => {
    const controller = new AbortController();
    listAgents({ signal: controller.signal })
      .then(setAgents)
      .catch((error: unknown) => {
        if (!isAbortError(error)) setAgents([]);
      });
    return () => controller.abort();
  }, []);

  const agentOptions = useMemo<ModelOption[]>(() => {
    return [
      { value: AUTO_AGENT_ID, label: 'Automático' },
      ...agents.map((agent) => ({ value: agent.id, label: agent.name })),
    ];
  }, [agents]);

  return { agentId, setAgentId, agentOptions };
}
