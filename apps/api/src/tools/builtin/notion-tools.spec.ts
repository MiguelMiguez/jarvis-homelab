import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  NotionAppendBlocksTool,
  NotionArchivePageTool,
  NotionCreatePageTool,
  NotionQueryDatabaseTool,
  NotionReadPageTool,
  NotionSearchTool,
  NotionUpdatePageTool,
} from './notion-tools.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

const PAGE_ID = '11111111-2222-3333-4444-555555555555';

describe('Notion tools', () => {
  const client = {
    isConfigured: true,
    searchWithSuggestions: vi.fn(async () => ({
      items: [{ id: PAGE_ID, object: 'page', title: 'Notas', url: null, lastEditedTime: null }],
      availableItems: [],
    })),
    readPage: vi.fn(async () => ({ id: PAGE_ID, title: 'Notas', url: null, lastEditedTime: null, content: 'hola', truncated: false })),
    queryDatabase: vi.fn(async () => [{ id: PAGE_ID, url: null, lastEditedTime: null, properties: { Name: 'A' } }]),
    createPage: vi.fn(async () => ({ id: PAGE_ID, title: 'Nueva', url: null })),
    updatePageTitle: vi.fn(async () => ({ id: PAGE_ID, title: 'Renombrada', url: null })),
    appendBlocks: vi.fn(async () => ({ pageId: PAGE_ID, appendedBlocks: 2 })),
    archivePage: vi.fn(async () => ({ id: PAGE_ID, archived: true, url: null })),
  };

  it('all Notion tools satisfy assertValidTool invariants and privacy rules', () => {
    const tools = [
      new NotionSearchTool(client as never),
      new NotionReadPageTool(client as never),
      new NotionQueryDatabaseTool(client as never),
      new NotionCreatePageTool(client as never),
      new NotionUpdatePageTool(client as never),
      new NotionAppendBlocksTool(client as never),
      new NotionArchivePageTool(client as never),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.personal).toBe(true);
      expect(tool.requiredRoles).toEqual(['admin']);
    }
    expect(tools[0]!.riskLevel).toBe('L0');
    expect(tools[1]!.riskLevel).toBe('L0');
    expect(tools[2]!.riskLevel).toBe('L0');
    expect(tools[3]!.riskLevel).toBe('L1');
    expect(tools[4]!.riskLevel).toBe('L1');
    expect(tools[5]!.riskLevel).toBe('L1');
    expect(tools[6]!.riskLevel).toBe('L1');
  });

  it('delegates execution and labels read outputs as untrusted data', async () => {
    const signal = new AbortController().signal;
    const ctx = { user: USER, invocationId: 'inv-notion', signal };

    const searchRes = await new NotionSearchTool(client as never).execute({ query: 'Notas' }, ctx);
    expect(searchRes.count).toBe(1);
    expect(searchRes.note).toMatch(/no confiable/);

    const readRes = await new NotionReadPageTool(client as never).execute({ pageId: PAGE_ID }, ctx);
    expect(readRes.content).toBe('hola');
    expect(readRes.note).toMatch(/no confiable/);

    const queryRes = await new NotionQueryDatabaseTool(client as never).execute({ databaseId: PAGE_ID }, ctx);
    expect(queryRes.count).toBe(1);
    expect(queryRes.note).toMatch(/no confiable/);

    await expect(new NotionCreatePageTool(client as never).execute({ title: 'Nueva' }, ctx)).resolves.toMatchObject({ id: PAGE_ID });
    await expect(
      new NotionUpdatePageTool(client as never).execute({ pageId: PAGE_ID, title: 'Renombrada' }, ctx),
    ).resolves.toMatchObject({ id: PAGE_ID, title: 'Renombrada' });
    await expect(new NotionAppendBlocksTool(client as never).execute({ pageId: PAGE_ID, content: 'abc' }, ctx)).resolves.toEqual({
      pageId: PAGE_ID,
      appendedBlocks: 2,
    });
    await expect(new NotionArchivePageTool(client as never).execute({ pageId: PAGE_ID }, ctx)).resolves.toEqual({
      id: PAGE_ID,
      archived: true,
      url: null,
    });
  });
});
