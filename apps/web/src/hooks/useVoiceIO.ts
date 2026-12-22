import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VoiceController, VoiceStatus } from '../interfaces';
import { getVoiceStatus, synthesizeSpeech, transcribeAudio } from '../services/voice.service';

const TARGET_SAMPLE_RATE = 16_000;

function encodePcm16Wav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function blobTo16kWavBase64(blob: Blob): Promise<string> {
  const arrayBuffer = await blob.arrayBuffer();
  const audioCtx = new AudioContext();
  try {
    const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    const targetLength = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, targetLength, TARGET_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    const wavBytes = encodePcm16Wav(rendered.getChannelData(0), TARGET_SAMPLE_RATE);
    return bytesToBase64(wavBytes);
  } finally {
    await audioCtx.close();
  }
}

/**
 * Push-to-talk STT + TTS controller backed by local Wyoming services (ADR-0008).
 * Queries GET /api/v1/voice/status on mount; disables controls cleanly if not configured.
 */
export function useVoiceIO(): VoiceController {
  const [status, setStatus] = useState<VoiceStatus>('unavailable');
  const [sttConfigured, setSttConfigured] = useState(false);
  const [ttsConfigured, setTtsConfigured] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  const browserSupportsMic =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  useEffect(() => {
    const controller = new AbortController();
    getVoiceStatus({ signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setSttConfigured(res.sttConfigured);
        setTtsConfigured(res.ttsConfigured);
        if (res.sttConfigured && browserSupportsMic) {
          setStatus('idle');
        } else {
          setStatus('unavailable');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('unavailable');
      });
    return () => controller.abort();
  }, [browserSupportsMic]);

  const stopSpeaking = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.src = '';
      audioElRef.current = null;
    }
    setStatus((current) => (current === 'speaking' ? 'idle' : current));
  }, []);

  const startRecording = useCallback(async () => {
    if (!sttConfigured || !browserSupportsMic) {
      throw new Error('STT local no disponible');
    }
    stopSpeaking();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    streamRef.current = stream;
    chunksRef.current = [];
    const recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    recorderRef.current = recorder;
    recorder.start();
    setStatus('recording');
  }, [browserSupportsMic, sttConfigured, stopSpeaking]);

  const stopRecording = useCallback(async (): Promise<string> => {
    const recorder = recorderRef.current;
    const stream = streamRef.current;
    if (!recorder) return '';

    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        resolve(new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' }));
      };
      recorder.stop();
    });
    stream?.getTracks().forEach((track) => track.stop());
    recorderRef.current = null;
    streamRef.current = null;

    setStatus('transcribing');
    try {
      const wavBase64 = await blobTo16kWavBase64(blob);
      const { text } = await transcribeAudio(wavBase64, 'es');
      setStatus('idle');
      return text;
    } catch (error) {
      setStatus('error');
      throw error;
    }
  }, []);

  const speak = useCallback(
    async (text: string) => {
      if (!ttsConfigured || !text.trim()) return;
      stopSpeaking();
      setStatus('speaking');
      try {
        const { audioBase64, mimeType } = await synthesizeSpeech(text.slice(0, 1000));
        const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
        audioElRef.current = audio;
        await new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve();
          audio.onerror = () => reject(new Error('No se pudo reproducir el audio'));
          void audio.play().catch(reject);
        });
        setStatus('idle');
      } catch (error) {
        setStatus('error');
        throw error;
      } finally {
        audioElRef.current = null;
      }
    },
    [stopSpeaking, ttsConfigured],
  );

  const supported = sttConfigured && browserSupportsMic;
  const unavailableReason = !browserSupportsMic
    ? 'Tu navegador no soporta grabación de audio sobre HTTPS'
    : !sttConfigured
      ? 'Voz local (Wyoming Whisper) no está configurada en el servidor'
      : undefined;

  return useMemo<VoiceController>(
    () => ({
      status,
      supported,
      unavailableReason,
      startRecording,
      stopRecording,
      speak,
      stopSpeaking,
    }),
    [speak, startRecording, status, stopRecording, stopSpeaking, supported, unavailableReason],
  );
}
