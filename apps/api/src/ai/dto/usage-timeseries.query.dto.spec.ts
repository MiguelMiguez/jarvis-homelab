import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UsageTimeseriesQueryDto } from './ai.dto.js';

function errorsFor(raw: Record<string, unknown>): string[] {
  const dto = plainToInstance(UsageTimeseriesQueryDto, raw);
  return validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).map((e) => e.property);
}

describe('UsageTimeseriesQueryDto', () => {
  it.each([
    {},
    { from: '2026-11-22', to: '2026-12-22', granularity: 'day', provider: 'ollama' },
    { from: '2026-12-21T00:00:00Z', to: '2026-12-21T12:30:00.000-03:00', granularity: 'hour' },
  ])('accepts %o', (raw) => {
    expect(errorsFor(raw)).toEqual([]);
  });

  it.each([
    [{ from: 'yesterday' }, 'from'],
    [{ from: '2026-02-30' }, 'from'],
    [{ to: '2026-12-21T10:00:00' }, 'to'], // no offset: would be read in the server timezone
    [{ to: '1734739200' }, 'to'],
    [{ granularity: 'week' }, 'granularity'],
    [{ granularity: 'DAY' }, 'granularity'],
    [{ provider: "ollama' OR 1=1" }, 'provider'],
    [{ provider: 'Ollama' }, 'provider'],
    [{ month: '2026-12' }, 'month'],
  ])('rejects %o', (raw, property) => {
    expect(errorsFor(raw)).toContain(property);
  });
});
