import { useRef, type KeyboardEvent } from 'react';
import { cx } from '../../utils/classNames';
import { panelDomId, tabDomId } from './tabIds';
import type { TabPanelProps, TabsProps } from './types';
import './Tabs.css';

/** WAI-ARIA tabs with automatic activation (arrows, Home, End). */
export const Tabs = ({
  items,
  activeId,
  onChange,
  ariaLabel,
  idPrefix,
  variant = 'line',
  fullWidth = false,
  className,
}: TabsProps) => {
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const enabled = items.filter((item) => !item.disabled);

  const focusTab = (id: string) => {
    onChange(id);
    tabRefs.current.get(id)?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (enabled.length === 0) return;
    const index = enabled.findIndex((item) => item.id === activeId);
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (index + 1) % enabled.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + enabled.length) % enabled.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = enabled.length - 1;
    const target = next === null ? undefined : enabled[next];
    if (target) {
      event.preventDefault();
      focusTab(target.id);
    }
  };

  return (
    <div
      className={cx('tabs', `tabs--${variant}`, fullWidth && 'tabs--full-width', className)}
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
    >
      {items.map(({ id, label, icon: Icon, disabled, badge }) => {
        const selected = id === activeId;
        return (
          <button
            key={id}
            ref={(node) => {
              if (node) tabRefs.current.set(id, node);
              else tabRefs.current.delete(id);
            }}
            type="button"
            role="tab"
            id={tabDomId(idPrefix, id)}
            aria-selected={selected}
            aria-controls={panelDomId(idPrefix, id)}
            tabIndex={selected ? 0 : -1}
            disabled={disabled}
            className={cx('tabs__tab', selected && 'tabs__tab--active')}
            onClick={() => onChange(id)}
            onKeyDown={handleKeyDown}
          >
            {Icon && <Icon className="tabs__icon" aria-hidden="true" />}
            <span>{label}</span>
            {badge !== undefined && <span className="tabs__badge">{badge}</span>}
          </button>
        );
      })}
    </div>
  );
};

export const TabPanel = ({ idPrefix, tabId, activeId, children, keepMounted = false, className }: TabPanelProps) => {
  const active = tabId === activeId;
  if (!active && !keepMounted) return null;
  return (
    <div
      role="tabpanel"
      id={panelDomId(idPrefix, tabId)}
      aria-labelledby={tabDomId(idPrefix, tabId)}
      hidden={!active}
      tabIndex={0}
      className={cx('tab-panel', className)}
    >
      {children}
    </div>
  );
};
