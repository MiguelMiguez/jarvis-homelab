/**
 * Voice I/O contract (push-to-talk STT + TTS playback, ADR-0008). Not implemented yet: the
 * backend `voice` module does not exist. useVoiceIO() returns an `unavailable` controller so the
 * UI can render the controls disabled and wire them later without changing components.
 */

export type VoiceStatus = 'unavailable' | 'idle' | 'recording' | 'transcribing' | 'speaking' | 'error';

export interface VoiceController {
  status: VoiceStatus;
  /** False until the backend voice module and MediaRecorder support are in place. */
  supported: boolean;
  /** Human-readable reason when not supported (tooltip text). */
  unavailableReason?: string;
  startRecording: () => Promise<void>;
  /** Resolves with the transcript. */
  stopRecording: () => Promise<string>;
  speak: (text: string) => Promise<void>;
  stopSpeaking: () => void;
}
