/** Shared primitive unions used across components, hooks and services. */

export type Theme = 'dark' | 'light';

export type Size = 'sm' | 'md' | 'lg';

/** Semantic status palette shared by badges, progress, gauges and stat cards. */
export type StatusVariant = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'accent';

export type NotificationType = 'success' | 'error' | 'warning' | 'info';

export type TrendDirection = 'up' | 'down' | 'flat';

/** Whether a trend is good or bad news; decoupled from direction (CPU up = bad, uptime up = good). */
export type TrendSentiment = 'positive' | 'negative' | 'neutral';
