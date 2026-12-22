import { Mic } from 'lucide-react';
import { Composer } from '../../../components/Composer';
import { FormField } from '../../../components/FormField';
import { IconButton } from '../../../components/IconButton';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { Select } from '../../../components/Select';
import type { ModelOption } from '../../../hooks/chat/useChatModels';
import { MESSAGE_MAX_CHARS, type ConversationSensitivity, type VoiceController } from '../../../interfaces';

const SENSITIVITY_OPTIONS = [
  { value: 'standard', label: 'Estándar' },
  { value: 'sensitive', label: 'Sensible (solo local)' },
] as const;

interface ChatComposerProps {
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  busy: boolean;
  disabled: boolean;
  provider: string;
  onProviderChange: (value: string) => void;
  providerOptions: ModelOption[];
  model: string;
  onModelChange: (value: string) => void;
  modelOptions: ModelOption[];
  modelsLoading: boolean;
  /** Only for a conversation that does not exist yet (sensitivity is set at creation). */
  newSensitivity?: ConversationSensitivity;
  onNewSensitivityChange?: (value: ConversationSensitivity) => void;
  voice: VoiceController;
}

export const ChatComposer = ({
  draft,
  onDraftChange,
  onSubmit,
  onCancel,
  busy,
  disabled,
  provider,
  onProviderChange,
  providerOptions,
  model,
  onModelChange,
  modelOptions,
  modelsLoading,
  newSensitivity,
  onNewSensitivityChange,
  voice,
}: ChatComposerProps) => (
  <Composer
    label="Mensaje para JARVIS"
    placeholder="Escribí tu mensaje…"
    value={draft}
    onChange={onDraftChange}
    onSubmit={onSubmit}
    onCancel={onCancel}
    busy={busy}
    disabled={disabled}
    maxLength={MESSAGE_MAX_CHARS}
    leading={
      <IconButton
        icon={Mic}
        label={voice.supported ? 'Grabar mensaje de voz' : `Entrada de voz: ${voice.unavailableReason ?? 'no disponible'}`}
        aria-disabled={!voice.supported}
        onClick={voice.supported ? () => void voice.startRecording() : undefined}
      />
    }
    footer={
      <>
        {newSensitivity && onNewSensitivityChange && (
          <SegmentedControl
            legend="Sensibilidad de la nueva conversación"
            showLegend
            size="sm"
            options={SENSITIVITY_OPTIONS}
            value={newSensitivity}
            onChange={onNewSensitivityChange}
          />
        )}
        <FormField label="Proveedor" className="chat-page__select">
          {(control) => (
            <Select
              {...control}
              size="sm"
              options={providerOptions}
              value={provider}
              disabled={busy}
              onChange={(event) => onProviderChange(event.target.value)}
            />
          )}
        </FormField>
        <FormField label="Modelo" className="chat-page__select" hint={modelsLoading ? 'Cargando modelos…' : undefined}>
          {(control) => (
            <Select
              {...control}
              size="sm"
              options={modelOptions}
              value={model}
              disabled={busy}
              onChange={(event) => onModelChange(event.target.value)}
            />
          )}
        </FormField>
      </>
    }
  />
);
