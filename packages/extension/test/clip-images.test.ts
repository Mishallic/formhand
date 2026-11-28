import { describe, expect, it, vi } from 'vitest';
import { fetchWordImage, fetchWordImages, IMAGE_MAX_BYTES, wordImageType } from '../src/lib/clip-images';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const image = (src: string) => ({ src, alt: '', width: 10, height: 10 });

describe('wordImageType', () => {
  it('knows PNG, JPEG and GIF by their first bytes, and nothing else', () => {
    expect(wordImageType(PNG)).toBe('png');
    expect(wordImageType(JPEG)).toBe('jpeg');
    expect(wordImageType(GIF)).toBe('gif');
    expect(wordImageType(new TextEncoder().encode('RIFF....WEBP'))).toBeUndefined();
    expect(wordImageType(new TextEncoder().encode('<svg xmlns='))).toBeUndefined();
  });
});

describe('fetchWordImage', () => {
  it('downloads with the person’s cookies and keeps a PNG as it is', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(PNG, { headers: { 'content-type': 'image/png' } }));
    const got = await fetchWordImage(image('https://a.test/i.png'));
    expect(got?.ext).toBe('png');
    expect([...got!.bytes]).toEqual([...PNG]);
    expect(fetchMock).toHaveBeenCalledWith('https://a.test/i.png', expect.objectContaining({ credentials: 'include' }));
  });

  it('gives up on errors, empty files and files over the limit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('nope', { status: 404 }));
    expect(await fetchWordImage(image('https://a.test/404.png'))).toBeUndefined();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(new Uint8Array()));
    expect(await fetchWordImage(image('https://a.test/empty.png'))).toBeUndefined();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(PNG, { headers: { 'content-length': String(IMAGE_MAX_BYTES + 1) } }));
    expect(await fetchWordImage(image('https://a.test/huge.png'))).toBeUndefined();
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await fetchWordImage(image('https://a.test/offline.png'))).toBeUndefined();
  });

  it('downloads several, keeping their order and leaving out the ones that failed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('bad')) return new Response('', { status: 500 });
      return new Response(url.endsWith('jpg') ? JPEG : GIF);
    });
    const got = await fetchWordImages(['https://a.test/1.jpg', 'https://a.test/bad', 'https://a.test/3.gif', 'https://a.test/4.jpg', 'https://a.test/5.gif'].map(image));
    expect(got.map((g) => g?.ext)).toEqual(['jpeg', undefined, 'gif', 'jpeg', 'gif']);
  });
});
