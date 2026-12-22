import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { vi } from 'vitest';
import { HomeAssistantClient } from '../../integrations/home-assistant/ha.client.js';
import { NtfyClient } from '../../integrations/notify/ntfy.client.js';
import { SearxngClient } from '../../integrations/search/searxng.client.js';
import { assertValidTool } from '../tool-registry.js';
import { forbiddenKeyPaths } from '../tools.service.js';
import {
  HomeCalendarEventsTool,
  HomeCallServiceArgs,
  HomeCallServiceTool,
  HomeGetStateTool,
  HomeListEntitiesTool,
  HomeRunScriptTool,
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
      new HomeRunScriptTool(ha),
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

  describe('home.* hardening', () => {
    const signal = new AbortController().signal;
    const okResponse = () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });

    async function argErrors(raw: Record<string, unknown>): Promise<string[]> {
      const errors = await validate(plainToInstance(HomeCallServiceArgs, raw), {
        whitelist: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: false,
      });
      return errors.map((e) => e.property);
    }

    it('every home.* tool is personal (never offered to cloud LLMs)', () => {
      const ha = new HomeAssistantClient(fakeConfig as never);
      const tools = [
        new HomeListEntitiesTool(ha),
        new HomeGetStateTool(ha),
        new HomeCallServiceTool(ha),
        new HomeCalendarEventsTool(ha),
        new HomeRunScriptTool(ha),
      ];
      for (const tool of tools) {
        expect(tool.id.startsWith('home.')).toBe(true);
        expect(tool.personal).toBe(true);
      }
    });

    it('accepts an allowlisted service on an entity of the same domain', async () => {
      expect(
        await argErrors({ domain: 'climate', service: 'set_temperature', entityId: 'climate.living', data: { temperature: 22 } }),
      ).toEqual([]);
      expect(await argErrors({ domain: 'scene', service: 'turn_on', entityId: 'scene.cine' })).toEqual([]);
    });

    it('rejects the script domain at L1 (tool args and client)', async () => {
      expect(await argErrors({ domain: 'script', service: 'turn_on', entityId: 'script.abrir_puerta' })).toContain('domain');
      const fetchMock = vi.fn(okResponse);
      const ha = new HomeAssistantClient(fakeConfig as never, fetchMock as never);
      await expect(ha.callService('script' as never, 'turn_on', 'script.abrir_puerta', undefined, signal)).rejects.toMatchObject({
        code: 'forbidden',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects non-allowlisted services (tool args and client)', async () => {
      expect(await argErrors({ domain: 'light', service: 'reload', entityId: 'light.living' })).toEqual(['service']);
      expect(await argErrors({ domain: 'scene', service: 'apply', entityId: 'scene.cine' })).toEqual(['service']);
      const fetchMock = vi.fn(okResponse);
      const ha = new HomeAssistantClient(fakeConfig as never, fetchMock as never);
      await expect(ha.callService('media_player', 'play_media', 'media_player.tv', undefined, signal)).rejects.toMatchObject({
        code: 'forbidden',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('requires entityId and rejects an entity from another domain (tool args and client)', async () => {
      expect(await argErrors({ domain: 'light', service: 'turn_off' })).toEqual(['entityId']);
      expect(await argErrors({ domain: 'light', service: 'turn_on', entityId: 'lock.front_door' })).toEqual(['entityId']);
      expect(await argErrors({ domain: 'light', service: 'turn_on', entityId: 'lightx.living' })).toEqual(['entityId']);
      const fetchMock = vi.fn(okResponse);
      const ha = new HomeAssistantClient(fakeConfig as never, fetchMock as never);
      await expect(ha.callService('switch', 'turn_on', 'lock.front_door', undefined, signal)).rejects.toMatchObject({
        code: 'forbidden',
      });
      await expect(ha.callService('switch', 'turn_on', '' as never, undefined, signal)).rejects.toMatchObject({
        code: 'forbidden',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects targeting keys, nested values and malformed keys in data (tool args and client)', async () => {
      const base = { domain: 'light', service: 'turn_on', entityId: 'light.living' };
      for (const data of [
        { entity_id: 'lock.front_door' },
        { Entity_ID: 'all' },
        { device_id: 'abc' },
        { AREA_ID: 'casa' },
        { floor_id: 'p1' },
        { label_id: 'x' },
        { brightness: { nested: 1 } },
        { brightness: [1, 2] },
        { 'Bad-Key': 1 },
        Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k_${'a'.repeat(i + 1)}`, i])),
      ]) {
        expect(await argErrors({ ...base, data })).toEqual(['data']);
      }
      expect(await argErrors({ ...base, data: { brightness: 128, transition: 2, flash: 'short', on: true } })).toEqual([]);

      const fetchMock = vi.fn(okResponse);
      const ha = new HomeAssistantClient(fakeConfig as never, fetchMock as never);
      await expect(
        ha.callService('light', 'turn_on', 'light.living', { area_id: 'casa' } as never, signal),
      ).rejects.toMatchObject({ code: 'forbidden' });
      await expect(
        ha.callService('light', 'turn_on', 'light.living', { brightness: { x: 1 } } as never, signal),
      ).rejects.toMatchObject({ code: 'forbidden' });
      await expect(
        ha.callService('light', 'turn_on', 'light.living', JSON.parse('{"constructor":"x"}') as never, signal),
      ).rejects.toMatchObject({ code: 'forbidden' });
      expect(fetchMock).not.toHaveBeenCalled();
      // ToolsService rejects prototype keys at any depth before class-transformer sees them.
      expect(forbiddenKeyPaths(JSON.parse('{"data":{"__proto__":{"x":1},"constructor":"y"}}'))).toEqual([
        'data.__proto__',
        'data.constructor',
      ]);
    });

    it('posts only to the single validated entity', async () => {
      const fetchMock = vi.fn(okResponse);
      const ha = new HomeAssistantClient(fakeConfig as never, fetchMock as never);
      await ha.callService('light', 'turn_on', 'light.living', { brightness: 128 }, signal);
      expect(fetchMock).toHaveBeenCalledWith(
        'http://127.0.0.1:8123/api/services/light/turn_on',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ brightness: 128, entity_id: 'light.living' }) }),
      );
    });

    it('home.run_script is L2 admin-only and the client only runs script.* entities', async () => {
      const fetchMock = vi.fn(okResponse);
      const ha = new HomeAssistantClient(fakeConfig as never, fetchMock as never);
      const tool = new HomeRunScriptTool(ha);
      expect(tool.riskLevel).toBe('L2');
      expect(tool.requiredRoles).toEqual(['admin']);

      await expect(ha.runScript('lock.front_door', signal)).rejects.toMatchObject({ code: 'forbidden' });
      expect(fetchMock).not.toHaveBeenCalled();
      await ha.runScript('script.modo_cine', signal);
      expect(fetchMock).toHaveBeenCalledWith(
        'http://127.0.0.1:8123/api/services/script/turn_on',
        expect.objectContaining({ body: JSON.stringify({ entity_id: 'script.modo_cine' }) }),
      );
    });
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
