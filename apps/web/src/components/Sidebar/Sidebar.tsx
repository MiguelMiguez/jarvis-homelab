import { NavLink } from 'react-router-dom';
import { cx } from '../../utils/classNames';
import { IndicatorDot } from '../IndicatorDot';
import type { SidebarProps } from './types';
import './Sidebar.css';

export const Sidebar = ({
  sections,
  brand,
  footer,
  onNavigate,
  ariaLabel = 'Navegación principal',
  className,
}: SidebarProps) => {
  const BrandIcon = brand.icon;

  return (
    <div className={cx('sidebar', className)}>
      <div className="sidebar__brand">
        {BrandIcon && (
          <span className="sidebar__brand-icon" aria-hidden="true">
            <BrandIcon />
          </span>
        )}
        <div className="sidebar__brand-text">
          <span className="sidebar__brand-title">{brand.title}</span>
          {brand.subtitle && <span className="sidebar__brand-subtitle">{brand.subtitle}</span>}
        </div>
      </div>

      <nav className="sidebar__nav" aria-label={ariaLabel}>
        {sections.map((section) => {
          const headingId = `sidebar-section-${section.id}`;
          return (
            <div key={section.id} className="sidebar__section">
              {section.label && (
                <p id={headingId} className="sidebar__section-label">
                  {section.label}
                </p>
              )}
              <ul className="sidebar__list" aria-labelledby={section.label ? headingId : undefined}>
                {section.items.map(({ id, label, path, icon: Icon, end, badge, indicator }) => (
                  <li key={id}>
                    <NavLink
                      to={path}
                      end={end}
                      onClick={onNavigate}
                      className={({ isActive }) => cx('sidebar__link', isActive && 'sidebar__link--active')}
                    >
                      <span className="sidebar__link-icon-wrap">
                        <Icon className="sidebar__link-icon" aria-hidden="true" />
                        {indicator && <IndicatorDot {...indicator} className="sidebar__link-indicator" />}
                      </span>
                      <span className="sidebar__link-label">{label}</span>
                      {badge !== undefined && <span className="sidebar__link-badge">{badge}</span>}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>

      {footer && <div className="sidebar__footer">{footer}</div>}
    </div>
  );
};
