import { useEffect } from 'react';
import { cx } from '../../utils/classNames';
import type { LayoutProps } from './types';
import './Layout.css';

const MAIN_CONTENT_ID = 'main-content';

/**
 * App shell: sidebar + header + scrollable content. Purely structural; the responsive switch
 * (sticky sidebar vs. off-canvas drawer) is driven by tokens overridden in index.css media queries.
 */
export const Layout = ({
  sidebar,
  header,
  children,
  sidebarOpen = false,
  onSidebarClose,
  sidebarId = 'app-sidebar',
  skipLinkLabel = 'Saltar al contenido',
  closeSidebarLabel = 'Cerrar navegación',
  className,
}: LayoutProps) => {
  useEffect(() => {
    if (!sidebarOpen || !onSidebarClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onSidebarClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen, onSidebarClose]);

  return (
    <div className={cx('layout', sidebarOpen && 'layout--sidebar-open', className)}>
      <a className="layout__skip-link" href={`#${MAIN_CONTENT_ID}`}>
        {skipLinkLabel}
      </a>
      <aside id={sidebarId} className="layout__sidebar">
        {sidebar}
      </aside>
      {sidebarOpen && onSidebarClose && (
        <button
          type="button"
          className="layout__backdrop"
          aria-label={closeSidebarLabel}
          tabIndex={-1}
          onClick={onSidebarClose}
        />
      )}
      <div className="layout__main">
        {header}
        <main id={MAIN_CONTENT_ID} className="layout__content" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
};
