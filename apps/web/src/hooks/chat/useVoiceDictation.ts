import { useCallback, useEffect, useRef } from 'react';
import { MESSAGE_MAX_CHARS, type VoiceController } from '../../interfaces';
import { appendTranscript, formatRecordingLimit } from '../../utils/audio';
import { getVoiceErrorMessage } from '../../utils/voiceErrors';
import { useNotification } from '../useNotification';

const NOTIFY_TITLE = 'Entrada de voz';

/**
 * Push-to-talk dictation into the composer draft: toggle() starts recording, or stops it and
 * appends the transcript to the latest draft. Recording auto-stops (and transcribes) at
 * `voice.maxRecordingMs`. Failures are notified, never left as unhandled rejections.
 */
export function useVoiceDictation(
  voice: VoiceController,
  draft: string,
  onDraftChange: (value: string) => void,
  onTranscriptReady?: (transcript: string) => void,
) {
  const notification = useNotification();
  const { status, startRecording, stopRecording, maxRecordingMs } = voice;
  const draftRef = useRef(draft);
  const stoppingRef = useRef(false);
  const onTranscriptReadyRef = useRef(onTranscriptReady);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    onTranscriptReadyRef.current = onTranscriptReady;
  }, [onTranscriptReady]);

  const stop = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    try {
      const transcript = await stopRecording();
      if (!transcript) {
        notification.info('No se detectó voz en la grabación.', { title: NOTIFY_TITLE });
        return;
      }
      if (onTranscriptReadyRef.current) {
        onTranscriptReadyRef.current(transcript);
        return;
      }
      onDraftChange(appendTranscript(draftRef.current, transcript, MESSAGE_MAX_CHARS));
    } catch (reason) {
      notification.error(getVoiceErrorMessage(reason, 'No se pudo transcribir el audio.'), { title: NOTIFY_TITLE });
    } finally {
      stoppingRef.current = false;
    }
  }, [notification, onDraftChange, stopRecording]);

  const start = useCallback(async () => {
    try {
      await startRecording();
    } catch (reason) {
      notification.error(getVoiceErrorMessage(reason, 'No se pudo iniciar la grabación de audio.'), {
        title: NOTIFY_TITLE,
      });
    }
  }, [notification, startRecording]);

  const toggle = useCallback(() => {
    if (status === 'recording') void stop();
    else if (status !== 'transcribing') void start();
  }, [start, status, stop]);

  // Auto-stop at the limit (the API rejects longer audio); the transcript still reaches the draft.
  const stopRef = useRef(stop);
  useEffect(() => {
    stopRef.current = stop;
  }, [stop]);
  useEffect(() => {
    if (status !== 'recording') return undefined;
    const timer = setTimeout(() => {
      notification.info(`Se alcanzó el máximo de ${formatRecordingLimit(maxRecordingMs)}; transcribiendo…`, {
        title: NOTIFY_TITLE,
      });
      void stopRef.current();
    }, maxRecordingMs);
    return () => clearTimeout(timer);
  }, [maxRecordingMs, notification, status]);

  return { toggle };
}
