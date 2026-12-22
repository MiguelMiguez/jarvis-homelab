import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NotificationToast } from '../components/NotificationToast';
import type { NotificationContextValue, NotificationItem, NotifyOptions } from '../interfaces';
import type { NotificationType } from '../types';
import { NotificationContext } from './NotificationContext';

const DEFAULT_DURATION_MS: Record<NotificationType, number> = {
  success: 4000,
  info: 5000,
  warning: 6000,
  error: 8000,
};

const MAX_VISIBLE = 5;

interface NotificationProviderProps {
  children: ReactNode;
}

/** Toast state + timers; rendering is delegated to the presentational NotificationToast. */
export const NotificationProvider = ({ children }: NotificationProviderProps) => {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.current.delete(id);
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback(
    (type: NotificationType, message: string, options: NotifyOptions = {}) => {
      const id = nextId.current++;
      setItems((current) => [...current, { id, type, message, title: options.title }].slice(-MAX_VISIBLE));
      const duration = options.durationMs ?? DEFAULT_DURATION_MS[type];
      if (duration > 0) timers.current.set(id, window.setTimeout(() => dismiss(id), duration));
      return id;
    },
    [dismiss],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const value = useMemo<NotificationContextValue>(
    () => ({
      notify,
      dismiss,
      success: (message, options) => notify('success', message, options),
      error: (message, options) => notify('error', message, options),
      warning: (message, options) => notify('warning', message, options),
      info: (message, options) => notify('info', message, options),
    }),
    [notify, dismiss],
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
      <NotificationToast items={items} onDismiss={dismiss} />
    </NotificationContext.Provider>
  );
};
