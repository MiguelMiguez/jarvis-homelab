import { execFile } from 'node:child_process';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

const runFile = promisify(execFile);

const REPO_NAME_REGEX = /^[a-zA-Z0-9._-]{1,100}$/;
const IGNORED_TOP_ENTRIES = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'coverage', '__pycache__']);
const STACK_MARKERS = [
  'package.json',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  'pyproject.toml',
  'requirements.txt',
  'Cargo.toml',
  'go.mod',
  'Dockerfile',
  'compose.yaml',
  'docker-compose.yml',
  'CLAUDE.md',
  'GEMINI.md',
  'README.md',
];
const MAX_REPOS = 50;
const MAX_FILE_LINES = 200;
const MAX_FILE_CHARS = 12_000;
const MAX_DIFF_CHARS = 6_000;
const GIT_TIMEOUT_MS = 10_000;
const GIT_MAX_BUFFER = 512 * 1024;

export function isSensitiveRepoPath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.toLowerCase().split('/');
  if (segments.includes('.git')) return true;
  const fileName = segments.at(-1) ?? '';
  if (fileName === '.env' || (fileName.startsWith('.env.') && !fileName.endsWith('.example'))) return true;
  if (/\.(pem|key|p12|pfx|jks|keystore)$/i.test(fileName)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)/i.test(fileName)) return true;
  if (fileName.includes('vault') && /\.(yml|yaml|txt|pass)$/i.test(fileName)) return true;
  if (fileName.includes('credentials') || fileName.includes('secret')) {
    if (!fileName.endsWith('.example') && !fileName.endsWith('.md')) return true;
  }
  return false;
}

export interface GitRepoSummary {
  name: string;
  branch: string;
  dirtyCount: number;
}

export interface GitCommitInfo {
  hash: string;
  date: string;
  author: string;
  subject: string;
}

/**
 * Strictly read-only local Git repository reader (Stage 2).
 * - Uses execFile('git', [...], { shell: false }) with fixed read-only subcommands.
 * - Validates repo names and realpath containment against path traversal.
 * - Blocks reading secret/credential files (.env, keys, vault files, .git internals).
 */
@Injectable()
export class GitReposClient {
  constructor(private readonly config: AppConfigService) {}

  get configured(): boolean {
    return this.config.gitReposRoot !== null;
  }

  private async getRoot(): Promise<string> {
    const root = this.config.gitReposRoot;
    if (!root) {
      throw new ToolError('execution_failed', 'Asistencia Git local (GIT_REPOS_ROOT) no está configurada.');
    }
    try {
      return await realpath(root);
    } catch {
      throw new ToolError('execution_failed', 'El directorio configurado en GIT_REPOS_ROOT no existe o no es legible.');
    }
  }

  private async resolveRepoDir(repo: string): Promise<string> {
    if (!REPO_NAME_REGEX.test(repo) || repo === '.' || repo === '..') {
      throw new ToolError('invalid_arguments', 'Nombre de repositorio inválido.');
    }
    const root = await this.getRoot();
    const candidate = resolve(root, repo);
    let resolvedRepo: string;
    try {
      resolvedRepo = await realpath(candidate);
    } catch {
      throw new ToolError('execution_failed', `No se encontró el repositorio "${repo}".`);
    }
    if (resolvedRepo !== root && !resolvedRepo.startsWith(`${root}${sep}`)) {
      throw new ToolError('forbidden', 'Ruta de repositorio fuera de GIT_REPOS_ROOT.');
    }
    try {
      await stat(join(resolvedRepo, '.git'));
    } catch {
      throw new ToolError('execution_failed', `"${repo}" no es un repositorio Git.`);
    }
    return resolvedRepo;
  }

  private async runGit(repoDir: string, args: readonly string[]): Promise<string> {
    try {
      const { stdout } = await runFile('git', [...args], {
        cwd: repoDir,
        shell: false,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
        encoding: 'utf8',
      });
      return stdout;
    } catch {
      throw new ToolError('execution_failed', 'No se pudo ejecutar la consulta Git de solo lectura.');
    }
  }

  async listRepos(): Promise<GitRepoSummary[]> {
    const root = await this.getRoot();
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch {
      throw new ToolError('execution_failed', 'No se pudo listar GIT_REPOS_ROOT.');
    }
    const repos: GitRepoSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !REPO_NAME_REGEX.test(entry.name)) continue;
      if (repos.length >= MAX_REPOS) break;
      const repoDir = join(root, entry.name);
      try {
        await stat(join(repoDir, '.git'));
      } catch {
        continue;
      }
      const [branchOut, statusOut] = await Promise.all([
        this.runGit(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'unknown'),
        this.runGit(repoDir, ['status', '--porcelain']).catch(() => ''),
      ]);
      const dirtyCount = statusOut.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
      repos.push({ name: entry.name, branch: branchOut.trim() || 'HEAD', dirtyCount });
    }
    return repos.sort((a, b) => a.name.localeCompare(b.name));
  }

  async repoOverview(repo: string) {
    const repoDir = await this.resolveRepoDir(repo);
    const [entries, branchOut, statusOut, commits] = await Promise.all([
      readdir(repoDir, { withFileTypes: true }),
      this.runGit(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'unknown'),
      this.runGit(repoDir, ['status', '--porcelain']).catch(() => ''),
      this.recentCommits(repo, 5).catch(() => [] as GitCommitInfo[]),
    ]);
    const topLevel = entries
      .filter((e) => !IGNORED_TOP_ENTRIES.has(e.name))
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .sort();
    const detectedStack = STACK_MARKERS.filter((marker) => entries.some((e) => e.name === marker));
    const dirtyCount = statusOut.split(/\r?\n/).filter((l) => l.trim().length > 0).length;

    return {
      repo,
      branch: branchOut.trim() || 'HEAD',
      dirtyCount,
      detectedStack,
      topLevel,
      recentCommits: commits,
    };
  }

  async readFile(repo: string, relativePath: string, startLine = 1, endLine?: number) {
    const normalizedInput = relativePath.replace(/\\/g, '/').trim();
    if (!normalizedInput || normalizedInput.startsWith('/') || normalizedInput.includes('\0')) {
      throw new ToolError('invalid_arguments', 'Ruta de archivo inválida.');
    }
    if (isSensitiveRepoPath(normalizedInput)) {
      throw new ToolError('forbidden', 'Por seguridad, no se permite leer archivos de secretos o credenciales.');
    }
    const repoDir = await this.resolveRepoDir(repo);
    const candidate = resolve(repoDir, normalizedInput);
    let realTarget: string;
    try {
      realTarget = await realpath(candidate);
    } catch {
      throw new ToolError('execution_failed', `No se encontró el archivo "${normalizedInput}".`);
    }
    if (!realTarget.startsWith(`${repoDir}${sep}`)) {
      throw new ToolError('forbidden', 'Ruta fuera del repositorio.');
    }
    const relAfterRealpath = relative(repoDir, realTarget).replace(/\\/g, '/');
    if (isSensitiveRepoPath(relAfterRealpath)) {
      throw new ToolError('forbidden', 'Por seguridad, no se permite leer archivos de secretos o credenciales.');
    }
    const info = await stat(realTarget);
    if (!info.isFile()) {
      throw new ToolError('invalid_arguments', 'La ruta indicada no es un archivo regular.');
    }
    if (info.size > 512 * 1024) {
      throw new ToolError('execution_failed', 'El archivo supera el tamaño máximo legible (512 KB).');
    }

    const raw = await readFile(realTarget);
    if (raw.includes(0)) {
      throw new ToolError('execution_failed', 'El archivo parece ser binario y no puede leerse como texto.');
    }
    const lines = raw.toString('utf8').split(/\r?\n/);
    const safeStart = Math.max(1, Math.min(startLine, Math.max(1, lines.length)));
    const requestedEnd = endLine !== undefined ? Math.max(safeStart, endLine) : safeStart + MAX_FILE_LINES - 1;
    const cappedEnd = Math.min(lines.length, requestedEnd, safeStart + MAX_FILE_LINES - 1);
    let content = lines.slice(safeStart - 1, cappedEnd).join('\n');
    let truncated = cappedEnd < lines.length;
    if (content.length > MAX_FILE_CHARS) {
      content = `${content.slice(0, MAX_FILE_CHARS)}…[truncado]`;
      truncated = true;
    }

    return {
      repo,
      path: relAfterRealpath,
      startLine: safeStart,
      endLine: cappedEnd,
      totalLines: lines.length,
      truncated,
      content,
    };
  }

  async recentCommits(repo: string, limit = 10): Promise<GitCommitInfo[]> {
    const repoDir = await this.resolveRepoDir(repo);
    const take = Math.min(Math.max(Math.trunc(limit), 1), 30);
    const out = await this.runGit(repoDir, [
      'log',
      `-n`,
      String(take),
      '--pretty=format:%h\t%cI\t%an\t%s',
    ]);
    return out
      .split(/\r?\n/)
      .filter((line) => line.length > 0)
      .map((line) => {
        const [hash = '', date = '', author = '', ...subjectParts] = line.split('\t');
        return { hash, date, author, subject: subjectParts.join('\t').slice(0, 200) };
      });
  }

  async diffSummary(repo: string, staged = false) {
    const repoDir = await this.resolveRepoDir(repo);
    const statusOut = await this.runGit(repoDir, ['status', '--short']);
    const statusLines = statusOut.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const safePaths = statusLines
      .map((l) => l.slice(3).trim().split(' -> ').at(-1) ?? '')
      .filter((p) => p.length > 0 && !isSensitiveRepoPath(p));

    const diffArgs = staged ? ['diff', '--staged'] : ['diff'];
    const statOut = await this.runGit(repoDir, [...diffArgs, '--stat']);
    const rawDiff =
      safePaths.length > 0
        ? await this.runGit(repoDir, [...diffArgs, '--', ...safePaths.slice(0, 30)])
        : '';
    const truncated = rawDiff.length > MAX_DIFF_CHARS;

    return {
      repo,
      staged,
      changedFiles: statusLines.length,
      excludedSensitiveFiles: statusLines
        .map((l) => l.slice(3).trim().split(' -> ').at(-1) ?? '')
        .filter((p) => p.length > 0 && isSensitiveRepoPath(p))
        .map((p) => basename(p)),
      stat: statOut.trim().slice(0, 2_000),
      diff: truncated ? `${rawDiff.slice(0, MAX_DIFF_CHARS)}…[truncado]` : rawDiff,
      truncated,
    };
  }
}
