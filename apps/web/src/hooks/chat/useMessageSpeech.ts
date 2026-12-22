import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageSpeechControls, VoiceController } from '../../interfaces';
import { getVoiceErrorMessage } from '../../utils/voiceErrors';
import { useNotification } from '../useNotification';

/**
 * Read-aloud (TTS) for chat messages: one message speaks at a time; toggling the speaking one
 * stops it. Playback stops when `resetKey` changes (e.g. switching conversation).
 */
export function useMessageSpeech(voice: VoiceController, resetKey?: string): MessageSpeechControls {
  const notification = useNotification();
  const { speak, stopSpeaking, ttsSupported, status } = voice;
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);

  const stop = useCallback(() => {
    if (activeRef.current === null) return;
    activeRef.current = null;
    setSpeakingId(null);
    stopSpeaking();
  }, [stopSpeaking]);

  const toggle = useCallback(
    (id: string, text: string) => {
      if (activeRef.current === id) {
        stop();
        return;
      }
      activeRef.current = id;
      setSpeakingId(id);
      speak(text)
        .catch((reason: unknown) => {
          if (activeRef.current === id) {
            notification.error(getVoiceErrorMessage(reason, 'No se pudo reproducir la respuesta.'), {
              title: 'Lectura en voz alta',
            });
          }
        })
        .finally(() => {
          if (activeRef.current === id) {
            activeRef.current = null;
            setSpeakingId(null);
          }
        });
    },
    [notification, speak, stop],
  );

  useEffect(() => stop, [resetKey, stop]);

  return {
    enabled: ttsSupported,
    speakingId,
    // Recording owns the audio pipeline; reading aloud waits until it finishes.
    disabled: status === 'recording' || status === 'transcribing',
    onToggle: toggle,
  };
}
