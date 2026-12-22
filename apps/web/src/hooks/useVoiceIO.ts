import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VOICE_LIMITS } from '../config/limits';
import type { VoiceController, VoiceStatus } from '../interfaces';
import { getVoiceCapabilities, synthesizeSpeech, transcribeAudio } from '../services/voice.service';
import { recordingToWavBase64, VoiceError } from '../utils/audio';

function browserCanRecord(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

/** Maps getUserMedia / MediaRecorder failures to a user-facing Spanish VoiceError. */
function microphoneError(cause: unknown): VoiceError {
  const name = cause instanceof DOMException || cause instanceof Error ? cause.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new VoiceError('Permiso de micrófono denegado. Habilitalo en la configuración del navegador.', { cause });
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new VoiceError('No se encontró ningún micrófono.', { cause });
    case 'NotReadableError':
    case 'AbortError':
      return new VoiceError('El micrófono está en uso por otra aplicación o no responde.', { cause });
    default:
      return new VoiceError('No se pudo iniciar la grabación de audio.', { cause });
  }
}

function releaseStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Push-to-talk STT + TTS controller backed by local Wyoming services (ADR-0008).
 * Queries GET /api/v1/voice/status on mount; STT and TTS are exposed (and disabled) independently.
 * The microphone and any playback are released on unmount.
 */
export function useVoiceIO(): VoiceController {
  const [status, setStatus] = useState<VoiceStatus>('unavailable');
  const [sttConfigured, setSttConfigured] = useState(false);
  const [ttsConfigured, setTtsConfigured] = useState(false);
  const [canRecord] = useState(browserCanRecord);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const limitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** Resolves the in-flight speak() promise when playback is stopped from outside. */
  const finishPlaybackRef = useRef<(() => void) | null>(null);
  /** Incremented on every speak/stop: stale synthesis results are discarded. */
  const speakSeqRef = useRef(0);

  /** getUserMedia in flight (double clicks must not open two streams). */
  const startingRef = useRef(false);
  const mountedRef = useRef(true);

  const sttSupported = sttConfigured && canRecord;
  const ttsSupported = ttsConfigured;

  useEffect(() => {
    const controller = new AbortController();
    getVoiceCapabilities({ signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setSttConfigured(res.sttConfigured);
        setTtsConfigured(res.ttsConfigured);
        setStatus((res.sttConfigured && canRecord) || res.ttsConfigured ? 'idle' : 'unavailable');
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('unavailable');
      });
    return () => controller.abort();
  }, [canRecord]);

  const clearLimitTimer = useCallback(() => {
    if (limitTimerRef.current !== null) {
      clearTimeout(limitTimerRef.current);
      limitTimerRef.current = null;
    }
  }, []);

  const releaseAudio = useCallback(() => {
    speakSeqRef.current += 1;
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audioRef.current = null;
    }
    finishPlaybackRef.current?.();
    finishPlaybackRef.current = null;
  }, []);

  const stopSpeaking = useCallback(() => {
    releaseAudio();
    setStatus((current) => (current === 'speaking' ? 'idle' : current));
  }, [releaseAudio]);

  // Unmount: release the microphone and stop any playback.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearLimitTimer();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      recorderRef.current = null;
      releaseStream(streamRef.current);
      streamRef.current = null;
      releaseAudio();
    };
  }, [clearLimitTimer, releaseAudio]);

  const startRecording = useCallback(async () => {
    if (!sttSupported) {
      throw new VoiceError('La entrada de voz no está disponible.');
    }
    if (recorderRef.current || startingRef.current) return; // already recording / opening the mic
    releaseAudio();

    let stream: MediaStream;
    startingRef.current = true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (cause) {
      setStatus('error');
      throw microphoneError(cause);
    } finally {
      startingRef.current = false;
    }
    if (!mountedRef.current) {
      releaseStream(stream);
      return;
    }

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.start();
    } catch (cause) {
      releaseStream(stream);
      setStatus('error');
      throw microphoneError(cause);
    }

    streamRef.current = stream;
    recorderRef.current = recorder;
    // Hard cap: stop capturing at the limit even if the consumer never calls stopRecording; the
    // captured chunks are kept so stopRecording() still transcribes them.
    clearLimitTimer();
    limitTimerRef.current = setTimeout(() => {
      limitTimerRef.current = null;
      if (recorder.state !== 'inactive') recorder.stop();
      releaseStream(stream);
    }, VOICE_LIMITS.maxRecordingMs);
    setStatus('recording'); // also clears a previous 'error'
  }, [clearLimitTimer, releaseAudio, sttSupported]);

  const stopRecording = useCallback(async (): Promise<string> => {
    const recorder = recorderRef.current;
    if (!recorder) return '';
    recorderRef.current = null;
    clearLimitTimer();

    const mimeType = recorder.mimeType || 'audio/webm';
    if (recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        recorder.addEventListener('stop', () => resolve(), { once: true });
        recorder.stop();
      });
    }
    releaseStream(streamRef.current);
    streamRef.current = null;

    const blob = new Blob(chunksRef.current, { type: mimeType });
    chunksRef.current = [];
    setStatus('transcribing');
    try {
      const wavBase64 = await recordingToWavBase64(blob);
      const { text } = await transcribeAudio(wavBase64, VOICE_LIMITS.language);
      setStatus('idle');
      return text.trim();
    } catch (error) {
      setStatus('error');
      throw error;
    }
  }, [clearLimitTimer]);

  const speak = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!ttsSupported || !trimmed) return;
      if (recorderRef.current) throw new VoiceError('No se puede reproducir audio mientras grabás.');
      releaseAudio();
      const seq = speakSeqRef.current;
      setStatus('speaking'); // also clears a previous 'error'
      try {
        const { audioBase64, mimeType } = await synthesizeSpeech(trimmed.slice(0, VOICE_LIMITS.synthesizeMaxChars));
        if (seq !== speakSeqRef.current) return; // stopped or superseded while synthesizing
        const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
        audioRef.current = audio;
        await new Promise<void>((resolve, reject) => {
          finishPlaybackRef.current = resolve;
          audio.onended = () => resolve();
          audio.onerror = () => reject(new VoiceError('No se pudo reproducir el audio.'));
          audio.play().catch((cause: unknown) =>
            reject(new VoiceError('El navegador bloqueó la reproducción del audio.', { cause })),
          );
        });
        if (seq === speakSeqRef.current) {
          audioRef.current = null;
          finishPlaybackRef.current = null;
          setStatus('idle');
        }
      } catch (error) {
        if (seq === speakSeqRef.current) {
          releaseAudio();
          setStatus('error');
          throw error;
        }
      }
    },
    [releaseAudio, ttsSupported],
  );

  const sttUnavailableReason = !canRecord
    ? 'Tu navegador no soporta grabación de audio sobre HTTPS'
    : !sttConfigured
      ? 'Voz local (Wyoming Whisper) no está configurada en el servidor'
      : undefined;

  return useMemo<VoiceController>(
    () => ({
      status,
      sttSupported,
      ttsSupported,
      sttUnavailableReason,
      maxRecordingMs: VOICE_LIMITS.maxRecordingMs,
      startRecording,
      stopRecording,
      speak,
      stopSpeaking,
    }),
    [status, speak, startRecording, stopRecording, stopSpeaking, sttSupported, sttUnavailableReason, ttsSupported],
  );
}
