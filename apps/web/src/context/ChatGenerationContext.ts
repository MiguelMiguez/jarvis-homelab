import { createContext } from 'react';
import type { ChatGenerationContextValue } from '../interfaces';

export const ChatGenerationContext = createContext<ChatGenerationContextValue | null>(null);
