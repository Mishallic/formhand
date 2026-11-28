import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { clipParagraphs, clipsDocxFiles, clipsFileName, clipTarget, cssEscape, type Clip } from '../src/clip';

describe('clipTarget', () => {
  it('reads a bare name as the chosen kind', () => {
    expect(clipTarget('article-body', 'class')).toEqual({ selector: '.article-body', label: '.article-body' });
    expect(clipTarget('main', 'id')).toEqual({ selector: '#main', label: '#main' });
  });

  it('lets a leading . or # pick the kind', () => {
    expect(clipTarget('#content', 'class')).toEqual({ selector: '#content', label: '#content' });
    expect(clipTarget('.post', 'id')).toEqual({ selector: '.post', label: '.post' });
  });

  it('takes several classes as an element that has all of them', () => {
    expect(clipTarget('card  body', 'class').selector).toBe('.card.body');
    expect(clipTarget('.card.body', 'class').label).toBe('.card.body');
  });

  it('takes a pasted attribute', () => {
    expect(clipTarget('class="card body"', 'id').selector).toBe('.card.body');
    expect(clipTarget("id='job-42'", 'class').selector).toBe('#job-42');
    expect(clipTarget('ID=summary', 'class').selector).toBe('#summary');
  });

  it('escapes what the person typed, so it is never read as other CSS', () => {
    expect(clipTarget('2col', 'class').selector).toBe('.\\32 col');
    expect(clipTarget('md:w-1/2', 'class').selector).toBe('.md\\:w-1\\/2');
    expect(clipTarget('a,b', 'id').selector).toBe('#a\\,b');
    // The selector works in a real DOM.
    const { document } = new JSDOM('<div class="md:w-1/2">x</div><div id="2nd">y</div>').window;
    expect(document.querySelector(clipTarget('md:w-1/2', 'class').selector)?.textContent).toBe('x');
    expect(document.querySelector(clipTarget('2nd', 'id').selector)?.textContent).toBe('y');
  });

  it('says what is wrong with an empty name or an id with spaces', () => {
    expect(() => clipTarget('  ', 'class')).toThrow('Type the class');
    expect(() => clipTarget('#', 'class')).toThrow('Type the id');
    expect(() => clipTarget('two words', 'id')).toThrow('An id has no spaces');
  });
});

describe('cssEscape', () => {
  it('matches CSS.escape for the usual cases', () => {
    expect(cssEscape('-')).toBe('\\-');
    expect(cssEscape('-1a')).toBe('-\\31 a');
    expect(cssEscape('café_x')).toBe('café_x');
    expect(cssEscape('a\0b')).toBe('a�b');
  });
});

describe('clipParagraphs', () => {
  it('keeps one blank line between blocks and trims the ends', () => {
    expect(clipParagraphs('\nOne  \r\nTwo\n\n\n\nThree\n\n')).toEqual(['One', 'Two', '', 'Three']);
  });
});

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

function parse(xml: string): Document {
  const doc = new new JSDOM('').window.DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc;
}

describe('clipsDocxFiles', () => {
  it('writes well-formed XML for every part', () => {
    const files = clipsDocxFiles([clip(), clip({ id: 'c2', url: 'javascript:alert(1)', title: '' })], { created: '2026-11-28T12:00:00.000Z' });
    expect(Object.keys(files).sort()).toEqual(
      ['[Content_Types].xml', '_rels/.rels', 'docProps/app.xml', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/styles.xml'].sort(),
    );
    for (const xml of Object.values(files)) parse(xml);
  });

  it('puts each clip under its page title, with its source, in the order given', () => {
    const files = clipsDocxFiles([clip(), clip({ id: 'c2', title: 'Second', text: 'B' })], { created: '2026-11-28T12:00:00.000Z', locale: 'en-GB' });
    const doc = parse(files['word/document.xml']!);
    const paragraphs = [...doc.getElementsByTagName('w:p')].map((p) => ({
      style: p.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val') ?? '',
      text: [...p.getElementsByTagName('*')].map((n) => (n.localName === 't' ? n.textContent : n.localName === 'tab' ? '\t' : '')).join(''),
    }));
    expect(paragraphs[0]).toEqual({ style: 'Title', text: 'Formhand clips' });
    expect(paragraphs[1]!.text).toMatch(/^2 clips, saved /);
    expect(paragraphs.filter((p) => p.style === 'Heading1').map((p) => p.text)).toEqual(['Senior <designer> & co', 'Second']);
    expect(paragraphs[3]).toMatchObject({ style: 'Source' });
    expect(paragraphs[3]!.text).toContain('https://jobs.example.com/42?a=1&b=2 · .job · ');
    expect(paragraphs.slice(4, 7).map((p) => p.text)).toEqual(['About the role', '', 'You will\tdesign things.']);
  });

  it('links web pages only', () => {
    const files = clipsDocxFiles([clip(), clip({ id: 'c2', url: 'javascript:alert(1)' })]);
    const rels = parse(files['word/_rels/document.xml.rels']!);
    const links = [...rels.getElementsByTagName('Relationship')].filter((r) => r.getAttribute('TargetMode') === 'External');
    expect(links.map((l) => l.getAttribute('Target'))).toEqual(['https://jobs.example.com/42?a=1&b=2']);
    expect(files['word/document.xml']).toContain(`r:id="${links[0]!.getAttribute('Id')}"`);
  });

  it('drops characters XML cannot hold', () => {
    const files = clipsDocxFiles([clip({ text: 'bell\u0007 and form\u000c feed 😀\uD800' })]);
    parse(files['word/document.xml']!);
    expect(files['word/document.xml']).toContain('bell and form feed 😀<');
  });

  it('says so when there is one clip', () => {
    expect(clipsDocxFiles([clip()])['word/document.xml']).toContain('1 clip, saved');
  });
});

describe('clipsFileName', () => {
  it('is dated', () => {
    expect(clipsFileName(new Date(2026, 10, 8))).toBe('formhand-clips-2026-11-08.docx');
  });
});
