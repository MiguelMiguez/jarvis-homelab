import type { Theme } from '../../types';

export interface ThemeToggleProps {
  theme: Theme;
  onToggle: () => void;
  /** Accessible labels describing the action (switch *to* that theme). */
  labels?: { toDark: string; toLight: string };
  size?: 'sm' | 'md';
  className?: string;
}
