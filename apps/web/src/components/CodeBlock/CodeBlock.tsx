import { AlertTriangle, Check, Copy } from 'lucide-react';
import { useClipboard } from '../../hooks/useClipboard';
import type { InvisibleCharsReport } from '../../interfaces';
import { cx } from '../../utils/classNames';
import {
  findInvisibleChars,
  INVISIBLE_CHAR_KIND_LABEL,
  segmentInvisibleChars,
  stripInvisibleChars,
} from '../../utils/invisibleChars';
import { IconButton } from '../IconButton';
import { RevealedText } from '../RevealedText';
import type { CodeBlockProps } from './types';
import './CodeBlock.css';

const defaultWarning = ({ count }: InvisibleCharsReport): string =>
  count === 1
    ? 'Se eliminó 1 carácter invisible de este código'
    : `Se eliminaron ${count} caracteres invisibles de este código`;

const defaultDetail = ({ codePoints, kinds }: InvisibleCharsReport): string =>
  `Detectados: ${codePoints.join(', ')} (${kinds.map((kind) => INVISIBLE_CHAR_KIND_LABEL[kind]).join(', ')}). ` +
  'Se muestran resaltados en el código y no se incluyen al copiar: lo que copiás es lo que ves.';

/**
 * Console-styled code block with language label and copy button. Long lines scroll horizontally;
 * the code is rendered as text nodes, so markup inside it is shown literally. Invisible/bidi
 * characters ("Trojan Source") are revealed as markers, flagged with a warning and removed from
 * the copied text, so the clipboard matches what the user sees.
 */
export const CodeBlock = ({
  code,
  language,
  onCopy,
  trailing,
  fallbackLanguageLabel = 'código',
  formatInvisibleCharsWarning = defaultWarning,
  formatInvisibleCharsDetail = defaultDetail,
  className,
}: CodeBlockProps) => {
  const { copied, copy } = useClipboard();
  const label = language || fallbackLanguageLabel;
  const report = findInvisibleChars(code);
  const hasInvisible = report.count > 0;
  // Always the sanitized text: identical to what is displayed (markers excluded).
  const copyText = hasInvisible ? stripInvisibleChars(code) : code;
  const detail = hasInvisible ? formatInvisibleCharsDetail(report) : '';

  const handleCopy = async () => {
    if (await copy(copyText)) onCopy?.(copyText);
  };

  return (
    <figure
      className={cx('code-block', copied && 'code-block--copied', hasInvisible && 'code-block--flagged', className)}
    >
      <figcaption className="code-block__header">
        <span className="code-block__language">{label}</span>
        <span className="code-block__actions">
          <output className="code-block__feedback" aria-live="polite">
            {copied ? 'Copiado' : ''}
          </output>
          <IconButton
            size="sm"
            icon={copied ? Check : Copy}
            label={copied ? 'Código copiado' : 'Copiar código'}
            className="code-block__copy"
            onClick={() => void handleCopy()}
          />
        </span>
      </figcaption>
      {hasInvisible && (
        <p className="code-block__warning" role="note" title={detail}>
          <AlertTriangle className="code-block__warning-icon" aria-hidden="true" />
          <span className="code-block__warning-text">{formatInvisibleCharsWarning(report)}</span>
          <span className="sr-only">{` ${detail}`}</span>
        </p>
      )}
      <pre
        className="code-block__pre"
        // Scrollable region must be keyboard-reachable (WCAG 2.1.1 / axe scrollable-region-focusable).
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        aria-label={`Bloque de código ${label}`}
      >
        <code className="code-block__code">
          {hasInvisible ? <RevealedText segments={segmentInvisibleChars(code)} /> : code}
          {trailing}
        </code>
      </pre>
    </figure>
  );
};
