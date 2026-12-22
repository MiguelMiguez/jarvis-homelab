import { useContext } from 'react';
import { NotificationContext } from '../context/NotificationContext';
import type { NotificationContextValue } from '../interfaces';

export function useNotification(): NotificationContextValue {
  const context = useContext(NotificationContext);
  if (!context) throw new Error('useNotification must be used inside <NotificationProvider>');
  return context;
}
