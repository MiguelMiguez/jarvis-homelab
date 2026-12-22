import { useMemo } from 'react';
import type { VoiceController } from '../interfaces';

const UNAVAILABLE_REASON = 'Próximamente';

const unavailable = (): Promise<never> => Promise.reject(new Error('Voice I/O is not implemented yet'));

/**
 * Placeholder for push-to-talk STT + TTS (ADR-0008). Returns an `unavailable` controller with the
 * final interface so Composer/MessageBubble wiring does not change when the backend lands.
 */
export function useVoiceIO(): VoiceController {
  return useMemo<VoiceController>(
    () => ({
      status: 'unavailable',
      supported: false,
      unavailableReason: UNAVAILABLE_REASON,
      startRecording: unavailable,
      stopRecording: unavailable,
      speak: unavailable,
      stopSpeaking: () => undefined,
    }),
    [],
  );
}
