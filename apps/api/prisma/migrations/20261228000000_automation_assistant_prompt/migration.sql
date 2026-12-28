-- Add assistant_prompt action type for bounded local L0/L1 multi-tool scheduled workflows.
ALTER TYPE "automation_action_type" ADD VALUE IF NOT EXISTS 'assistant_prompt';
