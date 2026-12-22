import { useCallback, useState } from 'react';
import { AUDIT_ACTION_PATTERN, type AuditEvent, type AuditOutcome } from '../../interfaces';
import { listAuditEvents } from '../../services/audit.service';
import { localInputToIso } from '../../utils/dateRange';
import { useCursorTable } from '../useCursorTable';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Applied filters, in API format (ISO dates with offset). */
export interface AuditFilters {
  action?: string;
  actorUserId?: string;
  outcome?: AuditOutcome;
  from?: string;
  to?: string;
}

/** Form state (native input values). */
export interface AuditFilterDraft {
  action: string;
  actorUserId: string;
  outcome: AuditOutcome | '';
  from: string;
  to: string;
}

export type AuditDraftErrors = Partial<Record<keyof AuditFilterDraft, string>>;

const EMPTY_DRAFT: AuditFilterDraft = { action: '', actorUserId: '', outcome: '', from: '', to: '' };

function validate(draft: AuditFilterDraft): AuditDraftErrors {
  const errors: AuditDraftErrors = {};
  const action = draft.action.trim();
  if (action && !AUDIT_ACTION_PATTERN.test(action)) errors.action = 'Formato: dominio.accion (p. ej. auth.login).';
  if (draft.actorUserId.trim() && !UUID_PATTERN.test(draft.actorUserId.trim())) errors.actorUserId = 'Debe ser un UUID.';
  // Same rule as DateRangePicker, which already shows the message next to the field.
  if (draft.from && draft.to && draft.from > draft.to) errors.to = 'Debe ser posterior a "Desde".';
  return errors;
}

function toFilters(draft: AuditFilterDraft): AuditFilters {
  return {
    action: draft.action.trim() || undefined,
    actorUserId: draft.actorUserId.trim() || undefined,
    outcome: draft.outcome || undefined,
    from: localInputToIso(draft.from),
    to: localInputToIso(draft.to),
  };
}

/** Audit log with server-side filters (validated like the API DTO) and cursor pagination. */
export function useAuditEvents() {
  const table = useCursorTable<AuditEvent, AuditFilters>(
    ({ cursor, limit, filters }, signal) => listAuditEvents({ ...filters, cursor, limit }, { signal }),
    { initialFilters: {}, pageSize: 50 },
  );
  const [draft, setDraft] = useState<AuditFilterDraft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<AuditDraftErrors>({});
  const { setFilters } = table;

  const updateDraft = useCallback(<K extends keyof AuditFilterDraft>(field: K, value: AuditFilterDraft[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }, []);

  const apply = useCallback(() => {
    const nextErrors = validate(draft);
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;
    setFilters(toFilters(draft));
  }, [draft, setFilters]);

  const reset = useCallback(() => {
    setDraft(EMPTY_DRAFT);
    setErrors({});
    setFilters({});
  }, [setFilters]);

  return { ...table, draft, setDraft, updateDraft, errors, apply, reset };
}
