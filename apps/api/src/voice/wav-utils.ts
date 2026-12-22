import { BadRequestException } from '@nestjs/common';

export interface PcmAudio {
  pcm: Buffer;
  rate: number;
  width: number;
  channels: number;
}

/** Wraps raw little-endian signed PCM bytes into a standard 44-byte RIFF/WAVE buffer. */
export function buildWav(pcm: Buffer, rate: number, width: number, channels: number): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = rate * channels * width;
  const blockAlign = channels * width;

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(width * 8, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}

/** Parses a PCM RIFF/WAVE buffer and extracts its raw PCM payload and audio format. */
export function extractPcmFromWav(buffer: Buffer): PcmAudio {
  if (buffer.length < 44) {
    throw new BadRequestException('Audio WAV inválido (demasiado corto)');
  }
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new BadRequestException('Formato de audio no soportado: se esperaba WAV PCM');
  }

  let offset = 12;
  let rate = 16_000;
  let channels = 1;
  let width = 2;
  let foundFmt = false;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;

    if (chunkId === 'fmt ') {
      if (dataStart + 16 > buffer.length) throw new BadRequestException('Cabecera WAV fmt incompleta');
      const audioFormat = buffer.readUInt16LE(dataStart);
      if (audioFormat !== 1) throw new BadRequestException('Solo se admite WAV PCM sin compresión');
      channels = buffer.readUInt16LE(dataStart + 2);
      rate = buffer.readUInt32LE(dataStart + 4);
      const bitsPerSample = buffer.readUInt16LE(dataStart + 14);
      if (bitsPerSample !== 16) throw new BadRequestException('Se esperaba audio PCM de 16 bits');
      width = bitsPerSample / 8;
      foundFmt = true;
    } else if (chunkId === 'data') {
      if (!foundFmt) throw new BadRequestException('Falta el bloque fmt en el archivo WAV');
      const end = Math.min(dataStart + chunkSize, buffer.length);
      return { pcm: buffer.subarray(dataStart, end), rate, width, channels };
    }

    offset = dataStart + chunkSize + (chunkSize % 2);
  }

  throw new BadRequestException('No se encontró bloque de datos en el archivo WAV');
}
