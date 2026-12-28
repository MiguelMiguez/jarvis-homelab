import { vi } from 'vitest';
import { GithubClient, resolveRepoSlug } from './github.client.js';

const SECRET = 'ghp_super_secret_token_do_not_leak';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('GithubClient', () => {
  const configured = { github: { token: SECRET, defaultOwner: 'MiguelMiguez' } };
  const unconfigured = { github: null };

  it('fails clearly when GitHub is not configured', async () => {
    const client = new GithubClient(unconfigured as never);
    await expect(client.listRepos({}, new AbortController().signal)).rejects.toThrow(/GITHUB_TOKEN/);
  });

  it('resolves owner/repo slugs safely and rejects traversal', () => {
    expect(resolveRepoSlug(undefined, 'jarvis-homelab', 'MiguelMiguez')).toEqual({
      owner: 'MiguelMiguez',
      repo: 'jarvis-homelab',
    });
    expect(resolveRepoSlug(undefined, 'octocat/hello-world', 'MiguelMiguez')).toEqual({
      owner: 'octocat',
      repo: 'hello-world',
    });
    expect(() => resolveRepoSlug('../evil', 'repo', null)).toThrow(/owner/);
    expect(() => resolveRepoSlug('owner', '..', null)).toThrow(/inválido/);
    expect(() => resolveRepoSlug(undefined, 'a/b/c', null)).toThrow(/Formato/);
  });

  it('lists and filters repositories with redirect:error and API headers', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse([
        {
          full_name: 'MiguelMiguez/jarvis-homelab',
          private: true,
          description: 'Homelab assistant',
          default_branch: 'main',
          open_issues_count: 2,
          language: 'TypeScript',
          pushed_at: '2026-12-27T00:00:00Z',
          html_url: 'https://github.com/MiguelMiguez/jarvis-homelab',
        },
        {
          full_name: 'MiguelMiguez/other',
          private: false,
          description: 'Other',
        },
      ]),
    );
    const client = new GithubClient(configured as never, fetchMock as never);

    const repos = await client.listRepos({ query: 'jarvis' }, new AbortController().signal);
    expect(repos).toHaveLength(1);
    expect(repos[0]!.fullName).toBe('MiguelMiguez/jarvis-homelab');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('https://api.github.com/user/repos'),
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({
          Authorization: `Bearer ${SECRET}`,
          'X-GitHub-Api-Version': '2022-11-28',
        }),
      }),
    );
  });

  it('supports issues, pull request detail, workflow runs, comments and merge', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/issues?state=')) {
        return jsonResponse([{ number: 7, title: 'Bug', state: 'open', labels: [{ name: 'bug' }], user: { login: 'miguel' } }]);
      }
      if (url.endsWith('/pulls/12/files?per_page=30')) {
        return jsonResponse([{ filename: 'src/a.ts', status: 'modified', additions: 4, deletions: 1 }]);
      }
      if (url.endsWith('/pulls/12')) {
        return jsonResponse({ number: 12, title: 'Feat', state: 'open', merged: false, head: { ref: 'feat' }, base: { ref: 'main' } });
      }
      if (url.includes('/actions/runs')) {
        return jsonResponse({ workflow_runs: [{ id: 99, name: 'CI', status: 'completed', conclusion: 'success', head_branch: 'main' }] });
      }
      if (init?.method === 'POST' && url.endsWith('/issues')) {
        return jsonResponse({ number: 13, title: 'New issue', html_url: 'https://github.com/i/13' }, 201);
      }
      if (init?.method === 'PATCH' && url.endsWith('/issues/13')) {
        return jsonResponse({
          number: 13,
          title: 'Closed issue',
          state: 'closed',
          labels: [{ name: 'done' }],
          html_url: 'https://github.com/i/13',
        });
      }
      if (init?.method === 'POST' && url.endsWith('/issues/13/comments')) {
        return jsonResponse({ id: 500, html_url: 'https://github.com/i/13#c' }, 201);
      }
      if (init?.method === 'PUT' && url.endsWith('/pulls/12/merge')) {
        return jsonResponse({ merged: true, sha: 'abc123', message: 'Pull Request successfully merged' });
      }
      return jsonResponse({});
    });
    const client = new GithubClient(configured as never, fetchMock as never);
    const signal = new AbortController().signal;

    const issues = await client.listIssues(undefined, 'jarvis-homelab', { state: 'open' }, signal);
    expect(issues[0]).toMatchObject({ number: 7, labels: ['bug'] });

    const pr = await client.getPullRequest(undefined, 'jarvis-homelab', 12, signal);
    expect(pr.files).toEqual([{ filename: 'src/a.ts', status: 'modified', additions: 4, deletions: 1 }]);

    const runs = await client.listWorkflowRuns(undefined, 'jarvis-homelab', 5, signal);
    expect(runs[0]).toMatchObject({ id: 99, conclusion: 'success' });

    await expect(client.createIssue(undefined, 'jarvis-homelab', { title: 'New issue' }, signal)).resolves.toMatchObject({ number: 13 });
    await expect(
      client.updateIssue(undefined, 'jarvis-homelab', 13, { title: 'Closed issue', state: 'closed', labels: ['done'] }, signal),
    ).resolves.toMatchObject({ number: 13, state: 'closed', labels: ['done'] });
    await expect(client.commentIssue(undefined, 'jarvis-homelab', 13, 'Listo', signal)).resolves.toMatchObject({ id: 500 });
    await expect(client.mergePullRequest(undefined, 'jarvis-homelab', 12, { mergeMethod: 'squash' }, signal)).resolves.toMatchObject({
      merged: true,
      sha: 'abc123',
    });
  });

  it('never leaks token on 401/409 errors', async () => {
    const authFail = vi.fn(async () => new Response(`bad ${SECRET}`, { status: 401 }));
    const err401 = await new GithubClient(configured as never, authFail as never)
      .listRepos({}, new AbortController().signal)
      .catch((e: unknown) => e);
    expect((err401 as Error).message).not.toContain(SECRET);
    expect((err401 as Error).message).toMatch(/inválido/);

    const conflictFail = vi.fn(async () => new Response('conflict', { status: 409 }));
    const err409 = await new GithubClient(configured as never, conflictFail as never)
      .mergePullRequest(undefined, 'jarvis-homelab', 1, {}, new AbortController().signal)
      .catch((e: unknown) => e);
    expect((err409 as Error).message).toMatch(/409/);
  });

  it('normalizes spaces/hyphens when searching repos and lists pinned repos via GraphQL', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/user/repos')) {
        expect(url).toContain('per_page=100');
        return jsonResponse([
          {
            full_name: 'MiguelMiguez/jarvis-homelab',
            private: true,
            description: 'Homelab',
            stargazers_count: 14,
            forks_count: 2,
          },
        ]);
      }
      if (url.endsWith('/graphql')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query: string; variables: Record<string, string> };
        expect(body.variables).toEqual({ login: 'MiguelMiguez' });
        return jsonResponse({
          data: {
            user: {
              pinnedItems: {
                nodes: [
                  {
                    nameWithOwner: 'MiguelMiguez/jarvis-homelab',
                    isPrivate: false,
                    description: 'Self-hosted assistant',
                    defaultBranchRef: { name: 'main' },
                    openIssues: { totalCount: 1 },
                    stargazerCount: 14,
                    forkCount: 2,
                    primaryLanguage: { name: 'TypeScript' },
                    pushedAt: '2026-12-27T00:00:00Z',
                    url: 'https://github.com/MiguelMiguez/jarvis-homelab',
                  },
                ],
              },
            },
          },
        });
      }
      return jsonResponse({});
    });
    const client = new GithubClient(configured as never, fetchMock as never);
    const signal = new AbortController().signal;

    const searched = await client.listRepos({ query: 'Jarvis Homelab' }, signal);
    expect(searched).toHaveLength(1);
    expect(searched[0]!.stargazersCount).toBe(14);
    expect(searched[0]!.forksCount).toBe(2);

    const pinned = await client.listPinnedRepos('MiguelMiguez', signal);
    expect(pinned).toHaveLength(1);
    expect(pinned[0]).toMatchObject({ fullName: 'MiguelMiguez/jarvis-homelab', stargazersCount: 14, language: 'TypeScript' });
  });
});
