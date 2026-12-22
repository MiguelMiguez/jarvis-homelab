import type { NotificationType } from '../types';

export interface NotificationItem {
  id: number;
  type: NotificationType;
  message: string;
  title?: string;
}

export interface NotifyOptions {
  title?: string;
  /** Milliseconds before auto-dismiss; 0 keeps it until closed. */
  durationMs?: number;
}

export interface NotificationContextValue {
  notify: (type: NotificationType, message: string, options?: NotifyOptions) => number;
  success: (message: string, options?: NotifyOptions) => number;
  error: (message: string, options?: NotifyOptions) => number;
  warning: (message: string, options?: NotifyOptions) => number;
  info: (message: string, options?: NotifyOptions) => number;
  dismiss: (id: number) => void;
}
