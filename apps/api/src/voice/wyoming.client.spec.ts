import net from 'node:net';
import { buildWav, extractPcmFromWav } from './wav-utils.js';
import { WyomingClient, WyomingFrameReader, encodeWyomingEvent } from './wyoming.client.js';

function startFakeWyomingServer(
  onSocket: (socket: net.Socket) => void,
): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = net.createServer(onSocket);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

describe('WAV utilities & WyomingClient', () => {
  it('round-trips PCM through buildWav and extractPcmFromWav', () => {
    const pcm = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const wav = buildWav(pcm, 16_000, 2, 1);
    const extracted = extractPcmFromWav(wav);

    expect(extracted.rate).toBe(16_000);
    expect(extracted.width).toBe(2);
    expect(extracted.channels).toBe(1);
    expect(extracted.pcm.equals(pcm)).toBe(true);
  });

  it('parses fragmented Wyoming frames across multiple chunks', () => {
    const frame = encodeWyomingEvent({
      type: 'audio-chunk',
      data: { rate: 16000 },
      payload: Buffer.from([10, 20, 30, 40]),
    });
    const reader = new WyomingFrameReader();
    const ev1 = reader.push(frame.subarray(0, 10));
    const ev2 = reader.push(frame.subarray(10));

    expect(ev1).toEqual([]);
    expect(ev2).toHaveLength(1);
    expect(ev2[0]).toMatchObject({ type: 'audio-chunk', data: { rate: 16000 } });
    expect(ev2[0]?.payload?.equals(Buffer.from([10, 20, 30, 40]))).toBe(true);
  });

  it('transcribes PCM over TCP against a fake Wyoming STT server', async () => {
    const server = await startFakeWyomingServer((socket) => {
      const reader = new WyomingFrameReader();
      socket.on('data', (chunk) => {
        for (const ev of reader.push(chunk)) {
          if (ev.type === 'audio-stop') {
            socket.write(encodeWyomingEvent({ type: 'transcript', data: { text: 'apagá la luz del living' } }));
          }
        }
      });
    });

    try {
      const client = new WyomingClient({
        voice: { stt: { host: '127.0.0.1', port: server.port }, tts: null },
      } as never);
      const text = await client.transcribe({ pcm: Buffer.alloc(64), rate: 16000, width: 2, channels: 1 }, 'es');
      expect(text).toBe('apagá la luz del living');
    } finally {
      await server.close();
    }
  });

  it('synthesizes WAV audio over TCP against a fake Wyoming TTS server', async () => {
    const server = await startFakeWyomingServer((socket) => {
      const reader = new WyomingFrameReader();
      socket.on('data', (chunk) => {
        for (const ev of reader.push(chunk)) {
          if (ev.type === 'synthesize') {
            socket.write(encodeWyomingEvent({ type: 'audio-start', data: { rate: 22050, width: 2, channels: 1 } }));
            socket.write(
              encodeWyomingEvent({
                type: 'audio-chunk',
                data: { rate: 22050, width: 2, channels: 1 },
                payload: Buffer.from([1, 0, 2, 0]),
              }),
            );
            socket.write(encodeWyomingEvent({ type: 'audio-stop' }));
          }
        }
      });
    });

    try {
      const client = new WyomingClient({
        voice: { stt: null, tts: { host: '127.0.0.1', port: server.port } },
      } as never);
      const wav = await client.synthesize('Hola Miguel');
      const extracted = extractPcmFromWav(wav);
      expect(extracted.rate).toBe(22050);
      expect(extracted.pcm.equals(Buffer.from([1, 0, 2, 0]))).toBe(true);
    } finally {
      await server.close();
    }
  });
});
