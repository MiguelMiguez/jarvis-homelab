import type {
  SpeechSynthesisResult,
  SynthesizeSpeechRequest,
  TranscribeAudioRequest,
  TranscriptionResult,
  VoiceCapabilities,
} from '../interfaces';
import { api } from './api';

interface SignalOption {
  signal?: AbortSignal;
}

export function getVoiceCapabilities(options: SignalOption = {}): Promise<VoiceCapabilities> {
  return api.get<VoiceCapabilities>('/voice/status', options);
}

export function transcribeAudio(audioBase64: string, language = 'es'): Promise<TranscriptionResult> {
  const body: TranscribeAudioRequest = { audioBase64, language };
  return api.post<TranscriptionResult>('/voice/transcribe', body);
}

export function synthesizeSpeech(text: string): Promise<SpeechSynthesisResult> {
  const body: SynthesizeSpeechRequest = { text };
  return api.post<SpeechSynthesisResult>('/voice/synthesize', body);
}
