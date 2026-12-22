import { useCallback, useState } from 'react';

export const POLLING_OPTIONS = [
  { value: '0', label: 'Pausado' },
  { value: '10000', label: '10 s' },
  { value: '30000', label: '30 s' },
  { value: '60000', label: '1 min' },
] as const;

export type PollingIntervalValue = (typeof POLLING_OPTIONS)[number]['value'];

const STORAGE_KEY = 'jarvis.dashboard.pollingMs';
const DEFAULT_VALUE: PollingIntervalValue = '30000';

function isIntervalValue(value: string | null): value is PollingIntervalValue {
  return POLLING_OPTIONS.some((option) => option.value === value);
}

function readStored(): PollingIntervalValue {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isIntervalValue(stored) ? stored : DEFAULT_VALUE;
  } catch {
    return DEFAULT_VALUE;
  }
}

/** Dashboard refresh interval, persisted per browser. '0' = manual refresh only. */
export function usePollingInterval() {
  const [value, setValueState] = useState<PollingIntervalValue>(readStored);

  const setValue = useCallback((next: PollingIntervalValue) => {
    setValueState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage disabled: keep for this session */
    }
  }, []);

  return { value, intervalMs: Number(value), setValue, options: POLLING_OPTIONS };
}
