import { BadRequestException, NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { ToolError } from './tool-error.js';
import { ToolRegistry } from './tool-registry.js';
import { NO_PARAMETERS, NoArguments, type ToolDefinition } from './tool.types.js';
import { ToolsService, type InvokeRequest } from './tools.service.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

function readTool(id: string, personal: boolean): ToolDefinition {
  return {
    id,
    description: id,
    category: 'read',
    riskLevel: 'L0',
    requiredRoles: ['admin', 'member'],
    parameters: NO_PARAMETERS,
    argsType: NoArguments,
    personal,
    execute: vi.fn(async () => ({ ok: true })),
  };
}

function setup() {
  const personal = readTool('memory.recall', true);
  const shared = readTool('system.api_health', false);
  const registry = new ToolRegistry([personal, shared]);
  const prisma = {
    toolInvocation: {
      create: vi.fn(async () => ({ id: 'inv-1' })),
      update: vi.fn(async () => ({})),
    },
  };
  const audit = { record: vi.fn(async () => undefined) };
  const service = new ToolsService(registry, prisma as never, audit as never);
  return { service, prisma, audit, personal, shared };
}

const request = (overrides: Partial<InvokeRequest>): InvokeRequest => ({
  toolId: 'memory.recall',
  rawArguments: {},
  user: USER,
  source: 'llm',
  ...overrides,
});

describe('ToolsService personal tools and provider locality (ADR-0007, ADR-0010 review H2)', () => {
  it.each([
    ['a cloud provider', { providerLocality: 'cloud' as const }],
    ['an unknown provider locality (fail closed)', {}],
  ])('rejects a personal tool proposed by %s before anything is stored', async (_label, extra) => {
    const { service, prisma, audit, personal } = setup();

    const error = await service.invoke(request(extra)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ToolError);
    expect(error).toMatchObject({ code: 'forbidden', message: 'Herramienta personal no disponible para proveedores cloud.' });
    expect(personal.execute).not.toHaveBeenCalled();
    expect(prisma.toolInvocation.create).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'tool.invoke',
        outcome: 'denied',
        metadata: expect.objectContaining({ reason: 'personal_tool_non_local_provider', source: 'llm' }),
      }),
    );
  });

  it('runs a personal tool proposed by a local provider', async () => {
    const { service, personal } = setup();

    await expect(service.invoke(request({ providerLocality: 'local' }))).resolves.toMatchObject({
      status: 'succeeded',
      toolId: 'memory.recall',
    });
    expect(personal.execute).toHaveBeenCalledTimes(1);
  });

  it('keeps user-initiated calls (UI/API) and non-personal tools unaffected', async () => {
    const { service, personal, shared } = setup();

    await expect(service.invoke(request({ source: 'user' }))).resolves.toMatchObject({ status: 'succeeded' });
    await expect(
      service.invoke(request({ toolId: 'system.api_health', providerLocality: 'cloud' })),
    ).resolves.toMatchObject({ status: 'succeeded', toolId: 'system.api_health' });
    expect(personal.execute).toHaveBeenCalledTimes(1);
    expect(shared.execute).toHaveBeenCalledTimes(1);
  });

  it('maps domain BadRequestException and NotFoundException to actionable invalid_arguments ToolError', async () => {
    const failing = readTool('memory.recall', true);
    (failing.execute as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new NotFoundException('Project not found'))
      .mockRejectedValueOnce(new BadRequestException('Reminder title cannot be empty'))
      .mockRejectedValueOnce(new Error('secret db crash'));
    const registry = new ToolRegistry([failing]);
    const prisma = {
      toolInvocation: {
        create: vi.fn(async () => ({ id: 'inv-err' })),
        update: vi.fn(async () => ({})),
      },
    };
    const audit = { record: vi.fn(async () => undefined) };
    const service = new ToolsService(registry, prisma as never, audit as never);

    await expect(service.invoke(request({ providerLocality: 'local' }))).rejects.toMatchObject({
      code: 'invalid_arguments',
      message: 'Project not found',
    });
    await expect(service.invoke(request({ providerLocality: 'local' }))).rejects.toMatchObject({
      code: 'invalid_arguments',
      message: 'Reminder title cannot be empty',
    });
    await expect(service.invoke(request({ providerLocality: 'local' }))).rejects.toMatchObject({
      code: 'execution_failed',
      message: 'The tool failed to execute',
    });
  });
});
