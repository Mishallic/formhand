import { describe, expect, it } from 'vitest';
import { blockImages, blocksToHtml, safeHref, safeImageSrc, type Block } from '../src/rich';

describe('safeHref and safeImageSrc', () => {
  it('let through web links and email only', () => {
    expect(safeHref('https://a.test/x?y=1')).toBe('https://a.test/x?y=1');
    expect(safeHref('mailto:jane@a.test')).toBe('mailto:jane@a.test');
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('JaVaScRiPt:alert(1)')).toBeUndefined();
    expect(safeHref('data:text/html,<b>')).toBeUndefined();
    expect(safeHref('/relative')).toBeUndefined();
  });

  it('let through web and inline images only', () => {
    expect(safeImageSrc('https://a.test/i.png')).toBe('https://a.test/i.png');
    expect(safeImageSrc('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(safeImageSrc('data:text/html;base64,AAAA')).toBeUndefined();
    expect(safeImageSrc('file:///c:/x.png')).toBeUndefined();
  });
});

describe('blocksToHtml', () => {
  it('escapes all text and attributes', () => {
    const html = blocksToHtml(
      [{ type: 'paragraph', inlines: [{ text: '<script>alert(1)</script> & "x"', style: { href: 'https://a.test/?q="><img onerror=x>' } }] }],
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('"><img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;');
  });

  it('keeps run formatting, colours and sizes, and drops unsafe links and colours', () => {
    const html = blocksToHtml([
      {
        type: 'paragraph',
        align: 'right',
        inlines: [
          { text: 'B', style: { bold: true, italic: true, color: 'cc0000', size: 14 } },
          { text: 'L', style: { href: 'javascript:alert(1)' } },
          { text: 'C', style: { color: 'red;background:url(x)' } },
        ],
      },
    ]);
    expect(html).toBe('<p style="text-align:right"><b><i><span style="color:#cc0000;font-size:14pt">B</span></i></b>LC</p>');
  });

  it('shares one link between neighbouring runs', () => {
    const html = blocksToHtml([{ type: 'paragraph', inlines: [{ text: 'a', style: { href: 'https://a.test/' } }, { text: 'b', style: { href: 'https://a.test/', bold: true } }] }]);
    expect(html).toBe('<p><a href="https://a.test/">a<b>b</b></a></p>');
  });

  it('nests lists from their levels', () => {
    const html = blocksToHtml([
      {
        type: 'list',
        start: 3,
        items: [
          { level: 0, ordered: true, inlines: [{ text: 'one' }] },
          { level: 1, ordered: false, inlines: [{ text: 'sub' }] },
          { level: 0, ordered: true, inlines: [{ text: 'two' }] },
        ],
      },
    ]);
    expect(html).toBe('<ol start="3"><li>one<ul><li>sub</li></ul></li><li>two</li></ol>');
  });

  it('writes tables, code, rules, quotes and headings', () => {
    const blocks: Block[] = [
      { type: 'heading', level: 2, inlines: [{ text: 'H' }] },
      { type: 'table', rows: [[{ header: true, blocks: [{ type: 'paragraph', inlines: [{ text: 'T' }] }] }], [{ span: 2, blocks: [] }]] },
      { type: 'pre', text: 'a < b' },
      { type: 'rule' },
      { type: 'paragraph', quote: true, inlines: [{ text: 'Q' }] },
    ];
    expect(blocksToHtml(blocks)).toBe(
      '<h2>H</h2><table border="1" cellpadding="4" style="border-collapse:collapse"><tr><th><p>T</p></th></tr><tr><td colspan="2"></td></tr></table><pre>a &lt; b</pre><hr><blockquote><p>Q</p></blockquote>',
    );
  });

  it('writes images from safe sources only', () => {
    const html = blocksToHtml([{ type: 'paragraph', inlines: [{ image: 0 }, { image: 1 }] }], [
      { src: 'https://a.test/i.png', alt: 'A "logo"', width: 20.4, height: 10 },
      { src: 'javascript:alert(1)', alt: 'bad', width: 1, height: 1 },
    ]);
    expect(html).toBe('<p><img src="https://a.test/i.png" alt="A &quot;logo&quot;" width="20" height="10"></p>');
  });
});

describe('blockImages', () => {
  it('lists every image once, including inside tables and lists', () => {
    expect(
      blockImages([
        { type: 'paragraph', inlines: [{ image: 2 }, { image: 0 }] },
        { type: 'list', items: [{ level: 0, ordered: false, inlines: [{ image: 2 }] }] },
        { type: 'table', rows: [[{ blocks: [{ type: 'paragraph', inlines: [{ image: 1 }] }] }]] },
      ]),
    ).toEqual([2, 0, 1]);
  });
});
