import { vi } from 'vitest';
import { assertValidTool } from '../tool-registry.js';
import { WebFetchPageTool, WebSearchTool } from './web-tools.js';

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
});
