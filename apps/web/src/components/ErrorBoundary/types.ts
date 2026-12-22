import type { ReactNode } from 'react';

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Rendered instead of the children after a render error. */
  fallback: (error: Error, reset: () => void) => ReactNode;
  /** Any change (e.g. the route path) clears the error and renders the children again. */
  resetKey?: string | number;
  onError?: (error: Error) => void;
}
