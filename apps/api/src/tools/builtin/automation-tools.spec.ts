import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  AutomationCreateTool,
  AutomationListTool,
  AutomationRunNowTool,
  AutomationToggleTool,
} from './automation-tools.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('AUTOMATION_TOOLS (Stage 6)', () => {
  it('validates invariants and marks all automation tools as personal', async () => {
    const service = {
      list: vi.fn(async () => []),
      create: vi.fn(async () => ({ id: 'a-1' })),
      update: vi.fn(async () => ({ id: 'a-1', enabled: false })),
      runById: vi.fn(async () => ({ id: 'r-1', status: 'succeeded' })),
    };

    const tools = [
      new AutomationListTool(service as never),
      new AutomationCreateTool(service as never),
      new AutomationToggleTool(service as never),
      new AutomationRunNowTool(service as never),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.personal).toBe(true);
    }

    const ctx = { user: USER, invocationId: 'inv-1', signal: new AbortController().signal };
    await tools[1]!.execute(
      { name: 'Test', scheduleHour: 9, actionType: 'notify_message', message: 'Hola' } as never,
      ctx,
    );
    expect(service.create).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ name: 'Test', scheduleHour: 9, actionConfig: { message: 'Hola' } }),
      'assistant',
    );
  });
});
