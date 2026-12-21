-- Audit events are append-only (docs/architecture/security-model.md).
-- Triggers reject UPDATE, DELETE and TRUNCATE for every role, including the table owner
-- and the current application user (a superuser in infra/compose/core). A superuser could still
-- disable the triggers explicitly; a dedicated non-superuser application role is a later hardening.

CREATE FUNCTION "audit_events_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "audit_events_reject_update_delete"
  BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_events_append_only"();

CREATE TRIGGER "audit_events_reject_truncate"
  BEFORE TRUNCATE ON "audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_events_append_only"();
