import { vi } from 'vitest';
import { HomeAssistantClient } from '../../integrations/home-assistant/ha.client.js';
import { NtfyClient } from '../../integrations/notify/ntfy.client.js';
import { SearxngClient } from '../../integrations/search/searxng.client.js';
import { assertValidTool } from '../tool-registry.js';
import {
  HomeCalendarEventsTool,
  HomeCallServiceTool,
  HomeGetStateTool,
  HomeListEntitiesTool,
} from './home-tools.js';
import { NotifySendTool } from './notify-tools.js';
import { WebSearchTool } from './web-tools.js';

describe('Wave 2 built-in tools and clients', () => {
  const fakeConfig = {
    searxngBaseUrl: 'http://127.0.0.1:8888',
    homeAssistant: { baseUrl: 'http://127.0.0.1:8123', token: 'secret-token' },
    ntfy: { baseUrl: 'http://127.0.0.1:8090', topic: 'jarvis', token: null },
  };

  it('every Wave 2 tool passes assertValidTool security invariants', () => {
    const searxng = new SearxngClient(fakeConfig as never);
    const ha = new HomeAssistantClient(fakeConfig as never);
    const ntfy = new NtfyClient(fakeConfig as never);

    const tools = [
      new WebSearchTool(searxng),
      new HomeListEntitiesTool(ha),
      new HomeGetStateTool(ha),
      new HomeCallServiceTool(ha),
      new HomeCalendarEventsTool(ha),
      new NotifySendTool(ntfy),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
    }
  });

  it('HomeAssistantClient rejects non-allowlisted domains even if called directly', async () => {
    const fetchMock = vi.fn();
    const ha = new HomeAssistantClient(fakeConfig as never, fetchMock as never);

    await expect(
      ha.callService('lock' as never, 'unlock', 'lock.front_door', undefined, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('SearxngClient truncates snippets and caps result count at 5', async () => {
    const longText = 'a'.repeat(500);
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          results: Array.from({ length: 10 }, (_, i) => ({
            title: `Result ${i}`,
            url: `https://example.com/${i}`,
            content: longText,
            engine: 'duckduckgo',
          })),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const client = new SearxngClient(fakeConfig as never, fetchMock as never);
    const results = await client.search('homelab', { limit: 10, signal: new AbortController().signal });

    expect(results).toHaveLength(5);
    expect(results[0]!.snippet.length).toBeLessThanOrEqual(280);
  });

  it('NtfyClient posts title, priority, and body to the configured topic', async () => {
    const fetchMock = vi.fn(async () => new Response('ok', { status: 200 }));
    const client = new NtfyClient(fakeConfig as never, fetchMock as never);

    const res = await client.send({ title: 'Hola', message: 'Test', priority: 4 });
    expect(res).toEqual({ sent: true, topic: 'jarvis' });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8090/jarvis',
      expect.objectContaining({
        method: 'POST',
        body: 'Test',
        headers: expect.objectContaining({ 'X-Title': 'Hola', 'X-Priority': '4' }),
      }),
    );
  });
});
