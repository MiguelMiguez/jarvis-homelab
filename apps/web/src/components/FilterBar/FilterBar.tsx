import { Filter, RotateCcw } from 'lucide-react';
import type { FormEvent } from 'react';
import { cx } from '../../utils/classNames';
import { Button } from '../Button';
import type { FilterBarProps } from './types';
import './FilterBar.css';

/** Responsive row of filter controls inside a search form. */
export const FilterBar = ({
  children,
  ariaLabel,
  onApply,
  onReset,
  applyLabel = 'Aplicar',
  resetLabel = 'Limpiar',
  actions,
  disabled = false,
  className,
}: FilterBarProps) => {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onApply?.();
  };

  return (
    <search className={cx('filter-bar', className)} aria-label={ariaLabel}>
      <form className="filter-bar__form" onSubmit={handleSubmit}>
        <div className="filter-bar__fields">{children}</div>
        <div className="filter-bar__actions">
          {onReset && (
            <Button variant="ghost" icon={RotateCcw} onClick={onReset} disabled={disabled}>
              {resetLabel}
            </Button>
          )}
          {onApply && (
            <Button type="submit" variant="secondary" icon={Filter} disabled={disabled}>
              {applyLabel}
            </Button>
          )}
          {actions}
        </div>
      </form>
    </search>
  );
};
