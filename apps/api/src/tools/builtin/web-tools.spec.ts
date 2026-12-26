import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { vi } from 'vitest';
import { assertValidTool } from '../tool-registry.js';
import { WebFetchPageArgs, WebFetchPageTool, WebSearchTool } from './web-tools.js';

describe('Web tools', () => {
  const searxngMock = { search: vi.fn(async () => []) };
  const webFetchMock = { fetchPage: vi.fn(async () => ({ url: 'https://example.com', content: 'ok' })) };

  it('both web tools pass assertValidTool invariants and are L0 read-only', () => {
    for (const tool of [new WebSearchTool(searxngMock as never), new WebFetchPageTool(webFetchMock as never)]) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.category).toBe('read');
      expect(tool.riskLevel).toBe('L0');
    }
  });

  it('normalizes bare public domains to https:// while rejecting unsafe schemes and hosts', () => {
    const bare = plainToInstance(WebFetchPageArgs, { url: 'MiguelMiguez.dev' });
    expect(bare.url).toBe('https://MiguelMiguez.dev');
    expect(validateSync(bare)).toHaveLength(0);

    const full = plainToInstance(WebFetchPageArgs, { url: 'https://example.com/docs' });
    expect(full.url).toBe('https://example.com/docs');
    expect(validateSync(full)).toHaveLength(0);

    for (const bad of ['javascript:alert(1)', 'ftp://example.com', 'localhost']) {
      const dto = plainToInstance(WebFetchPageArgs, { url: bad });
      expect(validateSync(dto).length).toBeGreaterThan(0);
    }
  });
});
