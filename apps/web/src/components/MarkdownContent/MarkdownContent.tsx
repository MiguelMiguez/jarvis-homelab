import { Fragment, type ReactNode } from 'react';
import type { MarkdownHeadingLevel, MarkdownInline, MessageBlock } from '../../interfaces';
import { cx } from '../../utils/classNames';
import { segmentInvisibleChars } from '../../utils/invisibleChars';
import { CodeBlock } from '../CodeBlock';
import { RevealedText } from '../RevealedText';
import type { MarkdownContentProps } from './types';
import './MarkdownContent.css';

/** Headings are shifted down: the message already lives inside the page's heading outline. */
const HEADING_TAG: Record<MarkdownHeadingLevel, 'h3' | 'h4' | 'h5' | 'h6'> = {
  1: 'h3',
  2: 'h4',
  3: 'h5',
  4: 'h6',
  5: 'h6',
  6: 'h6',
};

function renderInline(nodes: readonly MarkdownInline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return node.text;
      case 'strong':
        return (
          <strong key={index} className="markdown-content__strong">
            {renderInline(node.children)}
          </strong>
        );
      case 'emphasis':
        return (
          <em key={index} className="markdown-content__emphasis">
            {renderInline(node.children)}
          </em>
        );
      case 'inlineCode':
        return (
          <code key={index} className="markdown-content__code">
            <RevealedText segments={segmentInvisibleChars(node.code)} />
          </code>
        );
      case 'link':
        // href is pre-validated by the parser (http/https/mailto only).
        return (
          <a key={index} className="markdown-content__link" href={node.href} target="_blank" rel="noopener noreferrer">
            {renderInline(node.children)}
          </a>
        );
      case 'lineBreak':
        return <br key={index} />;
      default:
        return null;
    }
  });
}

interface BlockRenderOptions {
  /** Only passed to the last block of the tree, so the caret ends up after the last character. */
  trailing?: ReactNode;
  onCopyCode?: (code: string) => void;
}

function renderBlocks(blocks: readonly MessageBlock[], { trailing, onCopyCode }: BlockRenderOptions): ReactNode[] {
  return blocks.map((block, index) =>
    renderBlock(block, index, { trailing: index === blocks.length - 1 ? trailing : undefined, onCopyCode }),
  );
}

function renderBlock(block: MessageBlock, key: number, options: BlockRenderOptions): ReactNode {
  const { trailing, onCopyCode } = options;
  switch (block.type) {
    case 'paragraph':
      return (
        <p key={key} className="markdown-content__paragraph">
          {renderInline(block.children)}
          {trailing}
        </p>
      );
    case 'heading': {
      const Tag = HEADING_TAG[block.level];
      return (
        <Tag key={key} className={cx('markdown-content__heading', `markdown-content__heading--${block.level}`)}>
          {renderInline(block.children)}
          {trailing}
        </Tag>
      );
    }
    case 'list': {
      const ListTag = block.ordered ? 'ol' : 'ul';
      const lastItem = block.items.length - 1;
      return (
        <ListTag
          key={key}
          className={cx('markdown-content__list', block.ordered && 'markdown-content__list--ordered')}
          start={block.ordered && block.start !== null && block.start !== 1 ? block.start : undefined}
        >
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex} className="markdown-content__item">
              {renderBlocks(item.blocks, { trailing: itemIndex === lastItem ? trailing : undefined, onCopyCode })}
              {itemIndex === lastItem && item.blocks.length === 0 && trailing}
            </li>
          ))}
        </ListTag>
      );
    }
    case 'code':
      return (
        <CodeBlock
          key={key}
          className="markdown-content__code-block"
          code={block.code}
          language={block.language}
          trailing={trailing}
          onCopy={onCopyCode}
        />
      );
    case 'blockquote':
      return (
        <blockquote key={key} className="markdown-content__blockquote">
          {renderBlocks(block.blocks, options)}
          {block.blocks.length === 0 && trailing}
        </blockquote>
      );
    case 'thematicBreak':
      return (
        <Fragment key={key}>
          <hr className="markdown-content__break" />
          {trailing}
        </Fragment>
      );
    default:
      return null;
  }
}

/** Renders a parsed markdown AST with React elements (no HTML injection anywhere). */
export const MarkdownContent = ({ blocks, trailing, onCopyCode, className }: MarkdownContentProps) => (
  <div className={cx('markdown-content', className)}>
    {renderBlocks(blocks, { trailing, onCopyCode })}
    {blocks.length === 0 && trailing}
  </div>
);
