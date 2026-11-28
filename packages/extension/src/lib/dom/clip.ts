import { CLIP_MAX_CHARS, type Block, type ClipImage } from '@formhand/core';
import { readRich } from './rich';

/** What the content script sends back for a clip. */
export interface ClipRead {
  /** The text of every match, in page order, a blank line between them. */
  text: string;
  /** Elements matched, not counting ones inside another match. */
  matches: number;
  /** The text was longer than CLIP_MAX_CHARS and was cut there. */
  truncated: boolean;
  url: string;
  title: string;
  /** The formatting of the same text. */
  blocks: Block[];
  /** Images in it, listed only when asked for; the panel downloads them. */
  images: ClipImage[];
}

const ATTR = 'data-formhand-clipped';
const STYLE_ID = 'formhand-clip-style';
const FLASH_MS = 1600;

const CSS = `[${ATTR}] {
  outline: 2px dashed #2f44d0 !important;
  outline-offset: 2px !important;
  background-color: rgba(47, 68, 208, 0.06) !important;
}`;

/** Text as the person sees it: innerText keeps line breaks and leaves out hidden parts. */
function visibleText(el: Element): string {
  const inner = (el as HTMLElement).innerText;
  return typeof inner === 'string' ? inner : (el.textContent ?? '');
}

/** Outlines what was copied for a moment, so the person sees it was the right part. */
function flash(doc: Document, elements: Element[]): void {
  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head ?? doc.documentElement).appendChild(style);
  }
  for (const el of elements) el.setAttribute(ATTR, '');
  elements[0]?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  setTimeout(() => elements.forEach((el) => el.removeAttribute(ATTR)), FLASH_MS);
}

/**
 * Copies the text inside every element matching `selector`. A match inside another
 * match is skipped, so nested elements with the same class aren't copied twice.
 * Only text is read: never what is typed into form fields.
 */
export function readClip(doc: Document, selector: string, options: { images?: boolean } = {}): ClipRead {
  let found: Element[];
  try {
    found = Array.from(doc.querySelectorAll(selector));
  } catch {
    throw new Error('Formhand can’t look that up. Check the class or id for typing mistakes.');
  }
  const outer = found.filter((el) => !found.some((other) => other !== el && other.contains(el)));
  const parts = outer.map((el) => visibleText(el).trim()).filter(Boolean);
  let text = parts.join('\n\n');
  const truncated = text.length > CLIP_MAX_CHARS;
  if (truncated) text = text.slice(0, CLIP_MAX_CHARS);
  // Read before the outline goes on, so it can't show up as formatting.
  const { blocks, images } = readRich(outer, { images: options.images === true, maxChars: CLIP_MAX_CHARS });
  if (outer.length) flash(doc, outer);
  return { text, matches: outer.length, truncated, url: doc.location?.href ?? '', title: doc.title, blocks, images };
}

export const CLIPPED_ATTR = ATTR;
