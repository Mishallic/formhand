import type { Block } from '@formhand/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { cssColorHex, readRich } from '../src/lib/dom/rich';

beforeEach(() => {
  document.body.innerHTML = '';
});

function rich(html: string, options: { images?: boolean; maxChars?: number } = {}) {
  document.body.innerHTML = `<div id="root">${html}</div>`;
  return readRich([document.getElementById('root')!], { images: options.images ?? false, maxChars: options.maxChars ?? 100_000 });
}

const blocks = (html: string): Block[] => rich(html).blocks;

describe('cssColorHex', () => {
  it('reads rgb and rgba, and skips transparent', () => {
    expect(cssColorHex('rgb(204, 0, 0)')).toBe('cc0000');
    expect(cssColorHex('rgba(0, 128, 255, 1)')).toBe('0080ff');
    expect(cssColorHex('rgb(0 128 255 / 0.9)')).toBe('0080ff');
    expect(cssColorHex('rgba(0, 0, 0, 0)')).toBeUndefined();
    expect(cssColorHex('canvastext')).toBeUndefined();
  });
});

describe('readRich', () => {
  it('turns paragraphs and headings into blocks, collapsing whitespace', () => {
    expect(blocks('<h2>  About\n the   role </h2><p>One <b>bold</b>  word.</p>\n<p>  </p><div>Two</div>')).toEqual([
      { type: 'heading', level: 2, inlines: [{ text: 'About the role' }] },
      { type: 'paragraph', inlines: [{ text: 'One ' }, { text: 'bold', style: { bold: true } }, { text: ' word.' }] },
      { type: 'paragraph', inlines: [{ text: 'Two' }] },
    ]);
  });

  it('keeps inline formatting from tags and from styles', () => {
    const [p] = blocks(
      '<p><i>it</i> <u>un</u> <s>st</s> <code>co</code> x<sup>2</sup> <span style="font-weight: 700">heavy</span> <span style="font-style: italic">slant</span> <span style="text-decoration: underline">line</span></p>',
    );
    expect(p).toEqual({
      type: 'paragraph',
      inlines: [
        { text: 'it', style: { italic: true } },
        { text: ' ' },
        { text: 'un', style: { underline: true } },
        { text: ' ' },
        { text: 'st', style: { strike: true } },
        { text: ' ' },
        { text: 'co', style: { code: true } },
        { text: ' x' },
        { text: '2', style: { sup: true } },
        { text: ' ' },
        { text: 'heavy', style: { bold: true } },
        { text: ' ' },
        { text: 'slant', style: { italic: true } },
        { text: ' ' },
        { text: 'line', style: { underline: true } },
      ],
    });
  });

  it('keeps colours that differ from the text around them, but not very light ones', () => {
    const [p] = blocks('<p><span style="color: rgb(204, 0, 0)">red</span> <span style="color: rgb(250, 250, 250)">white</span></p>');
    expect(p).toMatchObject({ inlines: [{ text: 'red', style: { color: 'cc0000' } }, { text: ' white' }] });
  });

  it('keeps links (safe ones only), with formatting inside them', () => {
    const [p] = blocks('<p><a href="https://northwind.test/jobs">See <b>jobs</b></a> <a href="javascript:alert(1)">bad</a></p>');
    expect(p).toMatchObject({
      inlines: [{ text: 'See ', style: { href: 'https://northwind.test/jobs' } }, { text: 'jobs', style: { bold: true, href: 'https://northwind.test/jobs' } }, { text: ' bad' }],
    });
  });

  it('keeps line breaks, and turns pre into a code block', () => {
    expect(blocks('<p>one<br>two</p><pre>  a\n    b\n</pre>')).toEqual([
      { type: 'paragraph', inlines: [{ text: 'one' }, { br: true }, { text: 'two' }] },
      { type: 'pre', text: '  a\n    b' },
    ]);
  });

  it('flattens nested lists into items with levels', () => {
    expect(blocks('<ol start="3"><li>Three<ul><li>Sub <i>a</i></li></ul></li><li><p>Four</p><p>more</p></li></ol>')).toEqual([
      {
        type: 'list',
        start: 3,
        items: [
          { level: 0, ordered: true, inlines: [{ text: 'Three' }] },
          { level: 1, ordered: false, inlines: [{ text: 'Sub ' }, { text: 'a', style: { italic: true } }] },
          { level: 0, ordered: true, inlines: [{ text: 'Four' }, { br: true }, { text: 'more' }] },
        ],
      },
    ]);
  });

  it('reads tables with header cells and spans', () => {
    expect(blocks('<table><thead><tr><th>Day</th><th>Hours</th></tr></thead><tbody><tr><td colspan="2">Closed <b>Sunday</b></td></tr></tbody></table>')).toEqual([
      {
        type: 'table',
        rows: [
          [
            { header: true, blocks: [{ type: 'paragraph', inlines: [{ text: 'Day', style: { bold: true } }] }] },
            { header: true, blocks: [{ type: 'paragraph', inlines: [{ text: 'Hours', style: { bold: true } }] }] },
          ],
          [{ span: 2, blocks: [{ type: 'paragraph', inlines: [{ text: 'Closed ' }, { text: 'Sunday', style: { bold: true } }] }] }],
        ],
      },
    ]);
  });

  it('keeps quotes, rules and alignment', () => {
    expect(blocks('<blockquote><p>Q</p></blockquote><hr><p style="text-align: center">C</p>')).toEqual([
      { type: 'paragraph', quote: true, inlines: [{ text: 'Q' }] },
      { type: 'rule' },
      { type: 'paragraph', align: 'center', inlines: [{ text: 'C' }] },
    ]);
  });

  it('leaves out hidden parts, scripts and what is typed into fields', () => {
    const out = JSON.stringify(
      blocks(
        '<p>shown</p><p hidden>hidden attr</p><p style="display:none">none</p><p style="visibility:hidden">invisible</p><script>var x="script"</script><style>.a{}</style><p>Name <input value="Jane"> <textarea>secret</textarea> <select><option>Opt</option></select></p>',
      ),
    );
    expect(out).toContain('shown');
    for (const word of ['hidden attr', 'none', 'invisible', 'script', 'Jane', 'secret', 'Opt']) expect(out).not.toContain(word);
  });

  it('lists images only when asked, skipping tracking pixels and unsafe sources', () => {
    const html =
      '<p>Logo <a href="https://northwind.test"><img src="https://northwind.test/logo.png" alt="Northwind" width="120" height="40"></a></p><img src="https://t.test/p.gif" width="1" height="1"><img src="javascript:alert(1)" width="50" height="50">';
    expect(rich(html).images).toEqual([]);
    expect(JSON.stringify(rich(html).blocks)).not.toContain('image');
    const withImages = rich(html, { images: true });
    expect(withImages.images).toEqual([{ src: 'https://northwind.test/logo.png', alt: 'Northwind', width: 120, height: 40 }]);
    expect(withImages.blocks).toEqual([{ type: 'paragraph', inlines: [{ text: 'Logo ' }, { image: 0, href: 'https://northwind.test/' }] }]);
  });

  it('stops at the character limit', () => {
    const out = rich(`<p>${'a'.repeat(50)}</p><p>${'b'.repeat(50)}</p>`, { maxChars: 60 });
    expect(JSON.stringify(out.blocks).match(/b/g)?.length ?? 0).toBeLessThanOrEqual(10);
  });
});
