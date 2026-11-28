import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { clipParagraphs, clipsFileName, clipTarget, cssEscape } from '../src/clip';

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

describe('clipsFileName', () => {
  it('is dated', () => {
    expect(clipsFileName(new Date(2026, 10, 8))).toBe('formhand-clips-2026-11-08.docx');
  });
});
