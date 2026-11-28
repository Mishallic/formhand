/**
 * The page clipper: the person names an element by its class or id, Formhand copies the
 * text inside it, keeps it, and later writes everything kept into one Word file.
 */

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
  text: string;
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

// ---- Word (.docx) ----

/** XML text: escaped, and without characters XML 1.0 forbids (most control characters). */
function xmlText(value: string): string {
  return value
    // Control characters other than tab and newlines, U+FFFE/U+FFFF, and (with the u flag) lone surrogates.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿\uD800-\uDFFF]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function run(text: string, props = ''): string {
  // Tabs become Word tabs; everything else is kept as typed.
  const parts = text.split('\t');
  const body = parts.map((p, i) => (i ? '<w:tab/>' : '') + (p ? `<w:t xml:space="preserve">${xmlText(p)}</w:t>` : '')).join('');
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${body}</w:r>`;
}

function paragraph(content: string, style?: string): string {
  return `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${content}</w:p>`;
}

function formatDate(iso: string, locale?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** Web links only; anything else (javascript:, file:) is written as plain text. */
function linkable(url: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

export interface DocxOptions {
  title?: string;
  /** When the file is made, ISO; defaults to now. */
  created?: string;
  /** Locale for the dates written in the file. */
  locale?: string;
}

/**
 * The files of a Word document holding `clips` in the order given: a title, then each
 * clip under a heading (the page's title), with where and when it came from. Returned as
 * path → XML, ready to be zipped.
 */
export function clipsDocxFiles(clips: Clip[], options: DocxOptions = {}): Record<string, string> {
  const title = options.title ?? 'Formhand clips';
  const created = options.created ?? new Date().toISOString();
  const rels: string[] = [];
  const body: string[] = [];

  body.push(paragraph(run(title), 'Title'));
  body.push(paragraph(run(`${clips.length} ${clips.length === 1 ? 'clip' : 'clips'}, saved ${formatDate(created, options.locale)}`), 'Subtitle'));

  clips.forEach((clip, i) => {
    body.push(paragraph(run(clip.title.trim() || hostOf(clip.url) || 'Untitled page'), 'Heading1'));
    const source = linkable(clip.url)
      ? (rels.push(`<Relationship Id="rLink${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlText(clip.url)}" TargetMode="External"/>`),
        `<w:hyperlink r:id="rLink${i}">${run(clip.url, '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`)
      : run(clip.url);
    body.push(paragraph(source + run(` · ${clip.target} · ${formatDate(clip.at, options.locale)}`), 'Source'));
    for (const line of clipParagraphs(clip.text)) body.push(paragraph(line ? run(line) : ''));
  });

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body>
</w:document>`;

  return {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`,
    'word/_rels/document.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
${rels.join('\n')}
</Relationships>`,
    'word/document.xml': document,
    'word/styles.xml': STYLES,
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${xmlText(title)}</dc:title><dc:creator>Formhand</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${xmlText(created.replace(/\.\d+Z$/, 'Z'))}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${xmlText(created.replace(/\.\d+Z$/, 'Z'))}</dcterms:modified>
</cp:coreProperties>`,
    'docProps/app.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Formhand</Application></Properties>`,
  };
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults>
<w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
</w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="595959"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="60"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:customStyle="1" w:styleId="Source"><w:name w:val="Source"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:after="160"/></w:pPr><w:rPr><w:color w:val="595959"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="2F44D0"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`;

/** A file name for the export: `formhand-clips-2026-11-28.docx`. */
export function clipsFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `formhand-clips-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.docx`;
}
