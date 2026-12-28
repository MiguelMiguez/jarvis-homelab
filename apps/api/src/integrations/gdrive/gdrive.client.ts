import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GDRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const GDRIVE_MAX_RESPONSE_BYTES = 1 * 1024 * 1024;
const GDRIVE_READ_MAX_CHARS = 16_000;
const TOKEN_REFRESH_MARGIN_MS = 60_000;
const GDRIVE_ID_RE = /^[A-Za-z0-9_-]{10,128}$/;
const MIME_TYPE_RE = /^[a-zA-Z0-9.+/-]{3,128}$/;
export const GDRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';

// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

const WORKSPACE_EXPORTS: Readonly<Record<string, string>> = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
  'application/vnd.google-apps.presentation': 'text/plain',
};

const TEXT_MIME_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-yaml',
  'application/markdown',
]);

function isReadableTextMime(mimeType: string): boolean {
  return mimeType.startsWith('text/') || TEXT_MIME_TYPES.has(mimeType);
}

function sanitize(value: string): string {
  return value.replace(CONTROL_CHARS, ' ');
}

function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenMatchesFuzzy(haystack: string, token: string): boolean {
  if (!token) return false;
  if (haystack.includes(token)) return true;
  if (token.length >= 4 && token.endsWith('s')) {
    return haystack.includes(token.slice(0, -1));
  }
  return false;
}

export function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export interface GdriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  sizeBytes: number | null;
  modifiedTime: string | null;
  url: string | null;
}

export interface GdriveFileContent {
  id: string;
  name: string;
  mimeType: string;
  isFolder?: boolean;
  modifiedTime: string | null;
  url: string | null;
  content: string;
  truncated: boolean;
  children?: GdriveFileSummary[];
}

interface RawTokenResponse {
  access_token?: string;
  expires_in?: number;
}

interface RawDriveFile {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

function assertFileId(fileId: string): string {
  const trimmed = fileId.trim();
  if (!GDRIVE_ID_RE.test(trimmed)) {
    throw new ToolError('invalid_arguments', 'fileId de Google Drive inválido.');
  }
  return trimmed;
}

async function readTextCapped(res: Response): Promise<string> {
  const tooLarge = () => new ToolError('execution_failed', 'El archivo de Google Drive supera el límite de 1 MiB.');
  const declared = Number(res.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > GDRIVE_MAX_RESPONSE_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!res.body) return '';

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > GDRIVE_MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * On-demand OAuth2 refresh-token client for the Google Drive REST v3 API (ADR-0029).
 * Credentials and access tokens remain strictly in memory and never appear in logs or errors.
 */
@Injectable()
export class GdriveClient {
  private cachedToken: { token: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get isConfigured(): boolean {
    return this.config.gdrive !== null;
  }

  async searchFiles(
    options: { query?: string; mimeType?: string; parentFolderId?: string; onlyFolders?: boolean; limit?: number },
    signal: AbortSignal,
  ): Promise<GdriveFileSummary[]> {
    const pageSize = Math.max(1, Math.min(50, options.limit ?? 15));
    const baseClauses: string[] = ['trashed = false'];
    if (options.parentFolderId?.trim()) {
      const safeParent = assertFileId(options.parentFolderId);
      baseClauses.push(`'${safeParent}' in parents`);
    }
    if (options.onlyFolders) {
      baseClauses.push(`mimeType = '${GDRIVE_FOLDER_MIME}'`);
    } else if (options.mimeType?.trim()) {
      const mime = options.mimeType.trim();
      if (!MIME_TYPE_RE.test(mime)) {
        throw new ToolError('invalid_arguments', 'mimeType inválido para la búsqueda en Google Drive.');
      }
      baseClauses.push(`mimeType = '${escapeDriveQuery(mime)}'`);
    }

    const rawQuery = options.query?.trim() ?? '';
    const tokens = rawQuery
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .slice(0, 5);

    const runQuery = async (clauses: string[], take = pageSize) => {
      const params = new URLSearchParams({
        q: clauses.join(' and '),
        pageSize: String(take),
        orderBy: 'modifiedTime desc',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
        fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink)',
      });
      const raw = await this.requestJson<{ files?: RawDriveFile[] }>(`/files?${params.toString()}`, signal);
      return (raw.files ?? [])
        .filter((f): f is RawDriveFile & { id: string } => typeof f.id === 'string')
        .map((f) => {
          const mimeType = f.mimeType ?? 'application/octet-stream';
          return {
            id: f.id,
            name: sanitize(f.name ?? '(Sin nombre)').slice(0, 200),
            mimeType,
            isFolder: mimeType === GDRIVE_FOLDER_MIME,
            sizeBytes: f.size !== undefined && Number.isFinite(Number(f.size)) ? Number(f.size) : null,
            modifiedTime: f.modifiedTime ?? null,
            url: f.webViewLink ?? null,
          };
        });
    };

    if (tokens.length === 0) {
      return runQuery(baseClauses);
    }

    let results: GdriveFileSummary[];
    if (tokens.length === 1) {
      const escaped = escapeDriveQuery(tokens[0]!);
      results = await runQuery([...baseClauses, `(name contains '${escaped}' or fullText contains '${escaped}')`]);
    } else {
      const escapedFull = escapeDriveQuery(rawQuery);
      const andNames = tokens.map((t) => `name contains '${escapeDriveQuery(t)}'`).join(' and ');
      results = await runQuery([...baseClauses, `((${andNames}) or fullText contains '${escapedFull}')`]);
      if (results.length === 0 && !options.parentFolderId?.trim() && !options.mimeType?.trim()) {
        const fallbackTokens = tokens.filter((t) => t.length >= 3);
        if (fallbackTokens.length > 0) {
          const orNames = fallbackTokens.map((t) => `name contains '${escapeDriveQuery(t)}'`).join(' or ');
          results = await runQuery([...baseClauses, `(${orNames})`]);
        }
      }
    }

    if (results.length > 0) return results;

    // Fuzzy accent/plural-insensitive fallback over the 50 most recent matching items.
    const normalizedTokens = normalizeForMatch(rawQuery).split(' ').filter((t) => t.length >= 3);
    if (normalizedTokens.length === 0) return results;
    const recent = await runQuery(baseClauses, 50);
    return recent
      .map((file) => {
        const hay = normalizeForMatch(file.name);
        const hits = normalizedTokens.reduce((acc, tok) => acc + (tokenMatchesFuzzy(hay, tok) ? 1 : 0), 0);
        return { file, hits };
      })
      .filter((entry) => entry.hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, pageSize)
      .map((entry) => entry.file);
  }

  async searchFilesWithSuggestions(
    options: { query?: string; mimeType?: string; parentFolderId?: string; onlyFolders?: boolean; limit?: number },
    signal: AbortSignal,
  ): Promise<{ files: GdriveFileSummary[]; availableRecent: GdriveFileSummary[] }> {
    const files = await this.searchFiles(options, signal);
    if (files.length > 0 || !options.query?.trim()) {
      return { files, availableRecent: [] };
    }
    const availableRecent = await this.searchFiles(
      {
        onlyFolders: options.onlyFolders,
        parentFolderId: options.parentFolderId,
        limit: 10,
      },
      signal,
    );
    return { files: [], availableRecent };
  }

  async listFolder(folderId: string, limit = 50, signal: AbortSignal): Promise<GdriveFileSummary[]> {
    return this.searchFiles({ parentFolderId: folderId, limit }, signal);
  }

  async readFileText(
    fileId: string,
    maxChars = GDRIVE_READ_MAX_CHARS,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<GdriveFileContent> {
    const safeId = assertFileId(fileId);
    const meta = await this.requestJson<RawDriveFile>(
      `/files/${safeId}?supportsAllDrives=true&fields=id,name,mimeType,size,modifiedTime,webViewLink`,
      signal,
    );
    const mimeType = meta.mimeType ?? 'application/octet-stream';

    if (mimeType === GDRIVE_FOLDER_MIME) {
      const children = await this.listFolder(safeId, 50, signal);
      const listing =
        children.length === 0
          ? 'Carpeta vacía (0 elementos).'
          : children
              .map((c) => {
                const kind = c.isFolder ? 'carpeta' : c.mimeType;
                const mod = c.modifiedTime ? ` · mod: ${c.modifiedTime.slice(0, 10)}` : '';
                return `- ${c.name} [${kind}] (id: ${c.id})${mod}`;
              })
              .join('\n');
      return {
        id: meta.id ?? safeId,
        name: sanitize(meta.name ?? '(Sin nombre)').slice(0, 200),
        mimeType,
        isFolder: true,
        modifiedTime: meta.modifiedTime ?? null,
        url: meta.webViewLink ?? null,
        content: listing,
        truncated: children.length >= 50,
        children,
      };
    }

    const exportMime = WORKSPACE_EXPORTS[mimeType];

    let text: string;
    if (exportMime) {
      text = await this.requestText(
        `/files/${safeId}/export?mimeType=${encodeURIComponent(exportMime)}`,
        signal,
      );
    } else if (isReadableTextMime(mimeType)) {
      const declaredSize = meta.size !== undefined ? Number(meta.size) : Number.NaN;
      if (Number.isFinite(declaredSize) && declaredSize > GDRIVE_MAX_RESPONSE_BYTES) {
        throw new ToolError('execution_failed', 'El archivo de Google Drive supera el límite de 1 MiB.');
      }
      text = await this.requestText(`/files/${safeId}?alt=media`, signal);
    } else {
      throw new ToolError(
        'invalid_arguments',
        `Tipo de archivo no soportado (${mimeType}). Solo se admiten Google Docs, Sheets, Slides y archivos de texto/JSON/CSV hasta 1 MiB.`,
      );
    }

    const cap = Math.max(500, Math.min(30_000, maxChars));
    const cleaned = sanitize(text);
    const truncated = cleaned.length > cap;
    return {
      id: meta.id ?? safeId,
      name: sanitize(meta.name ?? '(Sin nombre)').slice(0, 200),
      mimeType,
      modifiedTime: meta.modifiedTime ?? null,
      url: meta.webViewLink ?? null,
      content: truncated ? `${cleaned.slice(0, cap)}\n[...truncado...]` : cleaned,
      truncated,
    };
  }

  private requireConfig() {
    const cfg = this.config.gdrive;
    if (!cfg) {
      throw new ToolError(
        'execution_failed',
        'Google Drive no está configurado todavía (faltan GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET y GDRIVE_REFRESH_TOKEN).',
      );
    }
    return cfg;
  }

  private async getAccessToken(signal: AbortSignal): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt) {
      return this.cachedToken.token;
    }
    const cfg = this.requireConfig();
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
      grant_type: 'refresh_token',
    });

    let res: Response;
    try {
      res = await this.fetchFn(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: body.toString(),
        redirect: 'error',
        signal,
      });
    } catch {
      throw new ToolError('execution_failed', 'No se pudo conectar con la autenticación de Google Drive.');
    }

    if (!res.ok) {
      throw new ToolError('execution_failed', `No se pudo renovar el token de Google Drive (HTTP ${res.status}).`);
    }
    const text = await readTextCapped(res);
    const parsed = (text.trim() ? JSON.parse(text) : {}) as RawTokenResponse;
    if (!parsed.access_token) {
      throw new ToolError('execution_failed', 'Google OAuth no devolvió un access_token válido.');
    }
    const expiresInMs = Math.max(60, parsed.expires_in ?? 3600) * 1000;
    this.cachedToken = {
      token: parsed.access_token,
      expiresAt: Date.now() + expiresInMs - TOKEN_REFRESH_MARGIN_MS,
    };
    return parsed.access_token;
  }

  private async requestJson<T>(path: string, signal: AbortSignal): Promise<T> {
    const text = await this.requestText(path, signal);
    return (text.trim() ? JSON.parse(text) : {}) as T;
  }

  private async requestText(path: string, signal: AbortSignal, retried = false): Promise<string> {
    const token = await this.getAccessToken(signal);
    let res: Response;
    try {
      res = await this.fetchFn(`${GDRIVE_API_BASE}${path}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          accept: '*/*',
        },
        redirect: 'error',
        signal,
      });
    } catch {
      throw new ToolError('execution_failed', 'No se pudo conectar con la API de Google Drive.');
    }

    if (res.status === 401 && !retried) {
      this.cachedToken = null;
      return this.requestText(path, signal, true);
    }
    if (res.status === 401 || res.status === 403) {
      throw new ToolError('execution_failed', 'Token de Google Drive inválido o sin permisos sobre el archivo.');
    }
    if (res.status === 404) {
      throw new ToolError('execution_failed', 'Archivo de Google Drive no encontrado.');
    }
    if (res.status === 429) {
      throw new ToolError('execution_failed', 'Google Drive limitó temporalmente las consultas (HTTP 429).');
    }
    if (!res.ok) {
      throw new ToolError('execution_failed', `Google Drive respondió HTTP ${res.status}.`);
    }
    return readTextCapped(res);
  }
}
