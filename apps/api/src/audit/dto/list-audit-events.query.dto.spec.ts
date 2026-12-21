import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ListAuditEventsQueryDto } from './list-audit-events.query.dto.js';

function errorsFor(raw: Record<string, unknown>): string[] {
  const dto = plainToInstance(ListAuditEventsQueryDto, raw);
  return validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).map((e) => e.property);
}

describe('ListAuditEventsQueryDto', () => {
  it('accepts a full valid query (query-string values are strings)', () => {
    expect(
      errorsFor({
        from: '2026-12-01T00:00:00Z',
        to: '2026-12-21T00:00:00Z',
        action: 'auth.login',
        actorUserId: '0193f1b2-0000-7000-8000-000000000001',
        outcome: 'denied',
        limit: '20',
        cursor: '0193f1b2-0000-7000-8000-000000000002',
      }),
    ).toEqual([]);
  });

  it.each([
    [{ limit: '0' }, 'limit'],
    [{ limit: '201' }, 'limit'],
    [{ limit: 'ten' }, 'limit'],
    [{ cursor: '1 OR 1=1' }, 'cursor'],
    [{ actorUserId: 'admin' }, 'actorUserId'],
    [{ outcome: 'maybe' }, 'outcome'],
    [{ action: 'AUTH LOGIN' }, 'action'],
    [{ from: 'yesterday' }, 'from'],
    [{ unexpected: 'x' }, 'unexpected'],
  ])('rejects %o', (raw, property) => {
    expect(errorsFor(raw)).toContain(property);
  });
});
