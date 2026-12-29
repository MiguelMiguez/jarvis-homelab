import { Brain, ImagePlus, Monitor } from 'lucide-react';
import type { ClipboardEvent } from 'react';
import { Composer, type ComposerAttachment, type ComposerSetting } from '../../../components/Composer';
import type { IconButtonAction } from '../../../components/IconButton';
import type { SegmentedOption } from '../../../components/SegmentedControl';
import type { ModelOption } from '../../../hooks/chat/useChatModels';
import { MESSAGE_MAX_CHARS, type ConversationSensitivity } from '../../../interfaces';
import { voiceInputAction, type VoiceInputState } from './voiceActions';

const SENSITIVITY_OPTIONS: readonly SegmentedOption<ConversationSensitivity>[] = [
  { value: 'standard', label: 'Estándar' },
  { value: 'sensitive', label: 'Sensible (solo local)' },
];

const isSensitivity = (value: string): value is ConversationSensitivity =>
  SENSITIVITY_OPTIONS.some((option) => option.value === value);

/** Composer hint while this conversation's reply is generating (other conversations stay usable). */
export const BUSY_HINT =
  'JARVIS está respondiendo en esta conversación. Podés cambiar de conversación: la respuesta no se pierde.';

interface ChatComposerProps {
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  /** A reply of this conversation is generating: send is disabled and the stop button shown. */
  busy: boolean;
  /** Stop requested, waiting for the server. */
  cancelling?: boolean;
  disabled: boolean;
  provider: string;
  onProviderChange: (value: string) => void;
  providerOptions: ModelOption[];
  model: string;
  onModelChange: (value: string) => void;
  modelOptions: ModelOption[];
  modelsLoading: boolean;
  /** Optional specialist agent selector (defaults to automatic routing). */
  agentId?: string;
  onAgentChange?: (value: string) => void;
  agentOptions?: ModelOption[];
  /** Only for a conversation that does not exist yet (sensitivity is set at creation). */
  newSensitivity?: ConversationSensitivity;
  onNewSensitivityChange?: (value: ConversationSensitivity) => void;
  voice: VoiceInputState;
  /** Disables only the microphone button (e.g. while voice mode is awaiting a reply). */
  voiceDisabled?: boolean;
  /** Mic button: starts recording, or stops it and dictates the transcript into the draft. */
  onVoiceToggle: () => void;
  /** Optional local screen capture & image attachment controls (ADR-0028). */
  attachment?: ComposerAttachment;
  onCaptureScreen?: () => void;
  onPickImage?: () => void;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  analyzingImage?: boolean;
  /** Optional toggle to enable native reasoning/thinking tokens for the next message. */
  think?: boolean;
  onThinkToggle?: () => void;
}

/** Short summary on the collapsed options toggle (small screens): "ollama · qwen2.5:7b". */
function optionsSummary(provider: string, model: string): string {
  return `${provider || 'Modelo predeterminado'}${model ? ` · ${model}` : ''}`;
}

export const ChatComposer = ({
  draft,
  onDraftChange,
  onSubmit,
  onCancel,
  busy,
  cancelling = false,
  disabled,
  provider,
  onProviderChange,
  providerOptions,
  model,
  onModelChange,
  modelOptions,
  modelsLoading,
  agentId,
  onAgentChange,
  agentOptions,
  newSensitivity,
  onNewSensitivityChange,
  voice,
  voiceDisabled = false,
  onVoiceToggle,
  attachment,
  onCaptureScreen,
  onPickImage,
  onPaste,
  analyzingImage = false,
  think = false,
  onThinkToggle,
}: ChatComposerProps) => {
  const settings: ComposerSetting[] = [
    {
      kind: 'select',
      id: 'provider',
      label: 'Proveedor',
      options: providerOptions,
      value: provider,
      disabled: busy,
      onChange: onProviderChange,
    },
    {
      kind: 'select',
      id: 'model',
      label: 'Modelo',
      hint: modelsLoading ? 'Cargando modelos…' : undefined,
      options: modelOptions,
      value: model,
      disabled: busy,
      onChange: onModelChange,
    },
  ];
  if (agentOptions && agentOptions.length > 0 && onAgentChange) {
    settings.unshift({
      kind: 'select',
      id: 'agent',
      label: 'Agente',
      options: agentOptions,
      value: agentId ?? 'auto',
      disabled: busy,
      onChange: onAgentChange,
    });
  }
  if (newSensitivity && onNewSensitivityChange) {
    settings.unshift({
      kind: 'segmented',
      id: 'sensitivity',
      label: 'Sensibilidad de la nueva conversación',
      options: SENSITIVITY_OPTIONS,
      value: newSensitivity,
      onChange: (value) => {
        if (isSensitivity(value)) onNewSensitivityChange(value);
      },
    });
  }

  const leadingActions: IconButtonAction[] = [
    voiceInputAction(voice, onVoiceToggle, disabled || analyzingImage || voiceDisabled),
  ];
  if (onThinkToggle) {
    leadingActions.push({
      id: 'toggle-think',
      icon: Brain,
      label: think ? 'Razonamiento activado (thinking)' : 'Razonamiento del modelo (thinking)',
      pressed: think,
      disabled: busy || disabled || analyzingImage,
      onClick: onThinkToggle,
    });
  }
  if (onCaptureScreen) {
    leadingActions.push({
      id: 'capture-screen',
      icon: Monitor,
      label: 'Capturar pantalla (análisis 100 % local)',
      disabled: busy || disabled || analyzingImage,
      onClick: onCaptureScreen,
    });
  }
  if (onPickImage) {
    leadingActions.push({
      id: 'pick-image',
      icon: ImagePlus,
      label: 'Adjuntar imagen (análisis 100 % local)',
      disabled: busy || disabled || analyzingImage,
      onClick: onPickImage,
    });
  }

  return (
    <Composer
      label="Mensaje para JARVIS"
      placeholder="Escribí tu mensaje… (o pegá una captura con Ctrl+V)"
      value={draft}
      onChange={onDraftChange}
      onSubmit={onSubmit}
      onCancel={onCancel}
      busy={busy}
      disabled={disabled || analyzingImage}
      cancelLabel={cancelling ? 'Deteniendo la respuesta…' : 'Detener respuesta'}
      hint={analyzingImage ? 'Analizando captura localmente con Ollama…' : busy ? BUSY_HINT : undefined}
      maxLength={MESSAGE_MAX_CHARS}
      leadingActions={leadingActions}
      attachment={attachment}
      onPaste={onPaste}
      settings={{ fields: settings, summary: optionsSummary(provider, model), toggleLabel: 'Opciones del mensaje' }}
    />
  );
};