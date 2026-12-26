import { vi } from 'vitest';
import { WebFetchClient, extractReadableText, isPrivateOrReservedIp } from './web-fetch.client.js';

describe('isPrivateOrReservedIp', () => {
  it('blocks private, loopback, Tailscale, link-local and multicast ranges', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '192.168.1.10',
      '100.112.88.56',
      '169.254.169.254',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      'fe80::1',
      'fc00::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    }
    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);
    expect(isPrivateOrReservedIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });
});

describe('extractReadableText', () => {
  it('strips scripts, styles, comments and extracts title and readable text', () => {
    const html = `
      <html>
        <head><title>Doc &amp; Guía</title><style>body{color:red}</style></head>
        <body>
          <!-- ignore me -->
          <script>alert("xss")</script>
          <nav>Menu</nav>
          <main><h1>Hola</h1><p>Contenido &lt;útil&gt; aquí.</p></main>
          <footer>Footer</footer>
        </body>
      </html>
    `;
    const extracted = extractReadableText(html);
    expect(extracted.title).toBe('Doc & Guía');
    expect(extracted.text).toContain('Hola');
    expect(extracted.text).toContain('Contenido <útil> aquí.');
    expect(extracted.text).not.toContain('alert');
    expect(extracted.text).not.toContain('color:red');
    expect(extracted.text).not.toContain('Menu');
    expect(extracted.text).not.toContain('Footer');
  });
});

describe('WebFetchClient', () => {
  const publicLookup = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);

  it('rejects private URLs, tailnet domains, credentials and redirects to loopback', async () => {
    const fetchMock = vi.fn();
    const client = new WebFetchClient(fetchMock as never, publicLookup);

    for (const url of [
      'http://127.0.0.1:3000/api',
      'http://localhost/secret',
      'https://jarvis.tail698388.ts.net/',
      'https://user:pass@example.com',
      'file:///etc/passwd',
    ]) {
      await expect(client.fetchPage(url, { signal: new AbortController().signal })).rejects.toThrow(/SSRF|http|credenciales/);
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // Redirect to private IP must be blocked on the second hop
    const redirectFetch = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://192.168.0.1/admin' } }));
    const redirectClient = new WebFetchClient(redirectFetch as never, publicLookup);
    await expect(
      redirectClient.fetchPage('https://example.com', { signal: new AbortController().signal }),
    ).rejects.toThrow(/SSRF/);
  });

  it('fetches public HTML, truncates content and attaches untrusted warning', async () => {
    const body = `<html><head><title>Example</title></head><body><p>${'Texto '.repeat(300)}</p></body></html>`;
    const fetchMock = vi.fn(
      async () => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
    );
    const client = new WebFetchClient(fetchMock as never, publicLookup);

    const res = await client.fetchPage('https://example.com/docs', {
      maxChars: 500,
      signal: new AbortController().signal,
    });
    expect(res.title).toBe('Example');
    expect(res.truncated).toBe(true);
    expect(res.content).toContain('…[truncado]');
    expect(res.untrustedSourceWarning).toContain('no confiable');
  });

  it('rejects binary/unsupported content types', async () => {
    const fetchMock = vi.fn(async () => new Response('bin', { status: 200, headers: { 'content-type': 'application/octet-stream' } }));
    const client = new WebFetchClient(fetchMock as never, publicLookup);
    await expect(
      client.fetchPage('https://example.com/file.bin', { signal: new AbortController().signal }),
    ).rejects.toThrow(/no soportado/);
  });
});
