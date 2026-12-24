import { Mic, Square, Volume2 } from 'lucide-react';
import type { IconButtonAction } from '../../../components/IconButton';
import type { MessageSpeechControls, VoiceController } from '../../../interfaces';
import { formatRecordingLimit } from '../../../utils/audio';
import { markdownToPlainText } from '../../../utils/markdown';

export type VoiceInputState = Pick<VoiceController, 'status' | 'sttSupported' | 'sttUnavailableReason' | 'maxRecordingMs'>;

/** Push-to-talk mic button configuration for each voice status. */
export function voiceInputAction(voice: VoiceInputState, onToggle: () => void, disabled = false): IconButtonAction {
  if (!voice.sttSupported) {
    return {
      id: 'voice-input',
      icon: Mic,
      label: `Entrada de voz: ${voice.sttUnavailableReason ?? 'no disponible'}`,
      softDisabled: true,
    };
  }
  const limit = formatRecordingLimit(voice.maxRecordingMs);
  switch (voice.status) {
    case 'recording':
      return {
        id: 'voice-input',
        icon: Square,
        label: `Detener grabación (máx. ${limit})`,
        variant: 'danger',
        pressed: true,
        onClick: onToggle,
      };
    case 'transcribing':
      return { id: 'voice-input', icon: Mic, label: 'Transcribiendo audio…', loading: true };
    default:
      return {
        id: 'voice-input',
        icon: Mic,
        label: `Grabar mensaje de voz (máx. ${limit})`,
        pressed: false,
        disabled,
        onClick: onToggle,
      };
  }
}

/**
 * Read-aloud action for one assistant message, or none when TTS is unavailable / nothing to read.
 * The spoken text has markdown syntax stripped (no "asterisco asterisco", fences or URLs).
 */
export function speakMessageActions(
  speech: MessageSpeechControls | undefined,
  id: string,
  text: string,
): IconButtonAction[] | undefined {
  if (!speech?.enabled || !text.trim()) return undefined;
  const speaking = speech.speakingId === id;
  return [
    {
      id: 'speak',
      icon: speaking ? Square : Volume2,
      label: speaking ? 'Detener lectura' : 'Escuchar',
      pressed: speaking,
      disabled: speech.disabled && !speaking,
      onClick: () => speech.onToggle(id, markdownToPlainText(text)),
    },
  ];
}
