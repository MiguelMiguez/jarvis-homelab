import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  GithubCommentIssueTool,
  GithubCreateIssueTool,
  GithubGetPullRequestTool,
  GithubListIssuesTool,
  GithubListReposTool,
  GithubListWorkflowRunsTool,
  GithubMergePullRequestTool,
  GithubPinnedReposTool,
  GithubUpdateIssueTool,
} from './github-tools.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('GitHub tools', () => {
  const client = {
    isConfigured: true,
    listRepos: vi.fn(async () => [{ fullName: 'MiguelMiguez/jarvis-homelab' }]),
    listPinnedRepos: vi.fn(async () => [{ fullName: 'MiguelMiguez/jarvis-homelab', stargazersCount: 10 }]),
    listIssues: vi.fn(async () => [{ number: 1, title: 'Issue' }]),
    getPullRequest: vi.fn(async () => ({ number: 2, title: 'PR', files: [] })),
    listWorkflowRuns: vi.fn(async () => [{ id: 10, name: 'CI' }]),
    createIssue: vi.fn(async () => ({ number: 3, title: 'New', url: '' })),
    updateIssue: vi.fn(async () => ({ number: 3, title: 'Updated', state: 'closed', labels: ['done'], url: '' })),
    commentIssue: vi.fn(async () => ({ id: 4, url: '' })),
    mergePullRequest: vi.fn(async () => ({ merged: true, sha: 'abc', message: 'ok' })),
  };

  it('all GitHub tools satisfy assertValidTool invariants and risk levels', () => {
    const tools = [
      new GithubListReposTool(client as never),
      new GithubPinnedReposTool(client as never),
      new GithubListIssuesTool(client as never),
      new GithubGetPullRequestTool(client as never),
      new GithubListWorkflowRunsTool(client as never),
      new GithubCreateIssueTool(client as never),
      new GithubUpdateIssueTool(client as never),
      new GithubCommentIssueTool(client as never),
      new GithubMergePullRequestTool(client as never),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.personal).toBe(true);
      expect(tool.requiredRoles).toEqual(['admin']);
    }

    expect(tools.slice(0, 5).map((t) => t.riskLevel)).toEqual(['L0', 'L0', 'L0', 'L0', 'L0']);
    expect(tools.slice(5, 8).map((t) => t.riskLevel)).toEqual(['L1', 'L1', 'L1']);
    expect(tools[8]!.riskLevel).toBe('L2');
  });

  it('delegates execution and marks read outputs as untrusted data', async () => {
    const ctx = { user: USER, invocationId: 'inv-gh', signal: new AbortController().signal };

    await expect(new GithubListReposTool(client as never).execute({}, ctx)).resolves.toMatchObject({
      count: 1,
      note: expect.stringMatching(/no confiable/),
    });
    await expect(new GithubPinnedReposTool(client as never).execute({}, ctx)).resolves.toMatchObject({
      count: 1,
      note: expect.stringMatching(/no confiable/),
    });
    await expect(new GithubListIssuesTool(client as never).execute({ repo: 'jarvis-homelab' }, ctx)).resolves.toMatchObject({
      count: 1,
      note: expect.stringMatching(/no confiable/),
    });
    await expect(
      new GithubGetPullRequestTool(client as never).execute({ repo: 'jarvis-homelab', pullNumber: 2 }, ctx),
    ).resolves.toMatchObject({ number: 2, note: expect.stringMatching(/no confiable/) });
    await expect(
      new GithubListWorkflowRunsTool(client as never).execute({ repo: 'jarvis-homelab' }, ctx),
    ).resolves.toMatchObject({ count: 1, note: expect.stringMatching(/no confiable/) });

    await expect(
      new GithubCreateIssueTool(client as never).execute({ repo: 'jarvis-homelab', title: 'New' }, ctx),
    ).resolves.toMatchObject({ number: 3 });
    await expect(
      new GithubUpdateIssueTool(client as never).execute(
        { repo: 'jarvis-homelab', issueNumber: 3, title: 'Updated', state: 'closed', labels: ['done'] },
        ctx,
      ),
    ).resolves.toMatchObject({ number: 3, state: 'closed' });
    await expect(
      new GithubCommentIssueTool(client as never).execute({ repo: 'jarvis-homelab', issueNumber: 3, body: 'Hi' }, ctx),
    ).resolves.toMatchObject({ id: 4 });
    await expect(
      new GithubMergePullRequestTool(client as never).execute({ repo: 'jarvis-homelab', pullNumber: 2 }, ctx),
    ).resolves.toMatchObject({ merged: true });
  });
});
