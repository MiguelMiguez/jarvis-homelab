/**
 * Voice I/O contract (push-to-talk STT + TTS playback, ADR-0008), backed by the API `voice`
 * module (Wyoming faster-whisper + Wyoming Piper). STT and TTS are configured independently.
 */

/** API: GET /voice/status — which local voice services the server has configured. */
export interface VoiceCapabilities {
  sttConfigured: boolean;
  ttsConfigured: boolean;
  wakeWordConfigured?: boolean;
  satelliteConfigured?: boolean;
  visionConfigured?: boolean;
}

/** API: POST /voice/transcribe body (WAV PCM 16-bit mono, base64). */
export interface TranscribeAudioRequest {
  audioBase64: string;
  language?: string;
}

/** API: POST /voice/transcribe response. */
export interface TranscriptionResult {
  text: string;
}

/** API: POST /voice/synthesize body. */
export interface SynthesizeSpeechRequest {
  text: string;
}

/** API: POST /voice/synthesize response. */
export interface SpeechSynthesisResult {
  audioBase64: string;
  mimeType: string;
}

/**
 * Controller state (client side). `unavailable` only when neither STT nor TTS can be used;
 * `error` lasts until the next action (start recording / speak), which resets it.
 */
export type VoiceStatus = 'unavailable' | 'idle' | 'recording' | 'transcribing' | 'speaking' | 'error';

export interface VoiceController {
  status: VoiceStatus;
  /** Speech-to-text usable: server STT configured AND the browser can record (MediaRecorder over HTTPS). */
  sttSupported: boolean;
  /** Text-to-speech usable: server TTS configured (playback uses a plain <audio> element). */
  ttsSupported: boolean;
  /** Human-readable reason when STT is not supported (tooltip text). */
  sttUnavailableReason?: string;
  /** Recording auto-stops after this many milliseconds (API payload limit). */
  maxRecordingMs: number;
  /** Rejects with a user-facing (Spanish) Error when the microphone cannot be opened. */
  startRecording: () => Promise<void>;
  /** Stops capture, releases the microphone and resolves with the transcript. */
  stopRecording: () => Promise<string>;
  /** Cancels active recording and releases the microphone without transcribing. */
  cancelRecording: () => void;
  /** Unlocks the reusable audio element inside a user gesture so later TTS autoplay succeeds. */
  unlockAudio: () => void;
  /** Resolves when playback ends or is stopped; rejects with a user-facing Error. */
  speak: (text: string) => Promise<void>;
  stopSpeaking: () => void;
}

/** Read-aloud state for a message list (one message speaks at a time). */
export interface MessageSpeechControls {
  /** TTS available: show the read-aloud action on assistant messages. */
  enabled: boolean;
  /** Message currently being synthesized/played. */
  speakingId: string | null;
  /** Temporarily unavailable (e.g. while recording); the speaking message can still be stopped. */
  disabled: boolean;
  /** Starts reading `text` for message `id`, or stops it if it is the one speaking. */
  onToggle: (id: string, text: string) => void;
}
