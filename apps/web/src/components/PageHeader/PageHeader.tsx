import { cx } from '../../utils/classNames';
import type { PageHeaderProps } from './types';
import './PageHeader.css';

export const PageHeader = ({ title, description, icon: Icon, eyebrow, actions, className }: PageHeaderProps) => (
  <div className={cx('page-header', className)}>
    <div className="page-header__main">
      {Icon && (
        <span className="page-header__icon" aria-hidden="true">
          <Icon />
        </span>
      )}
      <div className="page-header__text">
        {eyebrow && <p className="page-header__eyebrow">{eyebrow}</p>}
        <h1 className="page-header__title">{title}</h1>
        {description && <p className="page-header__description">{description}</p>}
      </div>
    </div>
    {actions && <div className="page-header__actions">{actions}</div>}
  </div>
);
