import { clipParagraphs, type Clip } from './clip';
import { safeHref, type Align, type Block, type Inline, type RunStyle } from './rich';

/** An image's bytes, ready for the Word file: PNG, JPEG or GIF only (Word's safe set). */
export interface DocxImage {
  bytes: Uint8Array;
  ext: 'png' | 'jpeg' | 'gif';
}

export interface DocxOptions {
  title?: string;
  /** When the file is made, ISO; defaults to now. */
  created?: string;
  /** Locale for the dates written in the file. */
  locale?: string;
  /** An image's bytes, by clip id and image index; undefined writes the image's description instead. */
  image?: (clipId: string, index: number) => DocxImage | undefined;
}

// A4 with 1-inch margins: the widest an image can be, in EMU (914,400 to the inch).
const EMU_PER_PX = 9525;
const MAX_IMAGE_WIDTH = 9026 * 635; // 9,026 twips of text width
const MAX_IMAGE_HEIGHT = 8 * 914400;

/** XML text: escaped, and without characters XML 1.0 forbids. */
export function xmlText(value: string): string {
  return (
    value
      // Control characters other than tab and newlines, U+FFFE/U+FFFF, and (with the u flag) lone surrogates.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿\uD800-\uDFFF]/gu, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  );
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

const BULLETS = ['•', '◦', '▪'];
const NUMBER_FORMATS = ['decimal', 'lowerLetter', 'lowerRoman'];

/** Builds one document: keeps the relationships, media and list numbering as it goes. */
class DocxWriter {
  private readonly rels: string[] = [];
  private readonly linkIds = new Map<string, string>();
  readonly media: Record<string, Uint8Array> = {};
  private readonly mediaTypes = new Set<DocxImage['ext']>();
  private readonly abstractNums: string[] = [];
  private readonly nums: string[] = [];
  private drawingId = 0;

  constructor(private readonly options: DocxOptions) {}

  private link(href: string): string {
    let id = this.linkIds.get(href);
    if (!id) {
      id = `rLink${this.linkIds.size + 1}`;
      this.linkIds.set(href, id);
      this.rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlText(href)}" TargetMode="External"/>`);
    }
    return id;
  }

  /** A run of text with its formatting. Tabs and line breaks become Word's own. */
  text(text: string, style: RunStyle = {}, force: RunStyle = {}): string {
    const s = { ...style, ...force };
    const props = [
      s.href ? '<w:rStyle w:val="Hyperlink"/>' : '',
      s.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '',
      s.bold ? '<w:b/>' : '',
      s.italic ? '<w:i/>' : '',
      s.strike ? '<w:strike/>' : '',
      s.color && /^[0-9a-f]{6}$/i.test(s.color) ? `<w:color w:val="${s.color.toUpperCase()}"/>` : '',
      s.size && s.size > 0 ? `<w:sz w:val="${Math.round(s.size * 2)}"/><w:szCs w:val="${Math.round(s.size * 2)}"/>` : '',
      s.underline ? '<w:u w:val="single"/>' : '',
      s.sup ? '<w:vertAlign w:val="superscript"/>' : s.sub ? '<w:vertAlign w:val="subscript"/>' : '',
    ].join('');
    const body = text
      .split('\n')
      .map((line, i) =>
        (i ? '<w:br/>' : '') +
        line
          .split('\t')
          .map((part, j) => (j ? '<w:tab/>' : '') + (part ? `<w:t xml:space="preserve">${xmlText(part)}</w:t>` : ''))
          .join(''),
      )
      .join('');
    return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${body}</w:r>`;
  }

  private image(clip: Clip, index: number): string {
    const meta = clip.images?.[index];
    const data = this.options.image?.(clip.id, index);
    if (!meta) return '';
    if (!data) return meta.alt.trim() ? this.text(`[Image: ${meta.alt.trim()}]`, { italic: true, color: '595959' }) : '';
    this.drawingId += 1;
    const id = this.drawingId;
    const name = `image${id}.${data.ext}`;
    this.media[`word/media/${name}`] = data.bytes;
    this.mediaTypes.add(data.ext);
    const rel = `rImg${id}`;
    this.rels.push(`<Relationship Id="${rel}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`);
    let cx = Math.max(1, Math.round(meta.width * EMU_PER_PX));
    let cy = Math.max(1, Math.round(meta.height * EMU_PER_PX));
    const scale = Math.min(1, MAX_IMAGE_WIDTH / cx, MAX_IMAGE_HEIGHT / cy);
    cx = Math.round(cx * scale);
    cy = Math.round(cy * scale);
    const alt = xmlText(meta.alt);
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${alt}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}" descr="${alt}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }

  /** Runs for inlines; neighbouring runs with the same link share one hyperlink. */
  inlines(clip: Clip, inlines: Inline[], force: RunStyle = {}): string {
    let out = '';
    let group = '';
    let groupHref: string | undefined;
    const flush = () => {
      if (group) out += groupHref ? `<w:hyperlink r:id="${this.link(groupHref)}" w:history="1">${group}</w:hyperlink>` : group;
      group = '';
    };
    for (const inline of inlines) {
      const href = 'text' in inline ? safeHref(inline.style?.href) : 'image' in inline ? safeHref(inline.href) : undefined;
      if (href !== groupHref) {
        flush();
        groupHref = href;
      }
      if ('text' in inline) group += this.text(inline.text, { ...inline.style, href }, force);
      else if ('br' in inline) group += '<w:r><w:br/></w:r>';
      else group += this.image(clip, inline.image);
    }
    flush();
    return out;
  }

  /** A paragraph; `props` are already in Word's required order. */
  paragraph(content: string, props: { style?: string; numbering?: [number, number]; border?: boolean; align?: Align } = {}): string {
    const pPr = [
      props.style ? `<w:pStyle w:val="${props.style}"/>` : '',
      props.numbering ? `<w:numPr><w:ilvl w:val="${props.numbering[1]}"/><w:numId w:val="${props.numbering[0]}"/></w:numPr>` : '',
      props.border ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="B9BFCB"/></w:pBdr>' : '',
      props.align ? `<w:jc w:val="${props.align === 'justify' ? 'both' : props.align}"/>` : '',
    ].join('');
    return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${content}</w:p>`;
  }

  /** A numbering definition for one list: each level numbered or bulleted as the list has it. */
  private numbering(items: { level: number; ordered: boolean }[], start = 1): number {
    const kinds: boolean[] = [];
    for (const item of items) kinds[Math.min(8, item.level)] ??= item.ordered;
    const id = this.abstractNums.length + 1;
    const levels = Array.from({ length: 9 }, (_, level) => {
      const ordered = kinds[level] ?? kinds.find((k) => k !== undefined) ?? false;
      const indent = 720 * (level + 1);
      const format = ordered
        ? `<w:start w:val="${level === 0 ? Math.max(0, Math.round(start)) : 1}"/><w:numFmt w:val="${NUMBER_FORMATS[level % 3]}"/><w:lvlText w:val="%${level + 1}."/>`
        : `<w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${BULLETS[level % 3]}"/>`;
      return `<w:lvl w:ilvl="${level}">${format}<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${indent}" w:hanging="360"/></w:pPr></w:lvl>`;
    }).join('');
    this.abstractNums.push(`<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="multilevel"/>${levels}</w:abstractNum>`);
    this.nums.push(`<w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`);
    return id;
  }

  /** Word for blocks. Headings go one level down, under the clip's own Heading 1; tables inside tables become paragraphs. */
  blocks(clip: Clip, blocks: Block[], inTable = false): string {
    return blocks
      .map((block) => {
        switch (block.type) {
          case 'paragraph':
            return this.paragraph(this.inlines(clip, block.inlines), { style: block.quote ? 'Quote' : undefined, align: block.align });
          case 'heading':
            return this.paragraph(this.inlines(clip, block.inlines), { style: `Heading${Math.min(6, block.level + 1)}`, align: block.align });
          case 'list': {
            const id = this.numbering(block.items, block.start);
            return block.items.map((item) => this.paragraph(this.inlines(clip, item.inlines), { numbering: [id, Math.min(8, item.level)] })).join('');
          }
          case 'table':
            return inTable ? this.tableAsParagraphs(clip, block) : this.table(clip, block);
          case 'pre':
            return this.paragraph(this.text(block.text), { style: 'Code' });
          case 'rule':
            return this.paragraph('', { border: true });
        }
      })
      .join('');
  }

  private tableAsParagraphs(clip: Clip, table: Extract<Block, { type: 'table' }>): string {
    return table.rows.map((row) => row.map((cell) => this.blocks(clip, cell.blocks, true)).join('')).join('');
  }

  private table(clip: Clip, table: Extract<Block, { type: 'table' }>): string {
    const columns = Math.max(1, ...table.rows.map((row) => row.reduce((n, cell) => n + Math.max(1, cell.span ?? 1), 0)));
    const width = Math.floor(9026 / columns);
    const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="B9BFCB"/>`;
    const rows = table.rows
      .map((row) => {
        const header = row.length > 0 && row.every((cell) => cell.header);
        let used = 0;
        const cells = row.map((cell) => {
          const span = Math.max(1, Math.min(cell.span ?? 1, columns - used));
          used += span;
          // Header cells are bold, as browsers show them.
          let content = cell.header
            ? cell.blocks.map((b) => (b.type === 'paragraph' ? this.paragraph(this.inlines(clip, b.inlines, { bold: true }), { align: b.align }) : this.blocks(clip, [b], true))).join('')
            : this.blocks(clip, cell.blocks, true);
          // Every cell needs at least one paragraph, and must end with one.
          if (!content.endsWith('</w:p>')) content += '<w:p/>';
          return `<w:tc><w:tcPr><w:tcW w:w="${width * span}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}</w:tcPr>${content}</w:tc>`;
        });
        // A short row is padded so every row fills the grid.
        for (; used < columns; used++) cells.push(`<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`);
        return `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells.join('')}</w:tr>`;
      })
      .join('');
    const grid = `<w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(columns)}</w:tblGrid>`;
    const props = `<w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>`;
    // A paragraph after the table keeps two tables in a row from merging.
    return `<w:tbl>${props}${grid}${rows}</w:tbl><w:p/>`;
  }

  /** The heading, source line and content of one clip. */
  clip(clip: Clip): string {
    const out: string[] = [];
    out.push(this.paragraph(this.text(clip.title.trim() || hostOf(clip.url) || 'Untitled page'), { style: 'Heading1' }));
    const href = safeHref(clip.url);
    const source = href && /^https?:/.test(href) ? `<w:hyperlink r:id="${this.link(href)}" w:history="1">${this.text(clip.url, { href })}</w:hyperlink>` : this.text(clip.url);
    out.push(this.paragraph(source + this.text(` · ${clip.target} · ${formatDate(clip.at, this.options.locale)}`), { style: 'Source' }));
    if (clip.blocks?.length) out.push(this.blocks(clip, clip.blocks));
    else for (const line of clipParagraphs(clip.text)) out.push(this.paragraph(line ? this.text(line) : ''));
    return out.join('');
  }

  relationships(): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
${this.rels.join('\n')}
</Relationships>`;
  }

  numberingXml(): string {
    // Word wants every abstractNum before the first num.
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${this.abstractNums.join('')}${this.nums.join('')}</w:numbering>`;
  }

  contentTypes(): string {
    const media = [...this.mediaTypes].map((ext) => `<Default Extension="${ext}" ContentType="image/${ext}"/>`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
${media}
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;
  }
}

/**
 * The files of a Word document holding `clips` in the order given: a title, then each
 * clip under a heading (the page's title), with where and when it came from, and its
 * content with the formatting it was clipped with. Returned as path → XML or bytes,
 * ready to be zipped.
 */
export function clipsDocxFiles(clips: Clip[], options: DocxOptions = {}): Record<string, string | Uint8Array> {
  const title = options.title ?? 'Formhand clips';
  const created = options.created ?? new Date().toISOString();
  const writer = new DocxWriter(options);
  const body: string[] = [];

  body.push(writer.paragraph(writer.text(title), { style: 'Title' }));
  body.push(writer.paragraph(writer.text(`${clips.length} ${clips.length === 1 ? 'clip' : 'clips'}, saved ${formatDate(created, options.locale)}`), { style: 'Subtitle' }));
  for (const clip of clips) body.push(writer.clip(clip));

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
<w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body>
</w:document>`;
  const stamp = xmlText(created.replace(/\.\d+Z$/, 'Z'));

  return {
    '[Content_Types].xml': writer.contentTypes(),
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`,
    'word/_rels/document.xml.rels': writer.relationships(),
    'word/document.xml': document,
    'word/styles.xml': STYLES,
    'word/numbering.xml': writer.numberingXml(),
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${xmlText(title)}</dc:title><dc:creator>Formhand</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>
</cp:coreProperties>`,
    'docProps/app.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Formhand</Application></Properties>`,
    ...writer.media,
  };
}

const heading = (level: number, size: number) =>
  `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${level === 1 ? 360 : 240}" w:after="60"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults>
<w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
</w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="595959"/></w:rPr></w:style>
${heading(1, 32)}
${heading(2, 28)}
${heading(3, 25)}
${heading(4, 23)}
${heading(5, 22)}
${heading(6, 22)}
<w:style w:type="paragraph" w:customStyle="1" w:styleId="Source"><w:name w:val="Source"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:after="160"/></w:pPr><w:rPr><w:color w:val="595959"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="B9BFCB"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="404040"/></w:rPr></w:style>
<w:style w:type="paragraph" w:customStyle="1" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F2F3F6"/><w:spacing w:after="160" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="2F44D0"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`;
