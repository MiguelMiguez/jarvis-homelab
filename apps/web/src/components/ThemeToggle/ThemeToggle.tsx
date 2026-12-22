import { Moon, Sun } from 'lucide-react';
import { cx } from '../../utils/classNames';
import { IconButton } from '../IconButton';
import type { ThemeToggleProps } from './types';
import './ThemeToggle.css';

const DEFAULT_LABELS = { toDark: 'Cambiar a tema oscuro', toLight: 'Cambiar a tema claro' };

export const ThemeToggle = ({ theme, onToggle, labels = DEFAULT_LABELS, size = 'md', className }: ThemeToggleProps) => {
  const isDark = theme === 'dark';
  return (
    <IconButton
      icon={isDark ? Sun : Moon}
      label={isDark ? labels.toLight : labels.toDark}
      variant="subtle"
      size={size}
      onClick={onToggle}
      className={cx('theme-toggle', className)}
    />
  );
};
