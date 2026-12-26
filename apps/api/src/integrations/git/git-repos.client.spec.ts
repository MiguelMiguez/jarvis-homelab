import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { GitReposClient, isSensitiveRepoPath } from './git-repos.client.js';

const run = promisify(execFile);

describe('isSensitiveRepoPath', () => {
  it('blocks secret files while allowing .env.example and docs', () => {
    for (const p of ['.env', 'apps/api/.env.local', 'id_rsa', 'server.key', 'cert.pem', 'vault.yml', '.git/config', 'credentials.json']) {
      expect(isSensitiveRepoPath(p)).toBe(true);
    }
    expect(isSensitiveRepoPath('.env.example')).toBe(false);
    expect(isSensitiveRepoPath('apps/api/src/main.ts')).toBe(false);
    expect(isSensitiveRepoPath('docs/secrets-guide.md')).toBe(false);
  });
});

describe('GitReposClient', () => {
  let root: string;
  let repoDir: string;
  let client: GitReposClient;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'jarvis-git-test-'));
    repoDir = join(root, 'demo-repo');
    await mkdir(repoDir, { recursive: true });
    await writeFile(join(repoDir, 'README.md'), '# Demo\nline2\nline3\n');
    await writeFile(join(repoDir, 'package.json'), '{"name":"demo"}');
    await writeFile(join(repoDir, '.env'), 'SECRET=topsecret\n');
    await writeFile(join(repoDir, '.env.example'), 'SECRET=\n');

    await run('git', ['init', '-b', 'main'], { cwd: repoDir });
    await run('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
    await run('git', ['config', 'user.name', 'Test User'], { cwd: repoDir });
    await run('git', ['add', 'README.md', 'package.json', '.env.example'], { cwd: repoDir });
    await run('git', ['commit', '-m', 'feat: initial commit'], { cwd: repoDir });

    await writeFile(join(repoDir, 'README.md'), '# Demo\nline2\nline3\nchanged\n');

    client = new GitReposClient({ gitReposRoot: root } as never);
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('lists repos, returns overview and recent commits', async () => {
    const repos = await client.listRepos();
    expect(repos).toEqual([expect.objectContaining({ name: 'demo-repo', branch: 'main', dirtyCount: 2 })]);

    const overview = await client.repoOverview('demo-repo');
    expect(overview.detectedStack).toEqual(expect.arrayContaining(['package.json', 'README.md']));
    expect(overview.recentCommits[0]?.subject).toBe('feat: initial commit');

    const commits = await client.recentCommits('demo-repo', 5);
    expect(commits).toHaveLength(1);
  });

  it('reads allowed files with line bounds and blocks secrets or traversal', async () => {
    const file = await client.readFile('demo-repo', 'README.md', 1, 2);
    expect(file.content).toBe('# Demo\nline2');
    expect(file.truncated).toBe(true);

    await expect(client.readFile('demo-repo', '.env')).rejects.toThrow(/secretos/);
    await expect(client.readFile('demo-repo', '../outside.txt')).rejects.toThrow(/fuera|encontró/);
    await expect(client.readFile('../evil', 'README.md')).rejects.toThrow(/inválido/);
  });

  it('returns diff summary excluding sensitive files', async () => {
    const diff = await client.diffSummary('demo-repo');
    expect(diff.diff).toContain('+changed');
    expect(diff.diff).not.toContain('topsecret');
    expect(diff.excludedSensitiveFiles).toContain('.env');
  });
});
