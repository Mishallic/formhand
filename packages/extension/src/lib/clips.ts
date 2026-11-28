import { clipsDocxFiles, clipsFileName, type Clip, type DocxImage } from '@formhand/core';
import { strToU8, zipSync } from 'fflate';
import { clipImageKey, loadClipImages } from './clip-images';

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A Word file of `clips`, oldest first so it reads in the order they were kept. `images` is by `clipId:index`. */
export function clipsDocx(clips: Clip[], locale?: string, images: Map<string, DocxImage> = new Map()): Uint8Array {
  const ordered = [...clips].sort((a, b) => a.at.localeCompare(b.at));
  const files = clipsDocxFiles(ordered, { locale, image: (clipId, index) => images.get(clipImageKey(clipId, index)) });
  // [Content_Types].xml first, as Word's own files have it.
  const entries = Object.entries(files).sort(([a], [b]) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : 0));
  // Images are compressed already, so they are stored as they are.
  return zipSync(Object.fromEntries(entries.map(([path, data]) => [path, typeof data === 'string' ? strToU8(data) : [data, { level: 0 }]])), { level: 6 });
}

/** Hands the person a Word file of their clips, with their kept images, through the browser's own download. */
export async function downloadClips(clips: Clip[], locale?: string): Promise<string> {
  const withImages = clips.filter((c) => c.images?.length).map((c) => c.id);
  const images = withImages.length ? await loadClipImages(withImages) : new Map<string, DocxImage>();
  const name = clipsFileName();
  const url = URL.createObjectURL(new Blob([clipsDocx(clips, locale, images) as BlobPart], { type: DOCX_TYPE }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Firefox reads the blob after click() returns, so it stays a little while.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return name;
}
