import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const GITHUB_MAX_RESPONSE_BYTES = 1 * 1024 * 1024;
const GITHUB_BODY_MAX_CHARS = 2_000;
const OWNER_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/;
const REPO_RE = /^[a-zA-Z0-9._-]{1,100}$/;

// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function sanitize(value: string | null | undefined, maxLen = 500): string {
  return (value ?? '').replace(CONTROL_CHARS, ' ').slice(0, maxLen);
}

export interface GithubRepoSummary {
  fullName: string;
  private: boolean;
  description: string;
  defaultBranch: string;
  openIssuesCount: number;
  stargazersCount: number;
  forksCount: number;
  language: string | null;
  pushedAt: string | null;
  url: string;
}

export interface GithubIssueSummary {
  number: number;
  title: string;
  state: string;
  isPullRequest: boolean;
  author: string | null;
  labels: string[];
  updatedAt: string | null;
  url: string;
}

export interface GithubPullRequestDetail {
  number: number;
  title: string;
  state: string;
  merged: boolean;
  mergeable: boolean | null;
  headRef: string;
  baseRef: string;
  author: string | null;
  body: string;
  additions: number;
  deletions: number;
  changedFilesCount: number;
  files: { filename: string; status: string; additions: number; deletions: number }[];
  url: string;
}

export interface GithubWorkflowRunSummary {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  headBranch: string;
  event: string;
  createdAt: string | null;
  url: string;
}

interface RawGithubRepo {
  full_name: string;
  private?: boolean;
  description?: string | null;
  default_branch?: string;
  open_issues_count?: number;
  stargazers_count?: number;
  forks_count?: number;
  language?: string | null;
  pushed_at?: string | null;
  html_url?: string;
}

interface RawGithubIssue {
  number: number;
  title?: string;
  state?: string;
  pull_request?: unknown;
  user?: { login?: string } | null;
  labels?: { name?: string }[];
  updated_at?: string | null;
  html_url?: string;
}

interface RawGithubPr {
  number: number;
  title?: string;
  state?: string;
  merged?: boolean;
  mergeable?: boolean | null;
  head?: { ref?: string };
  base?: { ref?: string };
  user?: { login?: string } | null;
  body?: string | null;
  additions?: number;
  deletions?: number;
  changed_files?: number;
  html_url?: string;
}

interface RawGithubPrFile {
  filename?: string;
  status?: string;
  additions?: number;
  deletions?: number;
}

interface RawPinnedNode {
  nameWithOwner?: string;
  isPrivate?: boolean;
  description?: string | null;
  defaultBranchRef?: { name?: string } | null;
  openIssues?: { totalCount?: number } | null;
  stargazerCount?: number;
  forkCount?: number;
  primaryLanguage?: { name?: string } | null;
  pushedAt?: string | null;
  url?: string;
}

interface RawGithubRun {
  id: number;
  name?: string;
  status?: string;
  conclusion?: string | null;
  head_branch?: string;
  event?: string;
  created_at?: string | null;
  html_url?: string;
}

export function resolveRepoSlug(
  owner: string | undefined,
  repo: string,
  defaultOwner: string | null,
): { owner: string; repo: string } {
  const rawRepo = repo.trim();
  let resolvedOwner = owner?.trim();
  let resolvedRepo = rawRepo;

  if (!resolvedOwner && rawRepo.includes('/')) {
    const parts = rawRepo.split('/');
    if (parts.length !== 2) {
      throw new ToolError('invalid_arguments', 'Formato de repositorio inválido (usá "owner/repo").');
    }
    resolvedOwner = parts[0]!.trim();
    resolvedRepo = parts[1]!.trim();
  }

  if (!resolvedOwner) {
    resolvedOwner = defaultOwner?.trim() || undefined;
  }

  if (!resolvedOwner || !OWNER_RE.test(resolvedOwner)) {
    throw new ToolError(
      'invalid_arguments',
      'Indicá owner válido (o configurá GITHUB_DEFAULT_OWNER / pasá "owner/repo").',
    );
  }
  if (!REPO_RE.test(resolvedRepo) || resolvedRepo === '.' || resolvedRepo === '..') {
    throw new ToolError('invalid_arguments', 'Nombre de repositorio GitHub inválido.');
  }

  return { owner: resolvedOwner, repo: resolvedRepo };
}

async function readJsonCapped<T>(res: Response): Promise<T> {
  const tooLarge = () => new ToolError('execution_failed', 'Respuesta demasiado grande de GitHub.');
  const declared = Number(res.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > GITHUB_MAX_RESPONSE_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!res.body) return {} as T;

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > GITHUB_MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return (text.trim() ? JSON.parse(text) : {}) as T;
}

/**
 * On-demand HTTP client for the GitHub REST API (ADR-0029).
 * Personal access tokens are sent strictly via Authorization header and never logged or leaked.
 */
@Injectable()
export class GithubClient {
  constructor(
    private readonly config: AppConfigService,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get isConfigured(): boolean {
    return this.config.github !== null;
  }

  async listRepos(
    options: { query?: string; limit?: number },
    signal: AbortSignal,
  ): Promise<GithubRepoSummary[]> {
    const limit = Math.max(1, Math.min(30, options.limit ?? 15));
    const perPage = options.query?.trim() ? 100 : limit;
    const raw = await this.request<RawGithubRepo[]>(
      `/user/repos?sort=pushed&direction=desc&per_page=${perPage}&affiliation=owner,collaborator,organization_member`,
      { method: 'GET' },
      signal,
    );

    const normalize = (s: string) => s.toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();
    const needle = normalize(options.query ?? '');
    return raw
      .filter(
        (r) =>
          !needle ||
          normalize(r.full_name).includes(needle) ||
          normalize(r.description ?? '').includes(needle),
      )
      .slice(0, limit)
      .map((r) => ({
        fullName: r.full_name,
        private: Boolean(r.private),
        description: sanitize(r.description, 220),
        defaultBranch: r.default_branch ?? 'main',
        openIssuesCount: r.open_issues_count ?? 0,
        stargazersCount: r.stargazers_count ?? 0,
        forksCount: r.forks_count ?? 0,
        language: r.language ?? null,
        pushedAt: r.pushed_at ?? null,
        url: r.html_url ?? '',
      }));
  }

  async listPinnedRepos(owner: string | undefined, signal: AbortSignal): Promise<GithubRepoSummary[]> {
    const trimmedOwner = owner?.trim();
    let query: string;
    let variables: Record<string, string> = {};
    if (trimmedOwner) {
      if (!OWNER_RE.test(trimmedOwner)) {
        throw new ToolError('invalid_arguments', 'Usuario u organización de GitHub inválido.');
      }
      query =
        'query($login: String!) { user(login: $login) { pinnedItems(first: 6, types: REPOSITORY) { nodes { ... on Repository { nameWithOwner isPrivate description defaultBranchRef { name } openIssues: issues(states: OPEN) { totalCount } stargazerCount forkCount primaryLanguage { name } pushedAt url } } } } }';
      variables = { login: trimmedOwner };
    } else {
      query =
        'query { viewer { pinnedItems(first: 6, types: REPOSITORY) { nodes { ... on Repository { nameWithOwner isPrivate description defaultBranchRef { name } openIssues: issues(states: OPEN) { totalCount } stargazerCount forkCount primaryLanguage { name } pushedAt url } } } } }';
    }

    const res = await this.request<{
      data?: {
        viewer?: { pinnedItems?: { nodes?: RawPinnedNode[] } };
        user?: { pinnedItems?: { nodes?: RawPinnedNode[] } };
      };
      errors?: { message?: string }[];
    }>('/graphql', { method: 'POST', body: JSON.stringify({ query, variables }) }, signal);

    if (res.errors && res.errors.length > 0 && !res.data?.viewer && !res.data?.user) {
      throw new ToolError('execution_failed', 'No se pudieron consultar los repositorios fijados en GitHub.');
    }
    const nodes = (trimmedOwner ? res.data?.user?.pinnedItems?.nodes : res.data?.viewer?.pinnedItems?.nodes) ?? [];
    return nodes
      .filter((n): n is RawPinnedNode & { nameWithOwner: string } => Boolean(n?.nameWithOwner))
      .map((n) => ({
        fullName: n.nameWithOwner,
        private: Boolean(n.isPrivate),
        description: sanitize(n.description, 220),
        defaultBranch: n.defaultBranchRef?.name ?? 'main',
        openIssuesCount: n.openIssues?.totalCount ?? 0,
        stargazersCount: n.stargazerCount ?? 0,
        forksCount: n.forkCount ?? 0,
        language: n.primaryLanguage?.name ?? null,
        pushedAt: n.pushedAt ?? null,
        url: n.url ?? '',
      }));
  }

  async listIssues(
    owner: string | undefined,
    repo: string,
    options: { state?: 'open' | 'closed' | 'all'; limit?: number },
    signal: AbortSignal,
  ): Promise<GithubIssueSummary[]> {
    const cfg = this.requireConfig();
    const slug = resolveRepoSlug(owner, repo, cfg.defaultOwner);
    const state = options.state ?? 'open';
    const limit = Math.max(1, Math.min(30, options.limit ?? 15));
    const raw = await this.request<RawGithubIssue[]>(
      `/repos/${slug.owner}/${slug.repo}/issues?state=${state}&per_page=${limit}&sort=updated`,
      { method: 'GET' },
      signal,
    );
    return raw.map((item) => ({
      number: item.number,
      title: sanitize(item.title, 200),
      state: item.state ?? 'unknown',
      isPullRequest: Boolean(item.pull_request),
      author: item.user?.login ?? null,
      labels: (item.labels ?? []).map((l) => sanitize(l.name, 50)).filter(Boolean),
      updatedAt: item.updated_at ?? null,
      url: item.html_url ?? '',
    }));
  }

  async getPullRequest(
    owner: string | undefined,
    repo: string,
    pullNumber: number,
    signal: AbortSignal,
  ): Promise<GithubPullRequestDetail> {
    if (!Number.isInteger(pullNumber) || pullNumber <= 0) {
      throw new ToolError('invalid_arguments', 'pullNumber debe ser un entero positivo.');
    }
    const cfg = this.requireConfig();
    const slug = resolveRepoSlug(owner, repo, cfg.defaultOwner);
    const [pr, files] = await Promise.all([
      this.request<RawGithubPr>(`/repos/${slug.owner}/${slug.repo}/pulls/${pullNumber}`, { method: 'GET' }, signal),
      this.request<RawGithubPrFile[]>(
        `/repos/${slug.owner}/${slug.repo}/pulls/${pullNumber}/files?per_page=30`,
        { method: 'GET' },
        signal,
      ),
    ]);
    return {
      number: pr.number,
      title: sanitize(pr.title, 200),
      state: pr.state ?? 'unknown',
      merged: Boolean(pr.merged),
      mergeable: pr.mergeable ?? null,
      headRef: pr.head?.ref ?? '',
      baseRef: pr.base?.ref ?? '',
      author: pr.user?.login ?? null,
      body: sanitize(pr.body, GITHUB_BODY_MAX_CHARS),
      additions: pr.additions ?? 0,
      deletions: pr.deletions ?? 0,
      changedFilesCount: pr.changed_files ?? files.length,
      files: files.slice(0, 30).map((f) => ({
        filename: sanitize(f.filename, 200),
        status: f.status ?? 'modified',
        additions: f.additions ?? 0,
        deletions: f.deletions ?? 0,
      })),
      url: pr.html_url ?? '',
    };
  }

  async listWorkflowRuns(
    owner: string | undefined,
    repo: string,
    limit: number,
    signal: AbortSignal,
  ): Promise<GithubWorkflowRunSummary[]> {
    const cfg = this.requireConfig();
    const slug = resolveRepoSlug(owner, repo, cfg.defaultOwner);
    const perPage = Math.max(1, Math.min(20, limit));
    const raw = await this.request<{ workflow_runs?: RawGithubRun[] }>(
      `/repos/${slug.owner}/${slug.repo}/actions/runs?per_page=${perPage}`,
      { method: 'GET' },
      signal,
    );
    return (raw.workflow_runs ?? []).map((run) => ({
      id: run.id,
      name: sanitize(run.name, 120),
      status: run.status ?? 'unknown',
      conclusion: run.conclusion ?? null,
      headBranch: run.head_branch ?? '',
      event: run.event ?? '',
      createdAt: run.created_at ?? null,
      url: run.html_url ?? '',
    }));
  }

  async createIssue(
    owner: string | undefined,
    repo: string,
    input: { title: string; body?: string; labels?: string[] },
    signal: AbortSignal,
  ): Promise<{ number: number; title: string; url: string }> {
    const cfg = this.requireConfig();
    const slug = resolveRepoSlug(owner, repo, cfg.defaultOwner);
    const payload: Record<string, unknown> = { title: input.title.trim() };
    if (input.body?.trim()) payload.body = input.body;
    if (input.labels && input.labels.length > 0) payload.labels = input.labels;
    const created = await this.request<RawGithubIssue>(
      `/repos/${slug.owner}/${slug.repo}/issues`,
      { method: 'POST', body: JSON.stringify(payload) },
      signal,
    );
    return {
      number: created.number,
      title: sanitize(created.title ?? input.title, 200),
      url: created.html_url ?? '',
    };
  }

  async updateIssue(
    owner: string | undefined,
    repo: string,
    issueNumber: number,
    input: { title?: string; body?: string; state?: 'open' | 'closed'; labels?: string[] },
    signal: AbortSignal,
  ): Promise<{ number: number; title: string; state: string; labels: string[]; url: string }> {
    if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
      throw new ToolError('invalid_arguments', 'issueNumber debe ser un entero positivo.');
    }
    const payload: Record<string, unknown> = {};
    if (input.title !== undefined) {
      const trimmed = input.title.trim();
      if (!trimmed) throw new ToolError('invalid_arguments', 'El título del issue no puede estar vacío.');
      payload.title = trimmed;
    }
    if (input.body !== undefined) payload.body = input.body;
    if (input.state !== undefined) payload.state = input.state;
    if (input.labels !== undefined) payload.labels = input.labels;
    if (Object.keys(payload).length === 0) {
      throw new ToolError('invalid_arguments', 'Indicá al menos un campo a modificar (title, body, state o labels).');
    }
    const cfg = this.requireConfig();
    const slug = resolveRepoSlug(owner, repo, cfg.defaultOwner);
    const updated = await this.request<RawGithubIssue>(
      `/repos/${slug.owner}/${slug.repo}/issues/${issueNumber}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      signal,
    );
    return {
      number: updated.number ?? issueNumber,
      title: sanitize(updated.title ?? input.title, 200),
      state: updated.state ?? input.state ?? 'unknown',
      labels: (updated.labels ?? []).map((l) => sanitize(l.name, 50)).filter(Boolean),
      url: updated.html_url ?? '',
    };
  }

  async commentIssue(
    owner: string | undefined,
    repo: string,
    issueNumber: number,
    body: string,
    signal: AbortSignal,
  ): Promise<{ id: number; url: string }> {
    if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
      throw new ToolError('invalid_arguments', 'issueNumber debe ser un entero positivo.');
    }
    const cfg = this.requireConfig();
    const slug = resolveRepoSlug(owner, repo, cfg.defaultOwner);
    const created = await this.request<{ id?: number; html_url?: string }>(
      `/repos/${slug.owner}/${slug.repo}/issues/${issueNumber}/comments`,
      { method: 'POST', body: JSON.stringify({ body }) },
      signal,
    );
    return { id: created.id ?? 0, url: created.html_url ?? '' };
  }

  async mergePullRequest(
    owner: string | undefined,
    repo: string,
    pullNumber: number,
    options: { mergeMethod?: 'merge' | 'squash' | 'rebase'; commitTitle?: string },
    signal: AbortSignal,
  ): Promise<{ merged: boolean; sha: string | null; message: string }> {
    if (!Number.isInteger(pullNumber) || pullNumber <= 0) {
      throw new ToolError('invalid_arguments', 'pullNumber debe ser un entero positivo.');
    }
    const cfg = this.requireConfig();
    const slug = resolveRepoSlug(owner, repo, cfg.defaultOwner);
    const payload: Record<string, unknown> = { merge_method: options.mergeMethod ?? 'squash' };
    if (options.commitTitle?.trim()) payload.commit_title = options.commitTitle.trim();
    const res = await this.request<{ merged?: boolean; sha?: string; message?: string }>(
      `/repos/${slug.owner}/${slug.repo}/pulls/${pullNumber}/merge`,
      { method: 'PUT', body: JSON.stringify(payload) },
      signal,
    );
    return {
      merged: Boolean(res.merged),
      sha: res.sha ?? null,
      message: sanitize(res.message, 200),
    };
  }

  private requireConfig() {
    const cfg = this.config.github;
    if (!cfg) {
      throw new ToolError('execution_failed', 'GitHub no está configurado todavía (falta GITHUB_TOKEN).');
    }
    return cfg;
  }

  private async request<T>(path: string, init: RequestInit, signal: AbortSignal): Promise<T> {
    const cfg = this.requireConfig();
    let res: Response;
    try {
      res = await this.fetchFn(`${GITHUB_API_BASE}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': GITHUB_API_VERSION,
          'User-Agent': 'jarvis-homelab',
          'content-type': 'application/json',
        },
        redirect: 'error',
        signal,
      });
    } catch {
      throw new ToolError('execution_failed', 'No se pudo conectar con la API de GitHub.');
    }

    if (res.status === 401 || res.status === 403) {
      throw new ToolError('execution_failed', 'Token de GitHub inválido, expirado o sin permisos.');
    }
    if (res.status === 404) {
      throw new ToolError('execution_failed', 'Repositorio o recurso de GitHub no encontrado.');
    }
    if (res.status === 409) {
      throw new ToolError('execution_failed', 'GitHub rechazó la operación por conflicto (HTTP 409).');
    }
    if (!res.ok) {
      throw new ToolError('execution_failed', `GitHub respondió HTTP ${res.status}.`);
    }
    if (res.status === 204 || res.headers.get('content-length') === '0') {
      return {} as T;
    }
    return readJsonCapped<T>(res);
  }
}
