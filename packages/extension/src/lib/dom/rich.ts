import { safeHref, safeImageSrc, type Align, type Block, type ClipImage, type Inline, type ListItem, type RunStyle } from '@formhand/core';

export interface RichOptions {
  /** Whether images are listed (their bytes are fetched later, by the panel). */
  images: boolean;
  /** Stop once this much text has been read. */
  maxChars: number;
}

export interface RichRead {
  blocks: Block[];
  images: ClipImage[];
}

/** At most this many images per clip. */
export const CLIP_MAX_IMAGES = 50;

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'canvas', 'video', 'audio', 'svg', 'math', 'input', 'textarea', 'select', 'option', 'datalist', 'head', 'title', 'meta', 'link']);
/** Tags shown as blocks by default, for when the computed display is missing (jsdom). */
const BLOCK_TAGS = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'dd', 'details', 'dialog', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'header', 'hgroup', 'hr', 'html', 'legend', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'ul', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'td', 'th', 'caption', 'tbody', 'thead', 'tfoot']);
const INLINE_DISPLAYS = new Set(['inline', 'inline-block', 'inline-flex', 'inline-grid', 'inline-table', 'ruby', 'contents']);

/** `rgb(…)`/`rgba(…)` as `RRGGBB`; undefined for transparent or unknown forms. */
export function cssColorHex(value: string): string | undefined {
  const m = value.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
  if (!m) return undefined;
  if (m[4] !== undefined) {
    const alpha = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    if (alpha < 0.5) return undefined;
  }
  return [m[1], m[2], m[3]].map((c) => Math.max(0, Math.min(255, Math.round(Number(c)))).toString(16).padStart(2, '0')).join('');
}

/** Relative luminance, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function sameStyle(a: RunStyle | undefined, b: RunStyle | undefined): boolean {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]) as Set<keyof RunStyle>;
  for (const k of keys) if ((a ?? {})[k] !== (b ?? {})[k]) return false;
  return true;
}

function clean(style: RunStyle): RunStyle | undefined {
  const out: RunStyle = {};
  for (const [k, v] of Object.entries(style) as [keyof RunStyle, unknown][]) if (v !== undefined && v !== false) (out as Record<string, unknown>)[k] = v;
  return Object.keys(out).length ? out : undefined;
}

interface Context {
  /** What ancestors set that computed style may not show (underline, strike are not inherited). */
  underline: boolean;
  strike: boolean;
  bold: boolean;
  italic: boolean;
  code: boolean;
  sup: boolean;
  sub: boolean;
  href?: string;
  /** Inside a link, safe or not: the browser's link colour isn't kept. */
  link: boolean;
  /** Inside a heading: weight and size come from the heading style instead. */
  heading: boolean;
  preserve: boolean;
  quote: boolean;
  align?: Align;
}

/** Where inline content goes: a run of blocks (the clip, a table cell) or one list item. */
interface Sink {
  inline(inline: Inline, ctx: Context): void;
  /** Ends the current paragraph (or, in a list item, starts a new line). */
  breakBlock(): void;
  /** The blocks array new blocks go into, or undefined inside a list item. */
  blocks?: Block[];
  /** Trims and closes what is open. */
  finish(): void;
}

function lastText(inlines: Inline[]): { text: string; style?: RunStyle } | undefined {
  const last = inlines[inlines.length - 1];
  return last && 'text' in last ? last : undefined;
}

/** Adds an inline, merging text with the same style and dropping a leading or doubled space. */
function pushInline(inlines: Inline[], inline: Inline): void {
  if ('text' in inline) {
    const prev = lastText(inlines);
    const atStart = inlines.length === 0 || 'br' in inlines[inlines.length - 1]!;
    let text = inline.text;
    if (atStart || prev?.text.endsWith(' ')) text = text.replace(/^ +/, '');
    if (!text) return;
    if (prev && sameStyle(prev.style, inline.style)) {
      prev.text += text;
      return;
    }
    inlines.push(inline.style ? { text, style: inline.style } : { text });
    return;
  }
  if ('br' in inline) {
    const prev = lastText(inlines);
    if (prev) prev.text = prev.text.replace(/ +$/, '');
  }
  inlines.push(inline);
}

/** Drops trailing spaces and line breaks, and empty text. */
function trimEnd(inlines: Inline[]): Inline[] {
  while (inlines.length) {
    const last = inlines[inlines.length - 1]!;
    if ('br' in last) inlines.pop();
    else if ('text' in last) {
      last.text = last.text.replace(/[  ]+$/, '');
      if (last.text) break;
      inlines.pop();
    } else break;
  }
  return inlines;
}

class BlockSink implements Sink {
  private open?: { block: Extract<Block, { type: 'paragraph' | 'heading' }> };
  constructor(readonly blocks: Block[]) {}

  /** Opens a heading; the inlines that follow go into it until the next break. */
  heading(level: 1 | 2 | 3 | 4 | 5 | 6, align?: Align): void {
    this.breakBlock();
    const block: Block = { type: 'heading', level, inlines: [], ...(align && { align }) };
    this.open = { block };
  }

  inline(inline: Inline, ctx: Context): void {
    if (!this.open) {
      if ('text' in inline && !inline.text.trim()) return;
      if ('br' in inline) return;
      this.open = { block: { type: 'paragraph', inlines: [], ...(ctx.align && { align: ctx.align }), ...(ctx.quote && { quote: true }) } };
    }
    pushInline(this.open.block.inlines, inline);
  }

  breakBlock(): void {
    if (!this.open) return;
    const { block } = this.open;
    this.open = undefined;
    if (trimEnd(block.inlines).length) this.blocks.push(block);
  }

  finish(): void {
    this.breakBlock();
  }
}

class ItemSink implements Sink {
  constructor(private readonly item: ListItem) {}
  inline(inline: Inline): void {
    pushInline(this.item.inlines, inline);
  }
  breakBlock(): void {
    // A paragraph inside a list item becomes a new line in that item.
    if (trimEnd(this.item.inlines).length) this.item.inlines.push({ br: true });
  }
  finish(): void {
    trimEnd(this.item.inlines);
  }
}

/**
 * Describes the formatting of `roots` as blocks and runs, from both the tags (h2, b, li,
 * table) and what the page's CSS does to them (computed weight, colour, size, alignment,
 * hidden). Never reads what is typed into form fields.
 */
export function readRich(roots: Element[], options: RichOptions): RichRead {
  const blocks: Block[] = [];
  const images: ClipImage[] = [];
  const view = roots[0]?.ownerDocument.defaultView;
  const computed = (el: Element): CSSStyleDeclaration | undefined => view?.getComputedStyle(el);
  let chars = 0;
  const full = () => chars >= options.maxChars;

  function display(el: Element, style: CSSStyleDeclaration | undefined): string {
    const d = style?.display;
    if (d) return d;
    return BLOCK_TAGS.has(el.localName) ? 'block' : 'inline';
  }

  /** The baseline the clip's own text has: colours and sizes that match it are left out. */
  const rootStyle = roots[0] ? computed(roots[0]) : undefined;
  const rootColor = rootStyle ? cssColorHex(rootStyle.color) : undefined;
  const rootSize = rootStyle ? parseFloat(rootStyle.fontSize) : NaN;

  function runStyle(el: Element, ctx: Context): RunStyle | undefined {
    const s = computed(el);
    const weight = s ? parseInt(s.fontWeight, 10) || (s.fontWeight === 'bold' ? 700 : 400) : 400;
    const family = s?.fontFamily ?? '';
    const valign = s?.verticalAlign ?? '';
    let color = s && !ctx.link ? cssColorHex(s.color) : undefined;
    // The body colour is Word's default; very light text sat on a dark background the file won't have.
    if (color && (color === rootColor || luminance(color) > 0.8)) color = undefined;
    const px = s ? parseFloat(s.fontSize) : NaN;
    const raised = ctx.sup || ctx.sub || valign === 'super' || valign === 'sub';
    // Word shrinks superscript and subscript itself.
    const size = !ctx.heading && !raised && Number.isFinite(px) && Number.isFinite(rootSize) && Math.abs(px - rootSize) >= 1 ? Math.round(px * 0.75 * 2) / 2 : undefined;
    return clean({
      bold: ctx.bold || (!ctx.heading && weight >= 600),
      italic: ctx.italic || /italic|oblique/.test(s?.fontStyle ?? ''),
      underline: ctx.underline,
      strike: ctx.strike,
      code: ctx.code || /mono|courier|consolas|menlo/i.test(family),
      sup: ctx.sup || valign === 'super',
      sub: ctx.sub || valign === 'sub',
      color,
      size,
      href: ctx.href,
    });
  }

  function text(node: Text, ctx: Context, sink: Sink): void {
    const parent = node.parentElement;
    if (!parent) return;
    const s = computed(parent);
    if (s && (s.visibility === 'hidden' || s.visibility === 'collapse')) return;
    let value = node.data;
    if (!value) return;
    const room = options.maxChars - chars;
    if (value.length > room) value = value.slice(0, room);
    chars += value.length;
    const style = runStyle(parent, ctx);
    const preserve = ctx.preserve || /^(pre|pre-wrap|pre-line|break-spaces)$/.test(s?.whiteSpace ?? '');
    if (!preserve) {
      sink.inline({ text: value.replace(/[\t\n\r\f ]+/g, ' '), ...(style && { style }) }, ctx);
      return;
    }
    value.split('\n').forEach((line, i) => {
      if (i) sink.inline({ br: true }, ctx);
      if (line) sink.inline({ text: line, ...(style && { style }) }, ctx);
    });
  }

  function image(el: HTMLImageElement, ctx: Context, sink: Sink): void {
    if (!options.images || images.length >= CLIP_MAX_IMAGES) return;
    const src = safeImageSrc(el.currentSrc || el.src);
    if (!src) return;
    const rect = el.getBoundingClientRect();
    const width = rect.width || el.width || el.naturalWidth;
    const height = rect.height || el.height || el.naturalHeight;
    // Tracking pixels and spacers.
    if (width <= 2 && height <= 2) return;
    images.push({ src, alt: (el.alt ?? '').trim(), width: Math.round(width) || 1, height: Math.round(height) || 1 });
    sink.inline({ image: images.length - 1, ...(ctx.href && { href: ctx.href }) }, ctx);
  }

  function list(el: Element, ordered: boolean, ctx: Context, sink: BlockSink): void {
    sink.breakBlock();
    const block: Extract<Block, { type: 'list' }> = { type: 'list', items: [] };
    if (ordered) {
      const start = (el as HTMLOListElement).start;
      if (Number.isFinite(start) && start !== 1) block.start = start;
    }
    listItems(el, ordered, 0, ctx, block);
    if (block.items.length) sink.blocks.push(block);
  }

  function listItems(listEl: Element, ordered: boolean, level: number, ctx: Context, block: Extract<Block, { type: 'list' }>): void {
    for (const child of Array.from(listEl.children)) {
      if (full()) return;
      if (child.localName !== 'li' || display(child, computed(child)) === 'none') continue;
      const item: ListItem = { level, ordered, inlines: [] };
      block.items.push(item);
      const itemSink = new ItemSink(item);
      for (const node of Array.from(child.childNodes)) {
        if (node instanceof Element && (node.localName === 'ul' || node.localName === 'ol')) {
          if (display(node, computed(node)) !== 'none') listItems(node, node.localName === 'ol', level + 1, ctx, block);
        } else walk(node, ctx, itemSink);
      }
      itemSink.finish();
    }
    // Items with nothing in them (spacers) are dropped.
    block.items = block.items.filter((i) => i.inlines.length || block.items.some((o) => o.level > i.level));
  }

  function table(el: HTMLTableElement, ctx: Context, sink: BlockSink): void {
    sink.breakBlock();
    const rows: Extract<Block, { type: 'table' }>['rows'] = [];
    for (const row of Array.from(el.rows)) {
      if (full()) break;
      if (display(row, computed(row)) === 'none') continue;
      const cells = Array.from(row.cells).map((cell) => {
        const cellBlocks: Block[] = [];
        const cellSink = new BlockSink(cellBlocks);
        walkChildren(cell, { ...ctx, quote: false, align: alignOf(computed(cell)) }, cellSink);
        cellSink.finish();
        return { blocks: cellBlocks, ...(cell.localName === 'th' && { header: true }), ...(cell.colSpan > 1 && { span: cell.colSpan }) };
      });
      if (cells.length) rows.push(cells);
    }
    if (rows.some((r) => r.some((c) => c.blocks.length))) sink.blocks.push({ type: 'table', rows });
  }

  function alignOf(s: CSSStyleDeclaration | undefined): Align | undefined {
    const a = s?.textAlign;
    if (a === 'center' || a === '-webkit-center') return 'center';
    if (a === 'right' || a === '-webkit-right' || (a === 'end' && s?.direction !== 'rtl')) return 'right';
    if (a === 'justify') return 'justify';
    return undefined;
  }

  function walkChildren(el: Element, ctx: Context, sink: Sink): void {
    for (const node of Array.from(el.childNodes)) {
      if (full()) return;
      walk(node, ctx, sink);
    }
  }

  function walk(node: Node, ctx: Context, sink: Sink): void {
    if (full()) return;
    if (node.nodeType === 3) return text(node as Text, ctx, sink);
    // nodeType rather than instanceof: in Firefox the page's nodes come through Xray wrappers.
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.localName;
    if (SKIP.has(tag) || el.hasAttribute('hidden')) return;
    const s = computed(el);
    const d = display(el, s);
    if (d === 'none') return;

    if (tag === 'br') return sink.inline({ br: true }, ctx);
    if (tag === 'img') return image(el as HTMLImageElement, ctx, sink);

    // Both: browsers fill in the longhand, jsdom only the shorthand.
    const decoration = `${s?.textDecorationLine ?? ''} ${s?.textDecoration ?? ''}`;
    const next: Context = {
      ...ctx,
      bold: ctx.bold || tag === 'b' || tag === 'strong',
      italic: ctx.italic || tag === 'i' || tag === 'em' || tag === 'cite' || tag === 'var',
      // A link's own underline is the browser's; Word's link style underlines links anyway.
      underline: ctx.underline || tag === 'u' || tag === 'ins' || (tag !== 'a' && /underline/.test(decoration)),
      strike: ctx.strike || tag === 's' || tag === 'del' || tag === 'strike' || /line-through/.test(decoration),
      code: ctx.code || tag === 'code' || tag === 'kbd' || tag === 'samp' || tag === 'tt',
      sup: ctx.sup || tag === 'sup',
      sub: ctx.sub || tag === 'sub',
      href: tag === 'a' ? (safeHref((el as HTMLAnchorElement).href) ?? ctx.href) : ctx.href,
      link: ctx.link || (tag === 'a' && el.hasAttribute('href')),
    };

    const blockSink = sink.blocks ? (sink as BlockSink) : undefined;
    const inline = INLINE_DISPLAYS.has(d);

    if (blockSink && !inline) {
      if (tag === 'ul' || tag === 'ol') return list(el, tag === 'ol', next, blockSink);
      if (tag === 'table') return table(el as HTMLTableElement, next, blockSink);
      if (tag === 'hr') {
        blockSink.breakBlock();
        blockSink.blocks.push({ type: 'rule' });
        return;
      }
      if (tag === 'pre') {
        blockSink.breakBlock();
        const before = chars;
        const value = ((el as HTMLElement).innerText ?? el.textContent ?? '').replace(/\n+$/, '').slice(0, Math.max(0, options.maxChars - before));
        chars += value.length;
        if (value.trim()) blockSink.blocks.push({ type: 'pre', text: value });
        return;
      }
      const headingLevel = /^h([1-6])$/.exec(tag)?.[1] ?? (el.getAttribute('role') === 'heading' ? el.getAttribute('aria-level') : null);
      // text-align is inherited, so the computed value already carries the parent's.
      const align = alignOf(s);
      if (headingLevel && /^[1-6]$/.test(headingLevel)) {
        blockSink.heading(Number(headingLevel) as 1 | 2 | 3 | 4 | 5 | 6, align);
        walkChildren(el, { ...next, heading: true, align }, sink);
        blockSink.breakBlock();
        return;
      }
      blockSink.breakBlock();
      walkChildren(el, { ...next, align, quote: ctx.quote || tag === 'blockquote', preserve: ctx.preserve }, sink);
      blockSink.breakBlock();
      return;
    }

    if (!inline) {
      // A block inside a list item: its own line.
      sink.breakBlock();
      walkChildren(el, next, sink);
      sink.breakBlock();
      return;
    }
    walkChildren(el, next, sink);
  }

  const base: Context = { link: false, underline: false, strike: false, bold: false, italic: false, code: false, sup: false, sub: false, heading: false, preserve: false, quote: false };
  for (const root of roots) {
    if (full()) break;
    const sink = new BlockSink(blocks);
    // The clipped element itself is read as a block, whatever its display.
    const s = computed(root);
    const tag = root.localName;
    if (tag === 'ul' || tag === 'ol' || tag === 'table' || tag === 'pre' || /^h[1-6]$/.test(tag)) walk(root, base, sink);
    else walkChildren(root, { ...base, align: alignOf(s), quote: tag === 'blockquote' }, sink);
    sink.finish();
  }
  return { blocks, images };
}
