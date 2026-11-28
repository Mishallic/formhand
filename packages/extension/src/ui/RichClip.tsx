import type { CSSProperties, ReactNode } from 'react';
import { safeHref, type Block, type ClipImage, type Inline, type ListItem } from '@formhand/core';

/**
 * A clip's formatting, drawn with React elements only: the page's HTML is never put
 * into the panel, so nothing from the page can run here.
 */

interface Props {
  blocks: Block[];
  images?: ClipImage[];
  /** Object URLs of the kept images, by index; others show their description. */
  imageUrls?: Map<number, string>;
}

function Run({ inline, images, imageUrls }: { inline: Inline; images?: ClipImage[]; imageUrls?: Map<number, string> }) {
  if ('br' in inline) return <br />;
  if ('image' in inline) {
    const meta = images?.[inline.image];
    const url = imageUrls?.get(inline.image);
    if (!meta) return null;
    const img = url ? (
      <img className="rich-img" src={url} alt={meta.alt} width={Math.round(meta.width)} height={Math.round(meta.height)} />
    ) : (
      <span className="rich-img-missing">{meta.alt ? `[Image: ${meta.alt}]` : '[Image]'}</span>
    );
    const href = safeHref(inline.href);
    return href ? (
      <a href={href} target="_blank" rel="noreferrer">
        {img}
      </a>
    ) : (
      img
    );
  }
  const s = inline.style ?? {};
  let node: ReactNode = inline.text;
  const css: CSSProperties & Record<string, string> = {};
  // The page's colour shows only in light mode; in dark mode it could be unreadable.
  if (s.color && /^[0-9a-f]{6}$/i.test(s.color)) css['--rich-color'] = `#${s.color}`;
  if (s.size) css.fontSize = `${Math.min(28, Math.max(8, s.size))}pt`;
  if (Object.keys(css).length) node = <span className={s.color ? 'rich-color' : undefined} style={css}>{node}</span>;
  if (s.code) node = <code>{node}</code>;
  if (s.sup) node = <sup>{node}</sup>;
  if (s.sub) node = <sub>{node}</sub>;
  if (s.strike) node = <s>{node}</s>;
  if (s.underline) node = <u>{node}</u>;
  if (s.italic) node = <em>{node}</em>;
  if (s.bold) node = <strong>{node}</strong>;
  const href = safeHref(s.href);
  if (href)
    node = (
      <a href={href} target="_blank" rel="noreferrer">
        {node}
      </a>
    );
  return <>{node}</>;
}

function Runs({ inlines, images, imageUrls }: { inlines: Inline[]; images?: ClipImage[]; imageUrls?: Map<number, string> }) {
  return (
    <>
      {inlines.map((inline, i) => (
        <Run key={i} inline={inline} images={images} imageUrls={imageUrls} />
      ))}
    </>
  );
}

interface ListNode {
  item: ListItem;
  children: ListNode[];
}

/** Rebuilds the nesting from the items' levels. */
export function nestItems(items: ListItem[]): ListNode[] {
  const root: ListNode[] = [];
  const stack: { level: number; children: ListNode[] }[] = [{ level: -1, children: root }];
  for (const item of items) {
    while (stack.length > 1 && stack[stack.length - 1]!.level >= item.level) stack.pop();
    const node: ListNode = { item, children: [] };
    stack[stack.length - 1]!.children.push(node);
    stack.push({ level: item.level, children: node.children });
  }
  return root;
}

function List({ nodes, start, ...rest }: { nodes: ListNode[]; start?: number } & Omit<Props, 'blocks'>) {
  // Neighbours of the same kind share one list.
  const groups: ListNode[][] = [];
  for (const node of nodes) {
    const last = groups[groups.length - 1];
    if (last && last[0]!.item.ordered === node.item.ordered) last.push(node);
    else groups.push([node]);
  }
  return (
    <>
      {groups.map((group, g) => {
        const items = group.map((node, i) => (
          <li key={i}>
            <Runs inlines={node.item.inlines} {...rest} />
            {node.children.length > 0 && <List nodes={node.children} {...rest} />}
          </li>
        ));
        return group[0]!.item.ordered ? (
          <ol key={g} start={g === 0 ? start : undefined}>
            {items}
          </ol>
        ) : (
          <ul key={g}>{items}</ul>
        );
      })}
    </>
  );
}

export function RichBlocks({ blocks, ...rest }: Props) {
  return (
    <>
      {blocks.map((block, i) => {
        const align = 'align' in block && block.align ? { textAlign: block.align } : undefined;
        switch (block.type) {
          case 'paragraph':
            return block.quote ? (
              <blockquote key={i}>
                <Runs inlines={block.inlines} {...rest} />
              </blockquote>
            ) : (
              <p key={i} style={align}>
                <Runs inlines={block.inlines} {...rest} />
              </p>
            );
          case 'heading': {
            const Tag = `h${Math.min(6, block.level + 2)}` as 'h3';
            return (
              <Tag key={i} style={align}>
                <Runs inlines={block.inlines} {...rest} />
              </Tag>
            );
          }
          case 'list':
            return <List key={i} nodes={nestItems(block.items)} start={block.start} {...rest} />;
          case 'table':
            return (
              <div key={i} className="rich-table-wrap">
                <table className="rich-table">
                  <tbody>
                    {block.rows.map((row, r) => (
                      <tr key={r}>
                        {row.map((cell, c) => {
                          const Cell = cell.header ? 'th' : 'td';
                          return (
                            <Cell key={c} colSpan={cell.span}>
                              <RichBlocks blocks={cell.blocks} {...rest} />
                            </Cell>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'pre':
            return <pre key={i}>{block.text}</pre>;
          case 'rule':
            return <hr key={i} />;
        }
      })}
    </>
  );
}
