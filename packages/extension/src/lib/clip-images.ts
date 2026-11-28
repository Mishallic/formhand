import type { ClipImage, DocxImage } from '@formhand/core';

/** An image bigger than this isn't downloaded. */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 15_000;
/** A redrawn image is at most this wide, in pixels. */
const REDRAW_MAX_WIDTH = 2000;
const PARALLEL = 4;

/** PNG, JPEG or GIF by their first bytes; anything else (WebP, AVIF, SVG) needs redrawing for Word. */
export function wordImageType(bytes: Uint8Array): DocxImage['ext'] | undefined {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'gif';
  return undefined;
}

/** Draws an image Word can't show (WebP, AVIF, SVG) into a PNG. */
async function redrawAsPng(blob: Blob, width: number, height: number): Promise<Uint8Array> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    // SVGs may have no size of their own; they are drawn at twice their size on the page.
    let w = img.naturalWidth || Math.round(width * 2);
    let h = img.naturalHeight || Math.round(height * 2);
    if (w > REDRAW_MAX_WIDTH) {
      h = Math.round((h * REDRAW_MAX_WIDTH) / w);
      w = REDRAW_MAX_WIDTH;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, w);
    canvas.height = Math.max(1, h);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('could not redraw');
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Downloads one image as Word can use it, or undefined when it can't be had. */
export async function fetchWordImage(image: ClipImage): Promise<DocxImage | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMAGE_TIMEOUT_MS);
  try {
    // With the person's cookies, so images behind their sign-in come too.
    const response = await fetch(image.src, { credentials: 'include', signal: controller.signal });
    if (!response.ok) return undefined;
    if (Number(response.headers.get('content-length')) > IMAGE_MAX_BYTES) return undefined;
    const blob = await response.blob();
    if (blob.size === 0 || blob.size > IMAGE_MAX_BYTES) return undefined;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const ext = wordImageType(bytes);
    if (ext) return { bytes, ext };
    return { bytes: await redrawAsPng(blob, image.width, image.height), ext: 'png' };
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Downloads a clip's images, a few at a time. Missing ones are undefined. */
export async function fetchWordImages(images: ClipImage[]): Promise<(DocxImage | undefined)[]> {
  const out: (DocxImage | undefined)[] = new Array(images.length).fill(undefined);
  let next = 0;
  const worker = async () => {
    while (next < images.length) {
      const i = next++;
      out[i] = await fetchWordImage(images[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, images.length) }, worker));
  return out;
}

// ---- Storage: image bytes live in IndexedDB, apart from the clips, because they are large. ----

const DB_NAME = 'formhand';
const STORE = 'clipImages';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('The image store refused the change.'));
    });
  } finally {
    db.close();
  }
}

const key = (clipId: string, index: number) => `${clipId}:${index}`;

interface Stored {
  ext: DocxImage['ext'];
  bytes: ArrayBuffer;
}

/** Keeps a clip's downloaded images; undefined entries (images that failed) are skipped. */
export async function saveClipImages(clipId: string, images: (DocxImage | undefined)[]): Promise<void> {
  if (!images.some(Boolean)) return;
  await withStore('readwrite', (store) => {
    images.forEach((image, i) => {
      if (image) store.put({ ext: image.ext, bytes: image.bytes.slice().buffer } satisfies Stored, key(clipId, i));
    });
  });
}

/** The kept images of some clips, by `clipId:index`. */
export async function loadClipImages(clipIds: string[]): Promise<Map<string, DocxImage>> {
  const wanted = new Set(clipIds);
  const out = new Map<string, DocxImage>();
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const k = String(cursor.key);
        if (wanted.has(k.slice(0, k.lastIndexOf(':')))) {
          const value = cursor.value as Stored;
          out.set(k, { ext: value.ext, bytes: new Uint8Array(value.bytes) });
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
  return out;
}

/** Forgets the images of clips that were deleted; with no ids, forgets every image. */
export async function deleteClipImages(clipIds?: string[]): Promise<void> {
  if (!clipIds) {
    await withStore('readwrite', (store) => store.clear());
    return;
  }
  await withStore('readwrite', (store) => {
    for (const id of clipIds) store.delete(IDBKeyRange.bound(`${id}:`, `${id}:￿`));
  });
}

export { key as clipImageKey };
