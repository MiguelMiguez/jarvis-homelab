import { Menu } from 'lucide-react';
import { cx } from '../../utils/classNames';
import type { HeaderProps } from './types';
import './Header.css';

export const Header = ({
  title,
  actions,
  onMenuToggle,
  menuLabel = 'Abrir navegación',
  menuExpanded,
  menuControls,
  className,
}: HeaderProps) => (
  <header className={cx('header', className)}>
    <div className="header__start">
      {onMenuToggle && (
        <button
          type="button"
          className="header__menu"
          onClick={onMenuToggle}
          aria-label={menuLabel}
          aria-expanded={menuExpanded}
          aria-controls={menuControls}
        >
          <Menu aria-hidden="true" />
        </button>
      )}
      {title && <div className="header__title">{title}</div>}
    </div>
    {actions && <div className="header__actions">{actions}</div>}
  </header>
);
