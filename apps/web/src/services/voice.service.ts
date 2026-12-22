import { api } from './api';

export interface VoiceStatus {
  sttConfigured: boolean;
  ttsConfigured: boolean;
}

export function getVoiceStatus(options: { signal?: AbortSignal } = {}): Promise<VoiceStatus> {
  return api.get<VoiceStatus>('/voice/status', options);
}

export function transcribeAudio(audioBase64: string, language = 'es'): Promise<{ text: string }> {
  return api.post<{ text: string }>('/voice/transcribe', { audioBase64, language });
}

export function synthesizeSpeech(text: string): Promise<{ audioBase64: string; mimeType: string }> {
  return api.post<{ audioBase64: string; mimeType: string }>('/voice/synthesize', { text });
}
