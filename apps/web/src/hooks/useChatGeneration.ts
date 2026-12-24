import { useContext } from 'react';
import { ChatGenerationContext } from '../context/ChatGenerationContext';
import type { ChatGenerationContextValue } from '../interfaces';

/** App-level chat replies store (see context/ChatGenerationProvider). */
export function useChatGeneration(): ChatGenerationContextValue {
  const context = useContext(ChatGenerationContext);
  if (!context) throw new Error('useChatGeneration must be used inside <ChatGenerationProvider>');
  return context;
}
