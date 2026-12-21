import { IsString } from 'class-validator';
import { ApiHealthTool, HomelabStatusTool, ListAiProvidersTool, MyAiUsageTool } from './builtin/read-tools.js';
import { ToolRegistry, assertValidTool } from './tool-registry.js';
import { NO_PARAMETERS, NoArguments, type ToolDefinition } from './tool.types.js';

class TextArgs {
  @IsString()
  text: string;
}

const base: ToolDefinition = {
  id: 'test.read',
  description: 'test',
  category: 'read',
  riskLevel: 'L0',
  requiredRoles: ['member'],
  parameters: NO_PARAMETERS,
  argsType: NoArguments,
  execute: () => Promise.resolve(null),
};

describe('assertValidTool', () => {
  it('accepts a well-formed read tool', () => {
    expect(() => assertValidTool(base)).not.toThrow();
  });

  it.each<[string, Partial<ToolDefinition>, RegExp]>([
    ['bad id', { id: 'Shell.Exec' }, /id must be/],
    ['id without domain', { id: 'exec' }, /id must be/],
    ['read tool with write risk', { riskLevel: 'L1' }, /read tools must be L0/],
    ['write tool at L0', { category: 'write' }, /write tools must be L1 or L2/],
    ['L2 open to members', { category: 'write', riskLevel: 'L2', requiredRoles: ['admin', 'member'] }, /admin-only/],
    ['L3', { category: 'write', riskLevel: 'L3' as never, requiredRoles: ['admin'] }, /L0, L1 or L2/],
    ['no roles', { requiredRoles: [] }, /at least one role/],
    ['open schema', { parameters: { ...NO_PARAMETERS, additionalProperties: true as never } }, /additionalProperties: false/],
    [
      'schema declares a property the validator does not check',
      { parameters: { ...NO_PARAMETERS, properties: { path: { type: 'string' } } } },
      /differ on: path/,
    ],
    ['validator checks a property the schema hides', { argsType: TextArgs }, /differ on: text/],
    [
      'required parameter not declared',
      { argsType: TextArgs, parameters: { ...NO_PARAMETERS, properties: { text: { type: 'string' } }, required: ['other'] } },
      /required parameter "other"/,
    ],
  ])('rejects %s', (_label, override, message) => {
    expect(() => assertValidTool({ ...base, ...override })).toThrow(message);
  });
});

describe('ToolRegistry', () => {
  it('rejects duplicate ids', () => {
    expect(() => new ToolRegistry([base, { ...base }])).toThrow(/Duplicate tool id/);
  });

  it('filters tools by role', () => {
    const registry = new ToolRegistry([
      base,
      { ...base, id: 'test.admin_only', requiredRoles: ['admin'] },
    ]);
    expect(registry.availableTo('member').map((t) => t.id)).toEqual(['test.read']);
    expect(registry.availableTo('admin').map((t) => t.id)).toEqual(['test.admin_only']);
    expect(registry.find('shell.exec')).toBeUndefined();
  });

  it('the built-in tools satisfy every invariant and are read-only L0', () => {
    const builtin = [
      new ApiHealthTool(null as never),
      new ListAiProvidersTool(null as never),
      new MyAiUsageTool(null as never),
      new HomelabStatusTool(null as never),
    ];
    const registry = new ToolRegistry(builtin);
    expect(registry.availableTo('member').map((t) => [t.id, t.category, t.riskLevel])).toEqual([
      ['system.api_health', 'read', 'L0'],
      ['ai.list_providers', 'read', 'L0'],
      ['ai.my_usage', 'read', 'L0'],
      ['homelab.status', 'read', 'L0'],
    ]);
  });
});
