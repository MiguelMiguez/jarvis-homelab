import { ArrowLeft } from 'lucide-react';
import { cx } from '../../utils/classNames';
import { Button } from '../Button';
import { IconButton } from '../IconButton';
import { StatusBadge } from '../StatusBadge';
import type { PageHeaderAction, PageHeaderProps } from './types';
import './PageHeader.css';

const renderAction = (action: PageHeaderAction, buttonSize: 'sm' | 'md') => {
  const collapsible = action.collapsible === true && action.icon !== undefined;
  return [
    <Button
      key={`${action.id}-full`}
      variant={action.variant ?? 'outline'}
      size={buttonSize}
      icon={action.icon}
      className={cx(collapsible && 'page-header__action--wide')}
      onClick={action.onClick}
      disabled={action.disabled}
    >
      {action.label}
    </Button>,
    collapsible && action.icon ? (
      <IconButton
        key={`${action.id}-compact`}
        icon={action.icon}
        label={action.label}
        variant="subtle"
        className="page-header__action--compact"
        onClick={action.onClick}
        disabled={action.disabled}
      />
    ) : null,
  ];
};

export const PageHeader = ({
  title,
  description,
  icon: Icon,
  eyebrow,
  badges,
  back,
  actionItems,
  actions,
  size = 'page',
  className,
}: PageHeaderProps) => {
  const hasActions = Boolean(actions) || (actionItems !== undefined && actionItems.length > 0);
  const buttonSize = size === 'compact' ? 'sm' : 'md';

  return (
    <div className={cx('page-header', `page-header--${size}`, className)}>
      <div className="page-header__main">
        {back && (
          <IconButton
            icon={ArrowLeft}
            label={back.label}
            className={cx(back.compactOnly && 'page-header__back--compact')}
            onClick={back.onClick}
          />
        )}
        {Icon && (
          <span className="page-header__icon" aria-hidden="true">
            <Icon />
          </span>
        )}
        <div className="page-header__text">
          {eyebrow && <p className="page-header__eyebrow">{eyebrow}</p>}
          <h1 className="page-header__title">{title}</h1>
          {description && <p className="page-header__description">{description}</p>}
          {badges && badges.length > 0 && (
            <div className="page-header__badges">
              {badges.map(({ id, ...badge }) => (
                <StatusBadge key={id} {...badge} />
              ))}
            </div>
          )}
        </div>
      </div>
      {hasActions && (
        <div className="page-header__actions">
          {actionItems?.map((action) => renderAction(action, buttonSize))}
          {actions}
        </div>
      )}
    </div>
  );
};
