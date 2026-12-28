import type { ClipboardEvent } from 'react';
import type { IconButtonAction } from '../IconButton';
import type { SegmentedOption } from '../SegmentedControl';
import type { SelectOption } from '../Select';

interface ComposerSettingBase {
  /** Stable key; also the control `name` for selects. */
  id: string;
  /** Field label (select) or group legend (segmented). */
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

export interface ComposerSelectSetting extends ComposerSettingBase {
  kind: 'select';
  options: readonly SelectOption[];
  hint?: string;
}

export interface ComposerSegmentedSetting extends ComposerSettingBase {
  kind: 'segmented';
  options: readonly SegmentedOption<string>[];
}

export type ComposerSetting = ComposerSelectSetting | ComposerSegmentedSetting;

/**
 * Per-message options under the input (model, provider...). Always visible on desktop; below
 * --breakpoint-md they collapse behind a toggle showing `summary`.
 */
export interface ComposerSettings {
  fields: readonly ComposerSetting[];
  /** Visible text of the collapsed toggle (e.g. "ollama · qwen2.5:7b"). */
  summary: string;
  /** Screen-reader prefix of the toggle (e.g. "Opciones del mensaje"). */
  toggleLabel: string;
}

export interface ComposerAttachment {
  previewUrl: string;
  label: string;
  onRemove: () => void;
}

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  /** Enter (without Shift) or the send button. */
  onSubmit: () => void;
  /** While `busy`, the send button becomes a stop button calling this. */
  onCancel?: () => void;
  /** A reply is in progress. */
  busy?: boolean;
  disabled?: boolean;
  /** Accessible label of the textarea. */
  label: string;
  placeholder?: string;
  maxLength?: number;
  submitLabel?: string;
  cancelLabel?: string;
  /** Left-side icon controls (voice input, screen capture...), rendered as IconButtons from configuration. */
  leadingActions?: readonly IconButtonAction[];
  /** Optional single image/screenshot attachment preview. */
  attachment?: ComposerAttachment;
  /** Optional paste handler (e.g. Ctrl+V screenshots). */
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  /** Options row under the input, described by configuration. */
  settings?: ComposerSettings;
  hint?: string;
  className?: string;
}
