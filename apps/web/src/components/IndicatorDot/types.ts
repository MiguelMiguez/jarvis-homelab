export type IndicatorDotTone = 'danger' | 'warning' | 'accent' | 'success' | 'neutral';

export type IndicatorDotSize = 'sm' | 'md';

export interface IndicatorDotProps {
  tone?: IndicatorDotTone;
  size?: IndicatorDotSize;
  /**
   * Accessible text announced with the surrounding element (rendered as sr-only). Omit it when
   * the parent already carries the label (e.g. via aria-label): the dot is then decorative.
   */
  label?: string;
  /**
   * Changing this value replays a one-shot pulse (e.g. increment it when a new item arrives).
   * 0/undefined = no pulse. Disabled under prefers-reduced-motion.
   */
  pulseKey?: number;
  className?: string;
}

/** Declarative indicator config for components that render their own IndicatorDot. */
export type IndicatorConfig = Pick<IndicatorDotProps, 'tone' | 'label' | 'pulseKey'>;
