import { vi } from 'vitest';
import { GdriveClient, escapeDriveQuery } from './gdrive.client.js';

const CLIENT_ID = 'gd-client-id';
const CLIENT_SECRET = 'gd-super-secret-value';
const REFRESH_TOKEN = 'gd-super-refresh-token';
const ACCESS_TOKEN = 'gd-access-token-1';
const FILE_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('GdriveClient', () => {
  const configured = {
    gdrive: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: REFRESH_TOKEN },
  };
  const unconfigured = { gdrive: null };

  it('fails clearly when Google Drive is not configured', async () => {
    const client = new GdriveClient(unconfigured as never);
    await expect(client.searchFiles({}, new AbortController().signal)).rejects.toThrow(/GDRIVE_CLIENT_ID/);
  });

  it('escapes Drive query strings safely', () => {
    expect(escapeDriveQuery("miguel's \\notes")).toBe("miguel\\'s \\\\notes");
  });

  it('refreshes and caches OAuth2 token and retries once on 401', async () => {
    let tokenCalls = 0;
    let fileCalls = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      if (url === 'https://oauth2.googleapis.com/token') {
        tokenCalls++;
        return jsonResponse({ access_token: `${ACCESS_TOKEN}-${tokenCalls}`, expires_in: 3600 });
      }
      fileCalls++;
      if (fileCalls === 1) return new Response('expired', { status: 401 });
      return jsonResponse({
        files: [
          {
            id: FILE_ID,
            name: 'Presupuesto 2026',
            mimeType: 'application/vnd.google-apps.spreadsheet',
            modifiedTime: '2026-12-27T00:00:00Z',
            webViewLink: 'https://docs.google.com/spreadsheets/d/1',
          },
        ],
      });
    });

    const client = new GdriveClient(configured as never, fetchMock as never);
    const signal = new AbortController().signal;

    const files = await client.searchFiles({ query: "presupuesto's" }, signal);
    expect(files).toHaveLength(1);
    expect(files[0]!.name).toBe('Presupuesto 2026');
    expect(tokenCalls).toBe(2);

    const searchCall = fetchMock.mock.calls[3] as unknown as [string, RequestInit];
    expect(decodeURIComponent(searchCall[0])).toContain("presupuesto\\'s");

    // Reuses cached token on second call
    await client.searchFiles({}, signal);
    expect(tokenCalls).toBe(2);
  });

  it('exports Google Docs as plain text and Sheets as CSV, and downloads plain text files', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('oauth2.googleapis.com')) return jsonResponse({ access_token: ACCESS_TOKEN, expires_in: 3600 });
      if (url.includes('/export?mimeType=text%2Fplain')) return new Response('Contenido Doc', { status: 200 });
      if (url.includes('/export?mimeType=text%2Fcsv')) return new Response('col1,col2\n1,2', { status: 200 });
      if (url.includes('?alt=media')) return new Response('linea 1\nlinea 2', { status: 200 });
      if (url.includes('fields=')) {
        if (url.includes('DOC_ID_12345')) {
          return jsonResponse({ id: 'DOC_ID_12345', name: 'Mi Doc', mimeType: 'application/vnd.google-apps.document' });
        }
        if (url.includes('SHEET_ID_123')) {
          return jsonResponse({ id: 'SHEET_ID_123', name: 'Mi Sheet', mimeType: 'application/vnd.google-apps.spreadsheet' });
        }
        if (url.includes('TXT_ID_12345')) {
          return jsonResponse({ id: 'TXT_ID_12345', name: 'notas.txt', mimeType: 'text/plain', size: '16' });
        }
        return jsonResponse({ id: 'BIN_ID_12345', name: 'video.mp4', mimeType: 'video/mp4', size: '500' });
      }
      return jsonResponse({});
    });

    const client = new GdriveClient(configured as never, fetchMock as never);
    const signal = new AbortController().signal;

    const doc = await client.readFileText('DOC_ID_12345', 1000, signal);
    expect(doc.content).toBe('Contenido Doc');

    const sheet = await client.readFileText('SHEET_ID_123', 1000, signal);
    expect(sheet.content).toBe('col1,col2\n1,2');

    const txt = await client.readFileText('TXT_ID_12345', 1000, signal);
    expect(txt.content).toBe('linea 1\nlinea 2');

    await expect(client.readFileText('BIN_ID_12345', 1000, signal)).rejects.toThrow(/no soportado/);
  });

  it('rejects invalid fileIds and never leaks secrets on token refresh error', async () => {
    const tokenFail = vi.fn(async () => new Response(`bad ${CLIENT_SECRET} ${REFRESH_TOKEN}`, { status: 400 }));
    const failClient = new GdriveClient(configured as never, tokenFail as never);
    const err = await failClient.searchFiles({}, new AbortController().signal).catch((e: unknown) => e);
    expect((err as Error).message).not.toContain(CLIENT_SECRET);
    expect((err as Error).message).not.toContain(REFRESH_TOKEN);

    const okClient = new GdriveClient(configured as never, vi.fn() as never);
    await expect(okClient.readFileText('../bad', 1000, new AbortController().signal)).rejects.toThrow(/inválido/);
  });

  it('lists folder contents via parentFolderId or readFileText, including shared drive flags', async () => {
    const folderId = 'FOLDER_ID_12345';
    const childId = 'CHILD_ID_123456';
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('oauth2.googleapis.com')) return jsonResponse({ access_token: ACCESS_TOKEN, expires_in: 3600 });
      if (url.includes(`/files/${folderId}?`)) {
        return jsonResponse({ id: folderId, name: 'DOMCELAR', mimeType: 'application/vnd.google-apps.folder' });
      }
      if (url.includes('in+parents') || decodeURIComponent(url).includes('in parents')) {
        expect(url).toContain('supportsAllDrives=true');
        expect(url).toContain('includeItemsFromAllDrives=true');
        return jsonResponse({
          files: [
            { id: childId, name: 'Presupuesto.xlsx', mimeType: 'application/vnd.google-apps.spreadsheet', modifiedTime: '2026-12-20T00:00:00Z' },
          ],
        });
      }
      return jsonResponse({ files: [] });
    });

    const client = new GdriveClient(configured as never, fetchMock as never);
    const folder = await client.readFileText(folderId, 2000, new AbortController().signal);
    expect(folder.isFolder).toBe(true);
    expect(folder.children).toHaveLength(1);
    expect(folder.content).toContain('Presupuesto.xlsx');
    expect(folder.content).toContain(childId);
  });

  it('falls back to OR name search when multi-word search returns 0 results', async () => {
    let fileCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('oauth2.googleapis.com')) return jsonResponse({ access_token: ACCESS_TOKEN, expires_in: 3600 });
      fileCalls++;
      if (fileCalls === 1) return jsonResponse({ files: [] });
      return jsonResponse({
        files: [{ id: FILE_ID, name: 'Asado_2025', mimeType: 'application/vnd.google-apps.document' }],
      });
    });

    const client = new GdriveClient(configured as never, fetchMock as never);
    const results = await client.searchFiles({ query: 'asados anuales' }, new AbortController().signal);
    expect(fileCalls).toBe(2);
    expect(results).toHaveLength(1);
    expect(results[0]!.name).toBe('Asado_2025');
  });

  it('supports onlyFolders, accent/plural fuzzy fallback, and recent suggestions on empty search', async () => {
    let call = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('oauth2.googleapis.com')) return jsonResponse({ access_token: ACCESS_TOKEN, expires_in: 3600 });
      call++;
      // Call 1: onlyFolders direct query -> verify folder mimeType
      if (call === 1) {
        expect(decodeURIComponent(url.replace(/\+/g, ' '))).toContain("mimeType = 'application/vnd.google-apps.folder'");
        return jsonResponse({
          files: [{ id: FILE_ID, name: 'DOMCELAR', mimeType: 'application/vnd.google-apps.folder' }],
        });
      }
      // Calls 2, 3, 4: fuzzy fallback for 'gasto mensual' -> exact 0, OR 0, recent returns 'Nuevos Gastos Mensuales'
      if (call === 2 || call === 3) return jsonResponse({ files: [] });
      if (call === 4) {
        return jsonResponse({
          files: [{ id: FILE_ID, name: 'Nuevos Gastos Mensuales', mimeType: 'application/vnd.google-apps.spreadsheet' }],
        });
      }
      // Calls 5, 6, 7: suggestions for unmatched query
      if (call === 5 || call === 6) return jsonResponse({ files: [] });
      return jsonResponse({
        files: [{ id: FILE_ID, name: 'Asados Anuales', mimeType: 'application/vnd.google-apps.spreadsheet' }],
      });
    });

    const client = new GdriveClient(configured as never, fetchMock as never);
    const signal = new AbortController().signal;

    const folders = await client.searchFiles({ onlyFolders: true }, signal);
    expect(folders).toHaveLength(1);
    expect(folders[0]!.isFolder).toBe(true);

    const fuzzy = await client.searchFiles({ query: 'gasto mensual' }, signal);
    expect(fuzzy.map((f) => f.name)).toEqual(['Nuevos Gastos Mensuales']);

    const suggested = await client.searchFilesWithSuggestions({ query: 'inexistente xyz' }, signal);
    expect(suggested.files).toEqual([]);
    expect(suggested.availableRecent.map((f) => f.name)).toEqual(['Asados Anuales']);
  });
});
