/**
 * The page clipper: the person names an element by its class or id, Formhand copies the
 * text inside it, keeps it, and later writes everything kept into one Word file.
 */

import type { Block, ClipImage } from './rich';

export type ClipKind = 'class' | 'id';

export interface ClipTarget {
  /** The CSS selector sent to the page. */
  selector: string;
  /** How the target is shown back to the person: `.card.body` or `#main`. */
  label: string;
}

/** A piece of a page the person kept. */
export interface Clip {
  id: string;
  url: string;
  /** The page's title when it was clipped; may be empty. */
  title: string;
  /** The target as shown to the person (`.card` or `#main`). */
  target: string;
  /** The plain text, as the page shows it. */
  text: string;
  /** The formatting, when it was kept (clips from before it was, have only text). */
  blocks?: Block[];
  /** Images the blocks point to. Their bytes are stored apart, under the clip's id. */
  images?: ClipImage[];
  /** How many elements matched. */
  matches: number;
  /** ISO time it was kept. */
  at: string;
}

/** Text longer than this is cut, so one huge page can't fill the browser's storage. */
export const CLIP_MAX_CHARS = 200_000;

/**
 * CSS.escape, for the parts of a selector the person typed. Written out because the
 * content script isn't the only caller (tests, and core has no DOM).
 */
export function cssEscape(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    const code = value.charCodeAt(i);
    if (code === 0) out += '�';
    else if ((code >= 0x1 && code <= 0x1f) || code === 0x7f) out += `\\${code.toString(16)} `;
    else if (i === 0 && code >= 0x30 && code <= 0x39) out += `\\${code.toString(16)} `;
    else if (i === 1 && code >= 0x30 && code <= 0x39 && value[0] === '-') out += `\\${code.toString(16)} `;
    else if (i === 0 && ch === '-' && value.length === 1) out += '\\-';
    else if (code >= 0x80 || ch === '-' || ch === '_' || /[0-9A-Za-z]/.test(ch)) out += ch;
    else out += `\\${ch}`;
  }
  return out;
}

/**
 * Turns what the person typed into a selector. Accepts a bare name (read as `kind`),
 * `.name` or `#name`, several classes (`card body` or `.card.body`, meaning an element
 * with all of them), or a pasted attribute (`class="card body"`, `id='main'`).
 */
export function clipTarget(input: string, kind: ClipKind): ClipTarget {
  let text = input.trim();
  const attr = text.match(/^(class|id)\s*=\s*(["']?)(.*)\2$/is);
  if (attr) {
    kind = attr[1]!.toLowerCase() as ClipKind;
    text = attr[3]!.trim();
  } else if (text.startsWith('#')) {
    kind = 'id';
    text = text.slice(1).trim();
  } else if (text.startsWith('.')) {
    kind = 'class';
  }
  if (!text) throw new Error(kind === 'id' ? 'Type the id of the element to copy.' : 'Type the class of the element to copy.');

  if (kind === 'id') {
    if (/\s/.test(text)) throw new Error('An id has no spaces. Did you mean a class?');
    return { selector: `#${cssEscape(text)}`, label: `#${text}` };
  }
  const names = text.split(/[\s.]+/).filter(Boolean);
  if (names.length === 0) throw new Error('Type the class of the element to copy.');
  return { selector: names.map((n) => `.${cssEscape(n)}`).join(''), label: names.map((n) => `.${n}`).join('') };
}

/** Lines of a clip, tidied: trailing spaces gone, runs of blank lines kept as one. */
export function clipParagraphs(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[  ]+$/, ''));
  const out: string[] = [];
  for (const line of lines) {
    if (!line.trim()) {
      if (out.length && out[out.length - 1] !== '') out.push('');
    } else out.push(line);
  }
  while (out[out.length - 1] === '') out.pop();
  return out;
}

/** A file name for the export: `formhand-clips-2026-11-28.docx`. */
export function clipsFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `formhand-clips-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.docx`;
}
