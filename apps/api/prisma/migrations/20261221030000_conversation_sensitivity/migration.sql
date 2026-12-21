-- CreateEnum
CREATE TYPE "conversation_sensitivity" AS ENUM ('standard', 'sensitive');

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "sensitivity" "conversation_sensitivity" NOT NULL DEFAULT 'standard';

-- Sensitivity is one-way (ADR-0007): a sensitive conversation holds private data in its history,
-- so it can never be downgraded and become eligible for cloud providers. Enforced for every role.
CREATE FUNCTION "conversations_sensitivity_one_way"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.sensitivity = 'sensitive' AND NEW.sensitivity <> 'sensitive' THEN
    RAISE EXCEPTION 'conversation sensitivity cannot be downgraded'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "conversations_sensitivity_one_way"
  BEFORE UPDATE OF "sensitivity" ON "conversations"
  FOR EACH ROW EXECUTE FUNCTION "conversations_sensitivity_one_way"();
