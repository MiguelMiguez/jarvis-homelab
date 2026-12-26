import { vi } from 'vitest';
import { assertValidTool } from '../tool-registry.js';
import {
  GitDiffSummaryTool,
  GitListReposTool,
  GitReadFileTool,
  GitRecentCommitsTool,
  GitRepoOverviewTool,
} from './git-tools.js';

describe('Git read-only tools', () => {
  const gitMock = {
    listRepos: vi.fn(async () => [{ name: 'jarvis-homelab', branch: 'main', dirtyCount: 0 }]),
    repoOverview: vi.fn(async (repo: string) => ({ repo })),
    readFile: vi.fn(async (repo: string, path: string) => ({ repo, path, content: 'ok' })),
    recentCommits: vi.fn(async () => [{ hash: 'abc', date: '2026-12-26', author: 'a', subject: 's' }]),
    diffSummary: vi.fn(async (repo: string) => ({ repo, diff: '' })),
  };

  const tools = [
    new GitListReposTool(gitMock as never),
    new GitRepoOverviewTool(gitMock as never),
    new GitReadFileTool(gitMock as never),
    new GitRecentCommitsTool(gitMock as never),
    new GitDiffSummaryTool(gitMock as never),
  ];

  it('every git tool passes assertValidTool, is L0 read-only and personal (local-only)', () => {
    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.category).toBe('read');
      expect(tool.riskLevel).toBe('L0');
      expect(tool.personal).toBe(true);
    }
  });
});
