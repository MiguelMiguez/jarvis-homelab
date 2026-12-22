import { createContext } from 'react';
import type { NotificationContextValue } from '../interfaces';

export const NotificationContext = createContext<NotificationContextValue | null>(null);
