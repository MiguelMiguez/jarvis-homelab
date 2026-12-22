import { cx } from '../../utils/classNames';
import type { KeyValueListProps } from './types';
import './KeyValueList.css';

/** Semantic description list (<dl>) for record details. */
export const KeyValueList = ({ items, columns = 2, dense = false, className }: KeyValueListProps) => (
  <dl className={cx('key-value-list', `key-value-list--cols-${columns}`, dense && 'key-value-list--dense', className)}>
    {items.map(({ id, label, value, mono, fullWidth }) => (
      <div key={id ?? label} className={cx('key-value-list__item', fullWidth && 'key-value-list__item--full')}>
        <dt className="key-value-list__label">{label}</dt>
        <dd className={cx('key-value-list__value', mono && 'key-value-list__value--mono')}>{value}</dd>
      </div>
    ))}
  </dl>
);
