import { CLIP_MAX_CHARS, clipTarget } from '@formhand/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIPPED_ATTR, readClip } from '../src/lib/dom/clip';

beforeEach(() => {
  document.body.innerHTML = '';
  document.title = 'Job post';
});

const read = (input: string, kind: 'class' | 'id' = 'class') => readClip(document, clipTarget(input, kind).selector);

describe('readClip', () => {
  it('copies the text inside an element found by id', () => {
    document.body.innerHTML = '<div id="role"><h2>Designer</h2><p>Oslo, full time</p></div><p>Footer</p>';
    const result = read('role', 'id');
    expect(result).toMatchObject({ matches: 1, truncated: false, title: 'Job post' });
    expect(result.text).toContain('Designer');
    expect(result.text).toContain('Oslo, full time');
    expect(result.text).not.toContain('Footer');
  });

  it('copies every element with the class, in page order, and nested ones once', () => {
    document.body.innerHTML = `
      <div class="card">First</div>
      <div class="card">Second <div class="card">inside</div></div>
      <div class="cards">Not this</div>`;
    const result = read('card');
    expect(result.matches).toBe(2);
    expect(result.text.indexOf('First')).toBeLessThan(result.text.indexOf('Second'));
    expect(result.text.match(/inside/g)).toHaveLength(1);
    expect(result.text).not.toContain('Not this');
  });

  it('needs every class when given several', () => {
    document.body.innerHTML = '<p class="note">one</p><p class="note big">two</p>';
    expect(read('note big').text).toBe('two');
  });

  it('never copies what is typed into form fields', () => {
    document.body.innerHTML = '<form class="box"><label>Name <input value="Jane"></label><input type="password" value="hunter2"></form>';
    const { text } = read('box');
    expect(text).toContain('Name');
    expect(text).not.toContain('Jane');
    expect(text).not.toContain('hunter2');
  });

  it('reports no match without touching the page', () => {
    document.body.innerHTML = '<div class="a">x</div>';
    expect(read('missing')).toMatchObject({ matches: 0, text: '' });
    expect(document.querySelector(`[${CLIPPED_ATTR}]`)).toBeNull();
  });

  it('cuts very long text and says so', () => {
    document.body.innerHTML = `<div id="long">${'a'.repeat(CLIP_MAX_CHARS + 10)}</div>`;
    const result = read('#long', 'class');
    expect(result.truncated).toBe(true);
    expect(result.text).toHaveLength(CLIP_MAX_CHARS);
  });

  it('outlines what it copied for a moment', () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = '<div class="a">x</div>';
      read('a');
      expect(document.querySelector('.a')!.hasAttribute(CLIPPED_ATTR)).toBe(true);
      vi.runAllTimers();
      expect(document.querySelector('.a')!.hasAttribute(CLIPPED_ATTR)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns a selector the page can’t take into a plain message', () => {
    expect(() => readClip(document, '.[')).toThrow('Check the class or id');
  });
});
