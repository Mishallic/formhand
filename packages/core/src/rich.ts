/**
 * A clip's formatting, as plain data. The content script describes what it copied in
 * these terms instead of handing over the page's HTML, so nothing from the page (scripts,
 * event handlers, styles) ever reaches the panel, the clipboard or the Word file except
 * through code that writes it out escaped.
 */

export interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** Monospaced text: code, keyboard input. */
  code?: boolean;
  sup?: boolean;
  sub?: boolean;
  /** Text colour as `RRGGBB`. Left out for the page's own body colour and for very light colours. */
  color?: string;
  /** Font size in points. Left out when it matches the clipped element's own size. */
  size?: number;
  /** A link: http, https or mailto only. */
  href?: string;
}

export type Inline =
  | { text: string; style?: RunStyle }
  | { br: true }
  /** An image: the index into the clip's `images`. */
  | { image: number; href?: string };

export type Align = 'center' | 'right' | 'justify';

export interface ListItem {
  /** 0 for the outer list, 1 for a list inside it, and so on. */
  level: number;
  ordered: boolean;
  inlines: Inline[];
}

export interface TableCell {
  header?: boolean;
  /** Columns this cell spans. */
  span?: number;
  /** Paragraphs, headings and lists; a table inside a table becomes paragraphs. */
  blocks: Block[];
}

export type Block =
  | { type: 'paragraph'; inlines: Inline[]; align?: Align; quote?: boolean }
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; inlines: Inline[]; align?: Align }
  /** One list, nested lists flattened into items with a level. `start` is the outer list's first number. */
  | { type: 'list'; items: ListItem[]; start?: number }
  | { type: 'table'; rows: TableCell[][] }
  | { type: 'pre'; text: string }
  | { type: 'rule' };

/** An image in a clip. Its bytes, when downloaded, are kept apart from the clip (they are large). */
export interface ClipImage {
  /** Where the page loaded it from: http(s) or data: only. */
  src: string;
  alt: string;
  /** Size on the page, in CSS pixels. */
  width: number;
  height: number;
}

/** Links that may be written out: web pages and email addresses. Anything else (javascript:, data:) is dropped. */
export function safeHref(href: string | undefined | null): string | undefined {
  if (!href) return undefined;
  try {
    const url = new URL(href);
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Image sources Formhand will download: http(s) and inline data: images. */
export function safeImageSrc(src: string | undefined | null): string | undefined {
  if (!src) return undefined;
  if (/^data:image\//i.test(src)) return src;
  try {
    const url = new URL(src);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function styledHtml(text: string, style: RunStyle | undefined): string {
  let html = escapeHtml(text);
  if (!style) return html;
  const css: string[] = [];
  if (style.color && /^[0-9a-f]{6}$/i.test(style.color)) css.push(`color:#${style.color}`);
  if (style.size && style.size > 0) css.push(`font-size:${style.size}pt`);
  if (css.length) html = `<span style="${css.join(';')}">${html}</span>`;
  if (style.code) html = `<code>${html}</code>`;
  if (style.sup) html = `<sup>${html}</sup>`;
  if (style.sub) html = `<sub>${html}</sub>`;
  if (style.strike) html = `<s>${html}</s>`;
  if (style.underline) html = `<u>${html}</u>`;
  if (style.italic) html = `<i>${html}</i>`;
  if (style.bold) html = `<b>${html}</b>`;
  return html;
}

function inlinesHtml(inlines: Inline[], images: (index: number) => ClipImage | undefined): string {
  let out = '';
  // Neighbouring runs with the same link share one <a>.
  let openHref: string | undefined;
  const close = () => {
    if (openHref) out += '</a>';
    openHref = undefined;
  };
  for (const inline of inlines) {
    const href = 'text' in inline ? safeHref(inline.style?.href) : 'image' in inline ? safeHref(inline.href) : undefined;
    if (href !== openHref) {
      close();
      if (href) out += `<a href="${escapeHtml(href)}">`;
      openHref = href;
    }
    if ('text' in inline) out += styledHtml(inline.text, inline.style);
    else if ('br' in inline) out += '<br>';
    else {
      const image = images(inline.image);
      const src = safeImageSrc(image?.src);
      if (image && src) out += `<img src="${escapeHtml(src)}" alt="${escapeHtml(image.alt)}" width="${Math.round(image.width)}" height="${Math.round(image.height)}">`;
    }
  }
  close();
  return out;
}

function alignAttr(align: Align | undefined): string {
  return align ? ` style="text-align:${align}"` : '';
}

function listHtml(block: Extract<Block, { type: 'list' }>, images: (index: number) => ClipImage | undefined): string {
  let out = '';
  // Open lists, innermost last, and whether each one's <li> is still open.
  const stack: { ordered: boolean; itemOpen: boolean }[] = [];
  const openList = (ordered: boolean, first: boolean) => {
    const start = first && ordered && block.start && block.start !== 1 ? ` start="${block.start}"` : '';
    out += ordered ? `<ol${start}>` : '<ul>';
    stack.push({ ordered, itemOpen: false });
  };
  const closeList = () => {
    const top = stack.pop()!;
    if (top.itemOpen) out += '</li>';
    out += top.ordered ? '</ol>' : '</ul>';
  };
  block.items.forEach((item, i) => {
    const level = Math.max(0, item.level);
    while (stack.length > level + 1) closeList();
    // A list nested in an item that is still open goes inside that item.
    while (stack.length < level + 1) openList(item.ordered, i === 0 && stack.length === 0);
    const top = stack[stack.length - 1]!;
    if (top.itemOpen) out += '</li>';
    out += `<li>${inlinesHtml(item.inlines, images)}`;
    top.itemOpen = true;
  });
  while (stack.length) closeList();
  return out;
}

/**
 * HTML for the clipboard, so pasting into Word, Google Docs or an email keeps the
 * formatting. Every piece of text and every attribute is escaped; links and images are
 * limited to safe schemes.
 */
export function blocksToHtml(blocks: Block[], images: ClipImage[] = []): string {
  const image = (i: number) => images[i];
  const render = (list: Block[]): string =>
    list
      .map((block) => {
        switch (block.type) {
          case 'paragraph': {
            const inner = inlinesHtml(block.inlines, image);
            return block.quote ? `<blockquote><p>${inner}</p></blockquote>` : `<p${alignAttr(block.align)}>${inner}</p>`;
          }
          case 'heading':
            return `<h${block.level}${alignAttr(block.align)}>${inlinesHtml(block.inlines, image)}</h${block.level}>`;
          case 'list':
            return listHtml(block, image);
          case 'table':
            return `<table border="1" cellpadding="4" style="border-collapse:collapse">${block.rows
              .map(
                (row) =>
                  `<tr>${row
                    .map((cell) => {
                      const tag = cell.header ? 'th' : 'td';
                      const span = cell.span && cell.span > 1 ? ` colspan="${cell.span}"` : '';
                      return `<${tag}${span}>${render(cell.blocks)}</${tag}>`;
                    })
                    .join('')}</tr>`,
              )
              .join('')}</table>`;
          case 'pre':
            return `<pre>${escapeHtml(block.text)}</pre>`;
          case 'rule':
            return '<hr>';
        }
      })
      .join('');
  return render(blocks);
}

/** Every image a clip's blocks point to, in order, each once. */
export function blockImages(blocks: Block[]): number[] {
  const seen = new Set<number>();
  const walkInlines = (inlines: Inline[]) => inlines.forEach((i) => 'image' in i && seen.add(i.image));
  const walk = (list: Block[]) => {
    for (const b of list) {
      if (b.type === 'paragraph' || b.type === 'heading') walkInlines(b.inlines);
      else if (b.type === 'list') b.items.forEach((item) => walkInlines(item.inlines));
      else if (b.type === 'table') b.rows.forEach((row) => row.forEach((cell) => walk(cell.blocks)));
    }
  };
  walk(blocks);
  return [...seen];
}
