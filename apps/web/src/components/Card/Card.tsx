import { useId } from 'react';
import { cx } from '../../utils/classNames';
import type { CardProps } from './types';
import './Card.css';

export const Card = ({
  title,
  subtitle,
  actions,
  footer,
  children,
  variant = 'default',
  padding = 'md',
  as: Element = 'section',
  headingLevel = 3,
  className,
}: CardProps) => {
  const titleId = useId();
  const Heading = `h${headingLevel}` as const;
  const hasHeader = Boolean(title || subtitle || actions);

  return (
    <Element
      className={cx('card', `card--${variant}`, `card--padding-${padding}`, className)}
      aria-labelledby={title && Element !== 'div' ? titleId : undefined}
    >
      {hasHeader && (
        <header className="card__header">
          <div className="card__heading">
            {title && (
              <Heading id={titleId} className="card__title">
                {title}
              </Heading>
            )}
            {subtitle && <p className="card__subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="card__actions">{actions}</div>}
        </header>
      )}
      {children !== undefined && <div className="card__body">{children}</div>}
      {footer && <footer className="card__footer">{footer}</footer>}
    </Element>
  );
};
