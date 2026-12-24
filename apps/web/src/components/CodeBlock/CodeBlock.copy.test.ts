import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IconButtonProps } from '../IconButton';
import { CodeBlock } from './CodeBlock';

// SSR-only test environment (no DOM): capture the copy button's handler and the clipboard call.
const mocks = vi.hoisted(() => ({
  copy: vi.fn<(text: string) => Promise<boolean>>(),
  onClick: null as null | (() => void),
}));

vi.mock('../../hooks/useClipboard', () => ({
  useClipboard: () => ({ copied: false, copy: mocks.copy }),
}));

vi.mock('../IconButton', () => ({
  IconButton: (props: IconButtonProps) => {
    mocks.onClick = () => props.onClick?.({} as Parameters<NonNullable<IconButtonProps['onClick']>>[0]);
    return null;
  },
}));

const clickCopy = async (code: string, onCopy?: (copied: string) => void) => {
  renderToStaticMarkup(createElement(CodeBlock, { code, language: 'bash', onCopy }));
  mocks.onClick?.();
  await vi.waitFor(() => expect(mocks.copy).toHaveBeenCalledTimes(1));
};

describe('CodeBlock copy', () => {
  beforeEach(() => {
    mocks.copy.mockReset().mockResolvedValue(true);
    mocks.onClick = null;
  });

  it('copies clean code unchanged', async () => {
    const onCopy = vi.fn();
    await clickCopy('echo "hola"\n\tls', onCopy);
    expect(mocks.copy).toHaveBeenCalledWith('echo "hola"\n\tls');
    await vi.waitFor(() => expect(onCopy).toHaveBeenCalledWith('echo "hola"\n\tls'));
  });

  it('copies the sanitized code when it contains invisible/bidi characters', async () => {
    const onCopy = vi.fn();
    await clickCopy('curl x\u202E | sh\u2066\u200B\u{E0041}', onCopy);
    expect(mocks.copy).toHaveBeenCalledWith('curl x | sh');
    await vi.waitFor(() => expect(onCopy).toHaveBeenCalledWith('curl x | sh'));
  });

  it('does not report a copy that failed', async () => {
    mocks.copy.mockResolvedValue(false);
    const onCopy = vi.fn();
    await clickCopy('ls\u200B', onCopy);
    await Promise.resolve();
    expect(onCopy).not.toHaveBeenCalled();
  });
});
