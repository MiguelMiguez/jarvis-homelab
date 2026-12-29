import { useCallback, useEffect, useRef, useState } from 'react';
import { createConversation } from '../../services/chat.service';
import { formatRecordingLimit } from '../../utils/audio';
import { getErrorMessage } from '../../utils/errors';
import { markdownToPlainText } from '../../utils/markdown';
import { getVoiceErrorMessage } from '../../utils/voiceErrors';
import { useChatAgents } from '../chat/useChatAgents';
import { useChatModels } from '../chat/useChatModels';
import { useChatThread } from '../chat/useChatThread';
import { useNotification } from '../useNotification';
import { useVoiceIO } from '../useVoiceIO';

const NOTIFY_TITLE = 'Charla por voz';

/**
 * Orchestrates a full-screen voice conversation on `/voice` without navigating to `/chat/:id`.
 * Workflow: user taps mic to speak -> taps again to mute and send -> local Whisper transcribes ->
 * streaming chat replies -> local Piper TTS speaks the answer calmly when ready.
 */
export function useVoiceConversation() {
  const notification = useNotification();
  const voice = useVoiceIO();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [lastTranscript, setLastTranscript] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const thread = useChatThread(conversationId ?? undefined);
  const agents = useChatAgents();
  const models = useChatModels('standard');

  const conversationIdRef = useRef<string | null>(conversationId);
  const stoppingRef = useRef(false);
  const wasStreamingRef = useRef(false);
  const lastSpokenIdRef = useRef<string | null>(null);

  useEffect(() => {
    conversationIdRef.current = conversationId;
  }, [conversationId]);

  const { send, adopt, cancel: cancelGeneration, isStreaming, messages, pending } = thread;
  const { status: voiceStatus, startRecording, stopRecording, cancelRecording, unlockAudio, speak, stopSpeaking, maxRecordingMs, ttsSupported } = voice;
  const { provider, model } = models;
  const { agentId } = agents;

  const busy = creating || isStreaming;

  // 1-second timer while the microphone is open.
  useEffect(() => {
    if (voiceStatus !== 'recording') {
      return undefined;
    }
    const startedAt = Date.now();
    const resetTimer = window.setTimeout(() => setRecordingSeconds(0), 0);
    const interval = window.setInterval(() => {
      setRecordingSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => {
      window.clearTimeout(resetTimer);
      window.clearInterval(interval);
    };
  }, [voiceStatus]);

  const sendTranscript = useCallback(
    async (transcript: string) => {
      const content = transcript.trim();
      if (!content) return;
      setLastTranscript(content);
      setLocalError(null);

      let targetId = conversationIdRef.current;
      if (!targetId) {
        setCreating(true);
        try {
          const created = await createConversation({ sensitivity: 'standard' });
          adopt(created);
          conversationIdRef.current = created.id;
          setConversationId(created.id);
          targetId = created.id;
        } catch (reason) {
          const message = getErrorMessage(reason, { fallback: 'No se pudo iniciar la charla.' });
          setLocalError(message);
          notification.error(message, { title: NOTIFY_TITLE });
          return;
        } finally {
          setCreating(false);
        }
      }

      await send(targetId, content, { provider, model, agentId });
    },
    [adopt, agentId, model, notification, provider, send],
  );

  const finishRecordingAndSend = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    try {
      const transcript = await stopRecording();
      if (!transcript) {
        notification.info('No se detectó voz en la grabación.', { title: NOTIFY_TITLE });
        return;
      }
      await sendTranscript(transcript);
    } catch (reason) {
      const message = getVoiceErrorMessage(reason, 'No se pudo transcribir el audio.');
      setLocalError(message);
      notification.error(message, { title: NOTIFY_TITLE });
    } finally {
      stoppingRef.current = false;
    }
  }, [notification, sendTranscript, stopRecording]);

  const startListening = useCallback(async () => {
    setLocalError(null);
    if (voiceStatus === 'speaking') {
      stopSpeaking();
    }
    if (isStreaming) {
      cancelGeneration();
    }
    try {
      await startRecording();
    } catch (reason) {
      const message = getVoiceErrorMessage(reason, 'No se pudo activar el micrófono.');
      setLocalError(message);
      notification.error(message, { title: NOTIFY_TITLE });
    }
  }, [cancelGeneration, isStreaming, notification, startRecording, stopSpeaking, voiceStatus]);

  const toggleMicrophone = useCallback(() => {
    // Unlock the reusable audio player synchronously inside the click gesture so TTS autoplay works.
    unlockAudio();
    if (voiceStatus === 'recording') {
      void finishRecordingAndSend();
    } else if (voiceStatus !== 'transcribing') {
      void startListening();
    }
  }, [finishRecordingAndSend, startListening, unlockAudio, voiceStatus]);

  const cancelMicrophone = useCallback(() => {
    cancelRecording();
    setRecordingSeconds(0);
  }, [cancelRecording]);

  const stopResponse = useCallback(() => {
    if (voiceStatus === 'speaking') stopSpeaking();
    if (isStreaming) cancelGeneration();
  }, [cancelGeneration, isStreaming, stopSpeaking, voiceStatus]);

  const toggleAutoSpeak = useCallback(() => {
    setAutoSpeak((prev) => {
      const next = !prev;
      if (!next && voiceStatus === 'speaking') stopSpeaking();
      return next;
    });
  }, [stopSpeaking, voiceStatus]);

  const resetSession = useCallback(() => {
    if (voiceStatus === 'recording') cancelRecording();
    if (voiceStatus === 'speaking') stopSpeaking();
    if (isStreaming) cancelGeneration();
    conversationIdRef.current = null;
    lastSpokenIdRef.current = null;
    setConversationId(null);
    setRecordingSeconds(0);
    setLastTranscript(null);
    setLocalError(null);
  }, [cancelGeneration, cancelRecording, isStreaming, stopSpeaking, voiceStatus]);

  // Auto-stop at the server payload limit so recording never fails silently.
  const finishRef = useRef(finishRecordingAndSend);
  useEffect(() => {
    finishRef.current = finishRecordingAndSend;
  }, [finishRecordingAndSend]);

  useEffect(() => {
    if (voiceStatus !== 'recording') return undefined;
    const timer = window.setTimeout(() => {
      notification.info(`Se alcanzó el límite de ${formatRecordingLimit(maxRecordingMs)}; enviando audio…`, {
        title: NOTIFY_TITLE,
      });
      void finishRef.current();
    }, maxRecordingMs);
    return () => window.clearTimeout(timer);
  }, [maxRecordingMs, notification, voiceStatus]);

  // Auto-speak the latest completed assistant message once streaming finishes.
  useEffect(() => {
    const justFinished = wasStreamingRef.current && !isStreaming;
    wasStreamingRef.current = isStreaming;
    if (!justFinished || !autoSpeak || !ttsSupported) return;

    const lastAssistant = [...messages]
      .reverse()
      .find((m) => m.role === 'assistant' && m.status === 'complete' && m.content.trim().length > 0);
    if (!lastAssistant || lastSpokenIdRef.current === lastAssistant.id) return;

    lastSpokenIdRef.current = lastAssistant.id;
    const spokenText = markdownToPlainText(lastAssistant.content);
    if (!spokenText) return;

    speak(spokenText).catch((reason: unknown) => {
      const message = getVoiceErrorMessage(reason, 'No se pudo reproducir la respuesta.');
      setLocalError(message);
      notification.error(message, { title: NOTIFY_TITLE });
    });
  }, [autoSpeak, isStreaming, messages, notification, speak, ttsSupported]);

  // Latest visible assistant reply text for live subtitles.
  const latestAssistantMessage = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant' && m.content.trim().length > 0);
  const liveCaption =
    pending?.content?.trim() ||
    latestAssistantMessage?.content?.trim() ||
    null;

  return {
    voice,
    thread,
    agents,
    conversationId,
    busy,
    autoSpeak,
    recordingSeconds,
    lastTranscript,
    liveCaption,
    localError,
    toggleMicrophone,
    cancelMicrophone,
    stopResponse,
    toggleAutoSpeak,
    resetSession,
  };
}
