import { clipsDocxFiles, clipsFileName, type Clip } from '@formhand/core';
import { strToU8, zipSync } from 'fflate';

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A Word file of `clips`, oldest first so it reads in the order they were kept. */
export function clipsDocx(clips: Clip[], locale?: string): Uint8Array {
  const ordered = [...clips].sort((a, b) => a.at.localeCompare(b.at));
  const files = clipsDocxFiles(ordered, { locale });
  // [Content_Types].xml first, as Word's own files have it.
  const entries = Object.entries(files).sort(([a], [b]) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : 0));
  return zipSync(Object.fromEntries(entries.map(([path, data]) => [path, typeof data === 'string' ? strToU8(data) : data])), { level: 6 });
}

/** Hands the person a Word file of their clips through the browser's own download. */
export function downloadClips(clips: Clip[], locale?: string): string {
  const name = clipsFileName();
  const url = URL.createObjectURL(new Blob([clipsDocx(clips, locale) as BlobPart], { type: DOCX_TYPE }));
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
