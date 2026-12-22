import { Mic, SlidersHorizontal } from 'lucide-react';
import { useId } from 'react';
import { Button } from '../../../components/Button';
import { Composer } from '../../../components/Composer';
import { FormField } from '../../../components/FormField';
import { IconButton } from '../../../components/IconButton';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { Select } from '../../../components/Select';
import type { ModelOption } from '../../../hooks/chat/useChatModels';
import { useDisclosure } from '../../../hooks/useDisclosure';
import { MESSAGE_MAX_CHARS, type ConversationSensitivity, type VoiceController } from '../../../interfaces';
import { cx } from '../../../utils/classNames';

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
}: ChatComposerProps) => {
  const options = useDisclosure(false);
  const optionsId = useId();

  return (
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
          {/* Visible only below --breakpoint-md (token): the options start collapsed there. */}
          <Button
            variant="ghost"
            size="sm"
            icon={SlidersHorizontal}
            truncate
            className="chat-page__options-toggle"
            aria-expanded={options.open}
            aria-controls={optionsId}
            onClick={options.toggle}
          >
            <span className="sr-only">Opciones del mensaje: </span>
            {optionsSummary(provider, model)}
          </Button>
          <div id={optionsId} className={cx('chat-page__options', options.open && 'chat-page__options--open')}>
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
          </div>
        </>
      }
    />
  );
};
