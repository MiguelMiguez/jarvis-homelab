import { useCallback, useEffect, useRef, useState } from 'react';
import { countNewApprovals, formatTitleWithCount, newApprovalsMessage } from '../../utils/approvalAlert';
import { installAudioUnlock, playNotificationChime } from '../../utils/notificationSound';
import { useNotification } from '../useNotification';

const SOUND_MUTED_KEY = 'jarvis.approvals.soundMuted';

function readSoundEnabled(): boolean {
  try {
    return window.localStorage.getItem(SOUND_MUTED_KEY) !== '1';
  } catch {
    return true;
  }
}

interface TrackedCount {
  count: number | null;
  /** Increments each time new approvals arrive (drives the dot pulse). */
  pulseKey: number;
  /** Approvals added in the last increase. */
  added: number;
}

export interface ApprovalAlertState {
  /** True while there is at least one pending approval. */
  hasPending: boolean;
  /** 0 until the first new approval arrives; replays the indicator pulse when it changes. */
  pulseKey: number;
  soundEnabled: boolean;
  toggleSound: () => void;
}

/**
 * Reacts to increases of the pending approvals count (not on first load, not on decreases):
 * plays a synthesized chime (unless muted), shows an info toast and keeps a "(n)" prefix in the
 * document title. Pass the value returned by `usePendingApprovalsCount`.
 */
export function useApprovalAlert(count: number | null): ApprovalAlertState {
  const notification = useNotification();
  const [soundEnabled, setSoundEnabled] = useState(readSoundEnabled);
  const [tracked, setTracked] = useState<TrackedCount>({ count, pulseKey: 0, added: 0 });
  const handledPulse = useRef(0);

  // Derive the increase during render (no setState-in-effect); side effects run below.
  if (tracked.count !== count) {
    const added = countNewApprovals(tracked.count, count);
    setTracked({ count, pulseKey: added > 0 ? tracked.pulseKey + 1 : tracked.pulseKey, added });
  }

  useEffect(() => {
    installAudioUnlock();
  }, []);

  useEffect(() => {
    if (tracked.pulseKey === 0 || tracked.pulseKey === handledPulse.current) return;
    handledPulse.current = tracked.pulseKey;
    if (soundEnabled) void playNotificationChime();
    notification.info(newApprovalsMessage(tracked.added), { title: 'Aprobaciones' });
  }, [tracked.pulseKey, tracked.added, soundEnabled, notification]);

  useEffect(() => {
    document.title = formatTitleWithCount(document.title, count);
  }, [count]);

  useEffect(
    () => () => {
      document.title = formatTitleWithCount(document.title, null);
    },
    [],
  );

  const toggleSound = useCallback(() => {
    setSoundEnabled((enabled) => {
      const next = !enabled;
      try {
        window.localStorage.setItem(SOUND_MUTED_KEY, next ? '0' : '1');
      } catch {
        /* storage disabled: keep for this session */
      }
      return next;
    });
  }, []);

  return { hasPending: (count ?? 0) > 0, pulseKey: tracked.pulseKey, soundEnabled, toggleSound };
}
