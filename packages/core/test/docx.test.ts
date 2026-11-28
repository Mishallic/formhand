import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Clip } from '../src/clip';
import { clipsDocxFiles, type DocxImage } from '../src/docx';
import type { Block } from '../src/rich';

const clip = (over: Partial<Clip> = {}): Clip => ({
  id: 'c1',
  url: 'https://jobs.example.com/42?a=1&b=2',
  title: 'Senior <designer> & co',
  target: '.job',
  text: 'About the role\n\nYou will\tdesign things.',
  matches: 1,
  at: '2026-11-28T10:00:00.000Z',
  ...over,
});

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function parse(xml: string | Uint8Array | undefined): Document {
  expect(typeof xml).toBe('string');
  const doc = new new JSDOM('').window.DOMParser().parseFromString(xml as string, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc;
}

function xmlParts(files: Record<string, string | Uint8Array>): string[] {
  return Object.entries(files)
    .filter(([path]) => path.endsWith('.xml') || path.endsWith('.rels'))
    .map(([, xml]) => xml as string);
}

/** Each body paragraph: its style, list level and text, in order. */
function paragraphs(files: Record<string, string | Uint8Array>) {
  const doc = parse(files['word/document.xml']);
  return [...doc.getElementsByTagNameNS(W, 'p')].map((p) => ({
    style: p.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttribute('w:val') ?? '',
    level: p.getElementsByTagNameNS(W, 'ilvl')[0]?.getAttribute('w:val'),
    numId: p.getElementsByTagNameNS(W, 'numId')[0]?.getAttribute('w:val'),
    text: [...p.getElementsByTagName('*')].map((n) => (n.localName === 't' ? n.textContent : n.localName === 'tab' ? '\t' : n.localName === 'br' ? '\n' : '')).join(''),
    xml: p.outerHTML,
  }));
}

describe('clipsDocxFiles with plain clips', () => {
  it('writes well-formed XML for every part', () => {
    const files = clipsDocxFiles([clip(), clip({ id: 'c2', url: 'javascript:alert(1)', title: '' })], { created: '2026-11-28T12:00:00.000Z' });
    expect(Object.keys(files).sort()).toEqual(
      ['[Content_Types].xml', '_rels/.rels', 'docProps/app.xml', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/numbering.xml', 'word/styles.xml'].sort(),
    );
    for (const xml of xmlParts(files)) parse(xml);
  });

  it('puts each clip under its page title, with its source, in the order given', () => {
    const files = clipsDocxFiles([clip(), clip({ id: 'c2', title: 'Second', text: 'B' })], { created: '2026-11-28T12:00:00.000Z', locale: 'en-GB' });
    const ps = paragraphs(files);
    expect(ps[0]).toMatchObject({ style: 'Title', text: 'Formhand clips' });
    expect(ps[1]!.text).toMatch(/^2 clips, saved /);
    expect(ps.filter((p) => p.style === 'Heading1').map((p) => p.text)).toEqual(['Senior <designer> & co', 'Second']);
    expect(ps[3]!.style).toBe('Source');
    expect(ps[3]!.text).toContain('https://jobs.example.com/42?a=1&b=2 · .job · ');
    expect(ps.slice(4, 7).map((p) => p.text)).toEqual(['About the role', '', 'You will\tdesign things.']);
  });

  it('links web pages only', () => {
    const files = clipsDocxFiles([clip(), clip({ id: 'c2', url: 'javascript:alert(1)' })]);
    const rels = parse(files['word/_rels/document.xml.rels']);
    const links = [...rels.getElementsByTagName('Relationship')].filter((r) => r.getAttribute('TargetMode') === 'External');
    expect(links.map((l) => l.getAttribute('Target'))).toEqual(['https://jobs.example.com/42?a=1&b=2']);
    expect(files['word/document.xml']).toContain(`r:id="${links[0]!.getAttribute('Id')}"`);
  });

  it('drops characters XML cannot hold', () => {
    const files = clipsDocxFiles([clip({ text: 'bell\u0007 and form\u000c feed 😀\uD800' })]);
    parse(files['word/document.xml']);
    expect(files['word/document.xml']).toContain('bell and form feed 😀<');
  });

  it('says so when there is one clip', () => {
    expect(clipsDocxFiles([clip()])['word/document.xml']).toContain('1 clip, saved');
  });
});

describe('clipsDocxFiles with formatting', () => {
  const blocks: Block[] = [
    { type: 'heading', level: 1, inlines: [{ text: 'About the role' }] },
    {
      type: 'paragraph',
      align: 'center',
      inlines: [
        { text: 'Bold', style: { bold: true } },
        { text: ' and ' },
        { text: 'red', style: { color: 'cc0000', size: 18, italic: true, underline: true } },
        { text: ' ' },
        { text: 'link', style: { href: 'https://northwind.test/jobs' } },
        { text: ' text', style: { href: 'https://northwind.test/jobs', bold: true } },
        { text: ' bad', style: { href: 'javascript:alert(1)' } },
        { br: true },
        { text: 'x', style: { sup: true, code: true, strike: true } },
      ],
    },
    {
      type: 'list',
      start: 3,
      items: [
        { level: 0, ordered: true, inlines: [{ text: 'Three' }] },
        { level: 1, ordered: false, inlines: [{ text: 'Nested bullet' }] },
        { level: 0, ordered: true, inlines: [{ text: 'Four' }] },
      ],
    },
    { type: 'list', items: [{ level: 0, ordered: true, inlines: [{ text: 'Restarts at one' }] }] },
    {
      type: 'table',
      rows: [
        [
          { header: true, blocks: [{ type: 'paragraph', inlines: [{ text: 'Day' }] }] },
          { header: true, blocks: [{ type: 'paragraph', inlines: [{ text: 'Hours' }] }] },
        ],
        [{ span: 2, blocks: [{ type: 'paragraph', inlines: [{ text: 'Closed' }] }] }],
        [{ blocks: [] }],
      ],
    },
    { type: 'pre', text: 'const a = 1;\n  return a;' },
    { type: 'rule' },
    { type: 'paragraph', quote: true, inlines: [{ text: 'Quoted' }] },
  ];
  const files = clipsDocxFiles([clip({ blocks })]);
  const ps = paragraphs(files);
  const find = (text: string) => ps.find((p) => p.text === text)!;

  it('writes well-formed XML', () => {
    for (const xml of xmlParts(files)) parse(xml);
  });

  it('puts the clip’s headings one level under the clip’s own heading', () => {
    expect(find('About the role').style).toBe('Heading2');
  });

  it('keeps bold, italic, underline, colour, size, alignment, sup, code and strike, in Word’s order', () => {
    const p = ps.find((x) => x.text.startsWith('Bold and red'))!;
    expect(p.xml).toContain('<w:jc w:val="center"/>');
    expect(p.xml).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Bold</w:t>');
    expect(p.xml).toContain('<w:rPr><w:i/><w:color w:val="CC0000"/><w:sz w:val="36"/><w:szCs w:val="36"/><w:u w:val="single"/></w:rPr>');
    expect(p.xml).toContain('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:strike/><w:vertAlign w:val="superscript"/>');
    expect(p.text).toContain('bad\nx');
  });

  it('joins neighbouring runs with the same link into one hyperlink, and drops unsafe links', () => {
    const doc = parse(files['word/document.xml']);
    const links = [...doc.getElementsByTagNameNS(W, 'hyperlink')];
    const body = links.map((l) => [...l.getElementsByTagNameNS(W, 't')].map((t) => t.textContent).join(''));
    expect(body).toContain('link text');
    expect(body.join('')).not.toContain('bad');
    const rels = files['word/_rels/document.xml.rels'] as string;
    expect(rels.match(/northwind\.test\/jobs/g)).toHaveLength(1);
    expect(rels).not.toContain('javascript');
  });

  it('numbers lists with Word’s numbering, nested levels and separate lists apart', () => {
    expect(find('Three')).toMatchObject({ level: '0' });
    expect(find('Nested bullet')).toMatchObject({ level: '1', numId: find('Three').numId });
    expect(find('Restarts at one').numId).not.toBe(find('Three').numId);
    const numbering = parse(files['word/numbering.xml']);
    const abstract = [...numbering.getElementsByTagNameNS(W, 'abstractNum')];
    expect(abstract).toHaveLength(2);
    const level = (a: Element, n: number) => [...a.getElementsByTagNameNS(W, 'lvl')][n]!;
    const fmt = (l: Element) => l.getElementsByTagNameNS(W, 'numFmt')[0]!.getAttribute('w:val');
    expect(fmt(level(abstract[0]!, 0))).toBe('decimal');
    expect(level(abstract[0]!, 0).getElementsByTagNameNS(W, 'start')[0]!.getAttribute('w:val')).toBe('3');
    expect(fmt(level(abstract[0]!, 1))).toBe('bullet');
    // Every abstractNum comes before the first num.
    const order = [...numbering.documentElement.children].map((c) => c.localName);
    expect(order.lastIndexOf('abstractNum')).toBeLessThan(order.indexOf('num'));
  });

  it('writes tables with a full grid, bold headers, spans and no empty cells', () => {
    const doc = parse(files['word/document.xml']);
    const table = doc.getElementsByTagNameNS(W, 'tbl')[0]!;
    expect(table.getElementsByTagNameNS(W, 'gridCol')).toHaveLength(2);
    const rows = [...table.getElementsByTagNameNS(W, 'tr')];
    expect(rows[0]!.getElementsByTagNameNS(W, 'tblHeader')).toHaveLength(1);
    expect(rows[0]!.getElementsByTagNameNS(W, 'b')).toHaveLength(2);
    expect(rows[1]!.getElementsByTagNameNS(W, 'gridSpan')[0]!.getAttribute('w:val')).toBe('2');
    for (const cell of table.getElementsByTagNameNS(W, 'tc')) expect(cell.lastElementChild!.localName).toBe('p');
    expect(rows[2]!.getElementsByTagNameNS(W, 'tc')).toHaveLength(2);
  });

  it('keeps code blocks line by line, rules and quotes', () => {
    expect(find('const a = 1;\n  return a;').style).toBe('Code');
    expect(ps.some((p) => p.xml.includes('<w:pBdr>'))).toBe(true);
    expect(find('Quoted').style).toBe('Quote');
  });
});

describe('clipsDocxFiles with images', () => {
  const png: DocxImage = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), ext: 'png' };
  const withImages = clip({
    blocks: [{ type: 'paragraph', inlines: [{ image: 0, href: 'https://northwind.test' }, { image: 1 }, { image: 2 }] }],
    images: [
      { src: 'https://northwind.test/logo.png', alt: 'Northwind logo', width: 200, height: 50 },
      { src: 'https://northwind.test/huge.png', alt: 'Huge', width: 4000, height: 1000 },
      { src: 'https://northwind.test/gone.png', alt: 'Team photo', width: 300, height: 200 },
    ],
  });
  const files = clipsDocxFiles([withImages], { image: (id, i) => (id === 'c1' && i < 2 ? png : undefined) });

  it('embeds the images it has, with their description, and declares their type', () => {
    for (const xml of xmlParts(files)) parse(xml);
    expect(files['word/media/image1.png']).toBe(png.bytes);
    expect(files['word/media/image2.png']).toBe(png.bytes);
    expect(files['[Content_Types].xml']).toContain('<Default Extension="png" ContentType="image/png"/>');
    const rels = files['word/_rels/document.xml.rels'] as string;
    expect(rels).toContain('Target="media/image1.png"');
    const doc = files['word/document.xml'] as string;
    expect(doc).toContain('descr="Northwind logo"');
    // 200 × 50 CSS pixels at 9,525 EMU each.
    expect(doc).toContain('<wp:extent cx="1905000" cy="476250"/>');
    // A linked image sits inside the link.
    expect(doc).toMatch(/<w:hyperlink [^>]+><w:r><w:drawing>/);
  });

  it('shrinks an image wider than the page, keeping its shape', () => {
    const extents = [...(files['word/document.xml'] as string).matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    const [cx, cy] = extents[1]!;
    expect(cx).toBe(9026 * 635);
    expect(cx / cy).toBeCloseTo(4, 2);
  });

  it('writes the description of an image it couldn’t get', () => {
    expect(files['word/document.xml']).toContain('[Image: Team photo]');
    expect(files['word/media/image3.png']).toBeUndefined();
  });
});
