import { vi } from 'vitest';
import { NotionClient, extractNotionId, markdownToNotionBlocks } from './notion.client.js';

const PAGE_ID = '11111111-2222-3333-4444-555555555555';
const DB_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const SECRET = 'ntn_super_secret_token_do_not_leak';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('NotionClient', () => {
  const configured = { notion: { token: SECRET, defaultParentPageId: PAGE_ID } };
  const unconfigured = { notion: null };

  it('fails clearly when Notion is not configured', async () => {
    const client = new NotionClient(unconfigured as never);
    await expect(client.search('test', 'all', 10, new AbortController().signal)).rejects.toThrow(
      /NOTION_TOKEN/,
    );
  });

  it('rejects invalid Notion identifiers before calling fetch', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ results: [] }));
    const client = new NotionClient(configured as never, fetchMock as never);
    await expect(client.readPage('../etc/passwd', 10, new AbortController().signal)).rejects.toThrow(
      /No se encontró/,
    );
  });

  it('resolves Notion pages by exact title or close typo and suggests accessible pages', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/search')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
        if (body.query === 'Sharris') return jsonResponse({ results: [] });
        return jsonResponse({
          results: [
            {
              id: PAGE_ID,
              object: 'page',
              properties: { title: { type: 'title', title: [{ plain_text: 'Jarvis' }] } },
            },
          ],
        });
      }
      return jsonResponse({});
    });
    const client = new NotionClient(configured as never, fetchMock as never);
    const signal = new AbortController().signal;

    // Exact title match resolves directly
    await expect(client.resolvePageId('Jarvis', signal)).resolves.toBe(PAGE_ID);

    // Search with zero hits returns accessible suggestions
    const suggested = await client.searchWithSuggestions('Sharris', 'page', 10, signal);
    expect(suggested.items).toEqual([]);
    expect(suggested.availableItems.map((i) => i.title)).toEqual(['Jarvis']);

    // Close typo within Levenshtein <= 2 resolves (Jarvis vs Harvis = 1)
    await expect(client.resolvePageId('Harvis', signal)).resolves.toBe(PAGE_ID);

    // Distant unknown title fails with accessible page list
    await expect(client.resolvePageId('Completamente distinta', signal)).rejects.toThrow(/Jarvis/);
  });

  it('extracts Notion IDs directly from full pasted Notion URLs and slugs', () => {
    expect(
      extractNotionId('https://app.notion.com/p/Jarvis-4445cca88dc180b08e00f7c2340ca608?showMoveTo=true'),
    ).toBe('4445cca88dc180b08e00f7c2340ca608');
    expect(extractNotionId('Jarvis-4445cca88dc180b08e00f7c2340ca608')).toBe('4445cca88dc180b08e00f7c2340ca608');
    expect(extractNotionId(PAGE_ID)).toBe(PAGE_ID);
    expect(extractNotionId('not-an-id')).toBeNull();
  });

  it('renames an existing Notion page using its real title property key', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'GET' && url.endsWith(`/pages/${PAGE_ID}`)) {
        return jsonResponse({ id: PAGE_ID, properties: { Nombre: { type: 'title', title: [] } } });
      }
      if (init?.method === 'PATCH' && url.endsWith(`/pages/${PAGE_ID}`)) {
        return jsonResponse({ id: PAGE_ID, url: 'https://notion.so/renamed' });
      }
      return jsonResponse({});
    });
    const client = new NotionClient(configured as never, fetchMock as never);
    const updated = await client.updatePageTitle(PAGE_ID, 'Jarvis activo', new AbortController().signal);
    expect(updated).toEqual({ id: PAGE_ID, title: 'Jarvis activo', url: 'https://notion.so/renamed' });
    const patchCall = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(patchCall[1].body))).toEqual({
      properties: { Nombre: { title: [{ type: 'text', text: { content: 'Jarvis activo' } }] } },
    });
  });

  it('falls back to page_id when databaseId actually points to a regular page', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'GET' && url.endsWith(`/databases/${PAGE_ID}`)) {
        return new Response('not a database', { status: 404 });
      }
      if (init?.method === 'POST' && url.endsWith('/pages')) {
        return jsonResponse({ id: DB_ID, url: 'https://notion.so/child' });
      }
      return jsonResponse({});
    });
    const client = new NotionClient(configured as never, fetchMock as never);
    const created = await client.createPage(
      { title: 'Verificación', databaseId: PAGE_ID },
      new AbortController().signal,
    );
    expect(created).toEqual({ id: DB_ID, title: 'Verificación', url: 'https://notion.so/child' });
    const createCall = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(createCall[1].body)).parent).toEqual({ page_id: PAGE_ID });
  });

  it('falls back to page_id when GET /databases/:id returns HTTP 400 saying the ID is a page', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'GET' && url.endsWith(`/databases/${PAGE_ID}`)) {
        return jsonResponse(
          { code: 'validation_error', message: `Provided ID ${PAGE_ID} is a page, not a database.` },
          400,
        );
      }
      if (init?.method === 'POST' && url.endsWith('/pages')) {
        return jsonResponse({ id: DB_ID, url: 'https://notion.so/child-400' });
      }
      return jsonResponse({});
    });
    const client = new NotionClient(configured as never, fetchMock as never);
    const created = await client.createPage(
      { title: 'Resumen economía', databaseId: PAGE_ID },
      new AbortController().signal,
    );
    expect(created).toEqual({ id: DB_ID, title: 'Resumen economía', url: 'https://notion.so/child-400' });
    const createCall = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(createCall[1].body)).parent).toEqual({ page_id: PAGE_ID });
  });

  it('surfaces sanitized Notion HTTP 400 error details without leaking secrets', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ code: 'validation_error', message: `body failed validation with ${SECRET}` }, 400),
    );
    const client = new NotionClient(configured as never, fetchMock as never);
    const err = await client.search('test', 'all', 5, new AbortController().signal).catch((e: unknown) => e);
    expect((err as Error).message).toContain('Notion respondió HTTP 400: validation_error: body failed validation with [REDACTED]');
    expect((err as Error).message).not.toContain(SECRET);
  });

  it('searches pages and databases with redirect:error and Notion-Version header', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        results: [
          {
            id: PAGE_ID,
            object: 'page',
            url: 'https://notion.so/page',
            last_edited_time: '2026-12-27T00:00:00.000Z',
            properties: { Name: { type: 'title', title: [{ plain_text: 'Roadmap Homelab' }] } },
          },
          {
            id: DB_ID,
            object: 'database',
            url: 'https://notion.so/db',
            title: [{ plain_text: 'Tareas' }],
          },
        ],
      }),
    );
    const client = new NotionClient(configured as never, fetchMock as never);

    const hits = await client.search('Roadmap', 'all', 10, new AbortController().signal);
    expect(hits).toHaveLength(2);
    expect(hits[0]).toMatchObject({ id: PAGE_ID, object: 'page', title: 'Roadmap Homelab' });
    expect(hits[1]).toMatchObject({ id: DB_ID, object: 'database', title: 'Tareas' });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.notion.com/v1/search',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: expect.objectContaining({
          Authorization: `Bearer ${SECRET}`,
          'Notion-Version': '2022-06-28',
        }),
      }),
    );
  });

  it('reads page blocks and truncates oversized content', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith(`/pages/${PAGE_ID}`)) {
        return jsonResponse({
          id: PAGE_ID,
          properties: { title: { type: 'title', title: [{ plain_text: 'Notas' }] } },
        });
      }
      return jsonResponse({
        has_more: false,
        results: [
          { type: 'heading_2', heading_2: { rich_text: [{ plain_text: 'Plan' }] } },
          { type: 'to_do', to_do: { checked: true, rich_text: [{ plain_text: 'Configurar DNS' }] } },
          { type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'A'.repeat(13_000) }] } },
        ],
      });
    });
    const client = new NotionClient(configured as never, fetchMock as never);

    const page = await client.readPage(PAGE_ID, 50, new AbortController().signal);
    expect(page.title).toBe('Notas');
    expect(page.truncated).toBe(true);
    expect(page.content).toContain('## Plan');
    expect(page.content).toContain('- [x] Configurar DNS');
    expect(page.content).toContain('[...truncado...]');
  });

  it('queries a database and filters rows client-side when query is provided', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        results: [
          {
            id: PAGE_ID,
            properties: {
              Task: { type: 'title', title: [{ plain_text: 'Deploy API' }] },
              Status: { type: 'status', status: { name: 'In progress' } },
            },
          },
          {
            id: DB_ID,
            properties: {
              Task: { type: 'title', title: [{ plain_text: 'Comprar cable' }] },
              Done: { type: 'checkbox', checkbox: false },
            },
          },
        ],
      }),
    );
    const client = new NotionClient(configured as never, fetchMock as never);

    const rows = await client.queryDatabase(DB_ID, 'deploy', 10, new AbortController().signal);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.properties).toEqual({ Task: 'Deploy API', Status: 'In progress' });
  });

  it('creates a page under default parent with markdown blocks and appends blocks', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.endsWith('/pages')) {
        return jsonResponse({ id: PAGE_ID, url: 'https://notion.so/new' });
      }
      return jsonResponse({});
    });
    const client = new NotionClient(configured as never, fetchMock as never);

    const created = await client.createPage(
      { title: 'Resumen diario', content: '# Hoy\n- [ ] Revisar PR\n- Item' },
      new AbortController().signal,
    );
    expect(created).toEqual({ id: PAGE_ID, title: 'Resumen diario', url: 'https://notion.so/new' });
    const createCall = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const createBody = JSON.parse(String(createCall[1].body));
    expect(createBody.parent).toEqual({ page_id: PAGE_ID });
    expect(createBody.children).toHaveLength(3);

    const appended = await client.appendBlocks(PAGE_ID, 'Nuevo párrafo', new AbortController().signal);
    expect(appended).toEqual({ pageId: PAGE_ID, appendedBlocks: 1 });

    const archived = await client.archivePage(PAGE_ID, new AbortController().signal);
    expect(archived).toEqual({ id: PAGE_ID, archived: true, url: null });
    const archiveCall = fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit];
    expect(archiveCall[1].method).toBe('PATCH');
    expect(JSON.parse(String(archiveCall[1].body))).toEqual({ archived: true });
  });

  it('never leaks the token on HTTP auth errors', async () => {
    const fetchMock = vi.fn(async () => new Response(`bad token ${SECRET}`, { status: 401 }));
    const client = new NotionClient(configured as never, fetchMock as never);

    const err = await client.search('x', 'all', 5, new AbortController().signal).catch((e: unknown) => e);
    expect((err as Error).message).not.toContain(SECRET);
    expect((err as Error).message).toMatch(/inválido/);
  });

  it('chunks long markdown lines into <=1800 char rich_text segments', () => {
    const blocks = markdownToNotionBlocks('x'.repeat(3_700));
    expect(blocks).toHaveLength(1);
    const richText = (blocks[0] as { paragraph: { rich_text: { text: { content: string } }[] } }).paragraph.rich_text;
    expect(richText.map((c) => c.text.content.length)).toEqual([1_800, 1_800, 100]);
  });

  it('auto-selects a unique or "Jarvis" parent page when parentPageId and defaultParentPageId are omitted', async () => {
    const noDefault = { notion: { token: SECRET, defaultParentPageId: null } };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/search')) {
        return jsonResponse({
          results: [
            {
              id: PAGE_ID,
              object: 'page',
              properties: { title: { type: 'title', title: [{ plain_text: 'Jarvis' }] } },
            },
            {
              id: DB_ID,
              object: 'page',
              properties: { title: { type: 'title', title: [{ plain_text: 'Otras notas' }] } },
            },
          ],
        });
      }
      if (init?.method === 'POST' && url.endsWith('/pages')) {
        return jsonResponse({ id: 'new-page-id', url: 'https://notion.so/new-page' });
      }
      return jsonResponse({});
    });
    const client = new NotionClient(noDefault as never, fetchMock as never);
    const created = await client.createPage({ title: 'Noticias hoy' }, new AbortController().signal);
    expect(created).toEqual({ id: 'new-page-id', title: 'Noticias hoy', url: 'https://notion.so/new-page' });
    const createCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/pages')) as [string, RequestInit];
    expect(JSON.parse(String(createCall[1].body)).parent).toEqual({ page_id: PAGE_ID });
  });

  it('throws a helpful accessible-pages error when parent page is omitted and ambiguous', async () => {
    const noDefault = { notion: { token: SECRET, defaultParentPageId: null } };
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        results: [
          {
            id: PAGE_ID,
            object: 'page',
            properties: { title: { type: 'title', title: [{ plain_text: 'Trabajo' }] } },
          },
          {
            id: DB_ID,
            object: 'page',
            properties: { title: { type: 'title', title: [{ plain_text: 'Personal' }] } },
          },
        ],
      }),
    );
    const client = new NotionClient(noDefault as never, fetchMock as never);
    await expect(client.createPage({ title: 'Sin padre' }, new AbortController().signal)).rejects.toThrow(
      /Trabajo.*Personal/,
    );
  });

  it('rejects synthetic placeholder content in createPage and appendBlocks', async () => {
    const fetchMock = vi.fn();
    const client = new NotionClient(configured as never, fetchMock as never);

    await expect(
      client.createPage(
        { title: 'Noticias hoy', content: '## Resumen\n- [Noticia 1](URL1)\n- [Noticia 2](URL2)' },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/placeholders/i);
    await expect(
      client.appendBlocks(PAGE_ID, '- [Título](URL1)', new AbortController().signal),
    ).rejects.toThrow(/placeholders/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('converts markdown links, bold, italic, * bullets, and numbered lists into native Notion rich text', () => {
    const blocks = markdownToNotionBlocks(
      [
        '- [Nota real](https://example.com/nota) — **clave** y *contexto*',
        '* Otro punto con [inseguro](javascript:alert(1))',
        '1. Primer ítem',
      ].join('\n'),
    );

    expect(blocks).toHaveLength(3);
    const firstRich = (blocks[0] as { bulleted_list_item: { rich_text: unknown[] } }).bulleted_list_item.rich_text;
    expect(firstRich).toEqual([
      { type: 'text', text: { content: 'Nota real', link: { url: 'https://example.com/nota' } } },
      { type: 'text', text: { content: ' — ' } },
      { type: 'text', text: { content: 'clave' }, annotations: { bold: true } },
      { type: 'text', text: { content: ' y ' } },
      { type: 'text', text: { content: 'contexto' }, annotations: { italic: true } },
    ]);
    const secondRich = (blocks[1] as { bulleted_list_item: { rich_text: unknown[] } }).bulleted_list_item.rich_text;
    expect(secondRich).toEqual([
      { type: 'text', text: { content: 'Otro punto con ' } },
      { type: 'text', text: { content: '[inseguro](javascript:alert(1))' } },
    ]);
    expect(blocks[2]).toEqual({
      object: 'block',
      type: 'numbered_list_item',
      numbered_list_item: { rich_text: [{ type: 'text', text: { content: 'Primer ítem' } }] },
    });
  });
});
