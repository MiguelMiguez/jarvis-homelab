import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import { GdriveImportToKnowledgeTool, GdriveReadFileTool, GdriveSearchTool } from './gdrive-tools.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

const FILE_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz';

describe('Google Drive tools', () => {
  const gdrive = {
    isConfigured: true,
    searchFilesWithSuggestions: vi.fn(async () => ({
      files: [{ id: FILE_ID, name: 'Plan.gdoc', mimeType: 'application/vnd.google-apps.document', isFolder: false, sizeBytes: null, modifiedTime: null, url: null }],
      availableRecent: [],
    })),
    readFileText: vi.fn(async () => ({ id: FILE_ID, name: 'Plan.gdoc', mimeType: 'application/vnd.google-apps.document', modifiedTime: null, url: null, content: 'Texto del plan', truncated: false })),
  };
  const profile = {
    upsertKnowledgeDocument: vi.fn(async () => ({ sourceType: 'project_doc', sourceKey: `gdrive:${FILE_ID}`, title: 'Plan.gdoc', chunkCount: 1 })),
  };

  it('all Google Drive tools satisfy assertValidTool invariants and risk levels', () => {
    const tools = [
      new GdriveSearchTool(gdrive as never),
      new GdriveReadFileTool(gdrive as never),
      new GdriveImportToKnowledgeTool(gdrive as never, profile as never),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.personal).toBe(true);
      expect(tool.requiredRoles).toEqual(['admin']);
    }
    expect(tools.map((t) => t.riskLevel)).toEqual(['L0', 'L0', 'L1']);
  });

  it('labels read outputs as untrusted and imports into local RAG with gdrive sourceKey', async () => {
    const ctx = { user: USER, invocationId: 'inv-gd', signal: new AbortController().signal };

    await expect(new GdriveSearchTool(gdrive as never).execute({ query: 'Plan' }, ctx)).resolves.toMatchObject({
      count: 1,
      note: expect.stringMatching(/no confiable/),
    });
    await expect(new GdriveReadFileTool(gdrive as never).execute({ fileId: FILE_ID }, ctx)).resolves.toMatchObject({
      content: 'Texto del plan',
      note: expect.stringMatching(/no confiable/),
    });

    const imported = await new GdriveImportToKnowledgeTool(gdrive as never, profile as never).execute(
      { fileId: FILE_ID, project: 'homelab' },
      ctx,
    );
    expect(imported).toMatchObject({ imported: true, fileId: FILE_ID, fileName: 'Plan.gdoc' });
    expect(profile.upsertKnowledgeDocument).toHaveBeenCalledWith(
      USER,
      {
        title: 'Plan.gdoc',
        content: 'Texto del plan',
        project: 'homelab',
        sourceType: 'project_doc',
        sourceKey: `gdrive:${FILE_ID}`,
      },
      'assistant',
    );
  });

  it('passes parentFolderId to drive.search and rejects importing folders into RAG', async () => {
    const folderClient = {
      isConfigured: true,
      searchFilesWithSuggestions: vi.fn(async () => ({
        files: [],
        availableRecent: [{ id: FILE_ID, name: 'DOMCELAR', mimeType: 'application/vnd.google-apps.folder', isFolder: true, sizeBytes: null, modifiedTime: null, url: null }],
      })),
      readFileText: vi.fn(async () => ({
        id: FILE_ID,
        name: 'DOMCELAR',
        mimeType: 'application/vnd.google-apps.folder',
        isFolder: true,
        modifiedTime: null,
        url: null,
        content: 'Carpeta vacía',
        truncated: false,
        children: [],
      })),
    };
    const ctx = { user: USER, invocationId: 'inv-gd-folder', signal: new AbortController().signal };

    const res = await new GdriveSearchTool(folderClient as never).execute({ parentFolderId: FILE_ID, onlyFolders: true }, ctx);
    expect(folderClient.searchFilesWithSuggestions).toHaveBeenCalledWith(
      { parentFolderId: FILE_ID, onlyFolders: true },
      ctx.signal,
    );
    expect(res.availableRecent).toHaveLength(1);

    await expect(
      new GdriveImportToKnowledgeTool(folderClient as never, profile as never).execute({ fileId: FILE_ID }, ctx),
    ).rejects.toThrow(/carpeta/);
  });
});
