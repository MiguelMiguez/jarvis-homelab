/**
 * Families of non-printing Unicode characters that can make text look different from what it is
 * ("Trojan Source": reordered or hidden content in code copied from untrusted output).
 */
export type InvisibleCharKind = 'bidi' | 'zero-width' | 'soft-hyphen' | 'control' | 'format' | 'tag';

export interface InvisibleCharsReport {
  /** Total number of invisible characters found (each occurrence counts). */
  count: number;
  /** Distinct kinds, in order of first appearance. */
  kinds: InvisibleCharKind[];
  /** Distinct code points as `U+XXXX` labels, in order of first appearance. */
  codePoints: string[];
}

export interface VisibleTextSegment {
  type: 'text';
  text: string;
}

export interface InvisibleCharSegment {
  type: 'invisible';
  codePoint: number;
  /** `U+XXXX` label shown in place of the character. */
  label: string;
  kind: InvisibleCharKind;
}

/** Text split so invisible characters can be rendered as explicit markers. */
export type TextSegment = VisibleTextSegment | InvisibleCharSegment;
