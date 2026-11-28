import type { Clip } from '@formhand/core';
import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { clipsDocx } from '../src/lib/clips';
import { docxText } from '../src/lib/resume';
import { CLIP_TARGET_SITES_LIMIT, loadClips, loadClipTarget, onClipsChanged, saveClips, saveClipTarget } from '../src/lib/settings';

beforeEach(() => {
  fakeBrowser.reset();
});

const clip = (id: string, at: string, text: string): Clip => ({ id, url: `https://site.test/${id}`, title: `Page ${id}`, target: '.post', text, matches: 1, at });

describe('clips in storage', () => {
  it('round-trip and tell listeners when they change', async () => {
    expect(await loadClips()).toEqual([]);
    const seen: Clip[][] = [];
    const stop = onClipsChanged((c) => seen.push(c));
    const clips = [clip('a', '2026-11-28T10:00:00Z', 'Hello')];
    await saveClips(clips);
    expect(await loadClips()).toEqual(clips);
    expect(seen).toEqual([clips]);
    stop();
  });

  it('remember the last class or id per site, for a limited number of sites', async () => {
    expect(await loadClipTarget('a.test')).toBeUndefined();
    await saveClipTarget('a.test', { kind: 'class', value: 'post' });
    await saveClipTarget('a.test', { kind: 'id', value: 'main' });
    expect(await loadClipTarget('a.test')).toEqual({ kind: 'id', value: 'main' });
    for (let i = 0; i < CLIP_TARGET_SITES_LIMIT; i++) await saveClipTarget(`s${i}.test`, { kind: 'class', value: 'x' });
    expect(await loadClipTarget('a.test')).toBeUndefined();
    expect(await loadClipTarget(`s${CLIP_TARGET_SITES_LIMIT - 1}.test`)).toBeDefined();
  });
});

describe('clipsDocx', () => {
  it('makes a Word file that opens, with the clips oldest first', async () => {
    const bytes = clipsDocx([clip('new', '2026-11-28T12:00:00Z', 'Second text'), clip('old', '2026-11-28T09:00:00Z', 'First line\nSecond line')], 'en-GB');
    expect(Object.keys(unzipSync(bytes))[0]).toBe('[Content_Types].xml');
    const text = await docxText(bytes);
    expect(text).toContain('Formhand clips');
    expect(text.indexOf('Page old')).toBeLessThan(text.indexOf('Page new'));
    expect(text).toContain('First line\nSecond line');
    expect(text).toContain('https://site.test/old · .post ·');
  });

  it('puts kept images and formatting into the file', () => {
    const png = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), ext: 'png' as const };
    const rich: Clip = {
      ...clip('r', '2026-11-28T10:00:00Z', 'Logo'),
      blocks: [{ type: 'paragraph', inlines: [{ text: 'Logo', style: { bold: true } }, { image: 0 }] }],
      images: [{ src: 'https://site.test/logo.png', alt: 'Logo', width: 10, height: 10 }],
    };
    const parts = unzipSync(clipsDocx([rich], 'en-GB', new Map([['r:0', png]])));
    expect([...parts['word/media/image1.png']!]).toEqual([...png.bytes]);
    expect(new TextDecoder().decode(parts['word/document.xml'])).toContain('<w:b/>');
  });
});
