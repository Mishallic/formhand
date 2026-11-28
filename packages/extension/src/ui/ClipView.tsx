import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { blocksToHtml, CLIP_MAX_CHARS, clipTarget, type Clip, type ClipKind } from '@formhand/core';
import { deleteClipImages, fetchWordImages, loadClipImages, saveClipImages } from '../lib/clip-images';
import { downloadClips } from '../lib/clips';
import { loadClips, loadClipTarget, onClipsChanged, saveClips, saveClipTarget, type Settings } from '../lib/settings';
import { sendToTab } from '../lib/tabs';
import { CopyIcon, DownloadIcon, TrashIcon } from './icons';
import { RichBlocks } from './RichClip';

interface Props {
  tabId?: number;
  pageUrl?: string;
  settings: Settings;
  onSaveSettings: (settings: Settings) => void;
}

type Message = { kind: 'error' | 'success' | 'info'; text: string; hint?: string };

/** A clip preview taller than this is folded, with Show all. */
const FOLDED_HEIGHT = 240;

function host(url: string | undefined): string {
  try {
    return new URL(url ?? '').host;
  } catch {
    return '';
  }
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

function newId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Puts a clip on the clipboard with its formatting, so pasting into Word or an email keeps
 * it, and as plain text for everything else. True when it got there.
 */
async function copyClip(clip: Pick<Clip, 'text' | 'blocks' | 'images'>): Promise<boolean> {
  try {
    if (clip.blocks?.length && typeof ClipboardItem === 'function') {
      const html = blocksToHtml(clip.blocks, clip.images);
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([clip.text], { type: 'text/plain' }) }),
      ]);
      return true;
    }
    await navigator.clipboard.writeText(clip.text);
    return true;
  } catch {
    try {
      await navigator.clipboard.writeText(clip.text);
      return true;
    } catch {
      return false;
    }
  }
}

/** Object URLs for a clip's kept images, made when the card shows and let go when it goes. */
function useImageUrls(clip: Clip): Map<number, string> | undefined {
  const [urls, setUrls] = useState<Map<number, string>>();
  const hasImages = (clip.images?.length ?? 0) > 0;
  useEffect(() => {
    if (!hasImages) return;
    let live = true;
    const made: string[] = [];
    void loadClipImages([clip.id])
      .then((stored) => {
        if (!live) return;
        const map = new Map<number, string>();
        for (const [k, image] of stored) {
          const url = URL.createObjectURL(new Blob([image.bytes as BlobPart], { type: `image/${image.ext}` }));
          made.push(url);
          map.set(Number(k.slice(k.lastIndexOf(':') + 1)), url);
        }
        setUrls(map);
      })
      .catch(() => {});
    return () => {
      live = false;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [clip.id, hasImages]);
  return urls;
}

function ClipCard({ clip, onDelete }: { clip: Clip; onDelete: () => void }) {
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const [tall, setTall] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const imageUrls = useImageUrls(clip);
  const name = clip.title.trim() || host(clip.url) || 'Untitled page';

  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => setTall(el.scrollHeight > FOLDED_HEIGHT + 24);
    measure();
    // Images change the height as they load.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [clip, imageUrls]);

  const folded = tall && !open;
  return (
    <article className="sheet clip" aria-label={name}>
      <div className="sheet-head">
        <strong className="clip-title" title={clip.url}>
          {name}
        </strong>
        <span className="clip-actions">
          <button
            type="button"
            className="icon-button"
            aria-label={`Copy text from ${name}`}
            title={copied ? 'Copied' : clip.blocks ? 'Copy with formatting' : 'Copy text'}
            onClick={() => void copyClip(clip).then(setCopied)}
          >
            <CopyIcon />
          </button>
          <button type="button" className="icon-button" aria-label={`Delete clip from ${name}`} title="Delete" onClick={onDelete}>
            <TrashIcon />
          </button>
        </span>
      </div>
      <p className="clip-meta">
        <code>{clip.target}</code> · {host(clip.url) || clip.url} · {new Date(clip.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
        {clip.images?.length ? ` · ${count(clip.images.length, 'image')}` : ''}
      </p>
      <div ref={body} className={`clip-body${folded ? ' folded' : ''}`} style={folded ? { maxHeight: FOLDED_HEIGHT } : undefined}>
        {clip.blocks?.length ? <RichBlocks blocks={clip.blocks} images={clip.images} imageUrls={imageUrls} /> : <p className="clip-text">{clip.text}</p>}
      </div>
      {tall && (
        <button type="button" className="link-button clip-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show all'}
        </button>
      )}
    </article>
  );
}

/**
 * The page clipper: copies what is inside the element(s) with a class or id, with its
 * formatting, keeps it, and writes everything kept into one Word file.
 */
export function ClipView({ tabId, pageUrl, settings, onSaveSettings }: Props) {
  const [kind, setKind] = useState<ClipKind>('class');
  const [value, setValue] = useState('');
  const [clips, setClips] = useState<Clip[]>([]);
  const [busy, setBusy] = useState<'reading' | 'images'>();
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState<Message>();
  const [listMessage, setListMessage] = useState<Message>();
  const [confirmClear, setConfirmClear] = useState(false);
  const inputId = useId();
  const site = host(pageUrl);
  const withImages = settings.clip.images;

  useEffect(() => {
    void loadClips().then(setClips);
    return onClipsChanged(setClips);
  }, []);

  // A new site: bring back what was used there last time.
  useEffect(() => {
    setMessage(undefined);
    if (!site) return;
    let live = true;
    void loadClipTarget(site).then((saved) => {
      if (!live || !saved) return;
      setKind(saved.kind);
      setValue(saved.value);
    });
    return () => {
      live = false;
    };
  }, [site]);

  async function clip(event: FormEvent) {
    event.preventDefault();
    if (tabId === undefined || busy) return;
    setMessage(undefined);
    let target;
    try {
      target = clipTarget(value, kind);
    } catch (e) {
      setMessage({ kind: 'error', text: (e as Error).message });
      return;
    }
    setBusy('reading');
    try {
      const read = await sendToTab(tabId, { type: 'formhand:clip', selector: target.selector, images: withImages });
      if (read.matches === 0) {
        setMessage({
          kind: 'error',
          text: `Nothing on this page has the ${target.label.startsWith('#') ? 'id' : 'class'} ${target.label}.`,
          hint: 'Names must match exactly, capitals too. To find one, right-click the part of the page and choose Inspect.',
        });
        return;
      }
      if (!read.text.trim() && read.images.length === 0) {
        setMessage({ kind: 'info', text: `Found ${count(read.matches, 'element')} with ${target.label}, but there is no text inside.` });
        return;
      }
      const next: Clip = {
        id: newId(),
        url: read.url || pageUrl || '',
        title: read.title,
        target: target.label,
        text: read.text,
        ...(read.blocks.length > 0 && { blocks: read.blocks }),
        ...(read.images.length > 0 && { images: read.images }),
        matches: read.matches,
        at: new Date().toISOString(),
      };
      // Onto the clipboard first: the browser allows it only shortly after the click.
      const copied = await copyClip(next);
      void saveClipTarget(site, { kind, value: value.trim() });

      let missing = 0;
      if (read.images.length) {
        setBusy('images');
        const downloaded = await fetchWordImages(read.images);
        missing = downloaded.filter((d) => !d).length;
        await saveClipImages(next.id, downloaded);
      }
      const list = [next, ...clips];
      await saveClips(list);
      setClips(list);

      const what = read.matches === 1 ? target.label : `${read.matches} elements with ${target.label}`;
      const images = read.images.length ? ` and ${count(read.images.length - missing, 'image')}` : '';
      const hints: string[] = [];
      if (missing) hints.push(`${count(missing, 'image')} couldn’t be downloaded; the Word file shows ${missing === 1 ? 'its' : 'their'} description instead.`);
      if (read.truncated) hints.push(`That was more than ${CLIP_MAX_CHARS.toLocaleString()} characters, so only the first ${CLIP_MAX_CHARS.toLocaleString()} were kept.`);
      setMessage({
        kind: 'success',
        text: `Saved ${count(read.text.length, 'character')}${images} from ${what}${copied ? ', and copied it with its formatting' : ''}.`,
        hint: hints.join(' ') || undefined,
      });
    } catch (e) {
      const text = (e as Error).message;
      setMessage({ kind: 'error', text: /quota/i.test(text) ? 'The browser’s storage for Formhand is full. Save your clips as Word, then clear some.' : text });
    } finally {
      setBusy(undefined);
    }
  }

  function remove(id: string) {
    const list = clips.filter((c) => c.id !== id);
    setClips(list);
    void saveClips(list);
    void deleteClipImages([id]).catch(() => {});
  }

  async function exportWord() {
    setExporting(true);
    try {
      const name = await downloadClips(clips, navigator.language);
      setListMessage({ kind: 'success', text: `Saved ${name} with ${count(clips.length, 'clip')}. Your browser puts it with your downloads.` });
    } catch (e) {
      setListMessage({ kind: 'error', text: `Formhand couldn’t make the Word file: ${(e as Error).message}` });
    } finally {
      setExporting(false);
    }
  }

  const placeholder = kind === 'class' ? 'e.g. article-body' : 'e.g. main-content';

  return (
    <div className="view">
      <section className="section" aria-label="Clip text from the page">
        <h2 className="section-title">Clip text from the page</h2>
        <p className="help">
          Type the class or id of the part you want. Formhand copies what’s inside it, with its headings, lists, tables, links and text styles, and keeps it here, in
          this browser. When you’re done, save everything as one Word file.
        </p>
        <form className="clip-form" onSubmit={clip}>
          <div className="segmented" role="radiogroup" aria-label="Find the part by">
            {(['class', 'id'] as const).map((k) => (
              <label key={k} className="segment">
                <input type="radio" name="clip-kind" value={k} checked={kind === k} onChange={() => setKind(k)} />
                <span>{k === 'class' ? 'Class' : 'ID'}</span>
              </label>
            ))}
          </div>
          <label className="label" htmlFor={inputId}>
            {kind === 'class' ? 'Class name' : 'Element id'}
          </label>
          <div className="clip-input-row">
            <input
              id={inputId}
              className="input"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={placeholder}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
            />
            <button type="submit" className="button primary" disabled={tabId === undefined || !!busy || !value.trim()}>
              {busy === 'reading' ? 'Copying…' : busy === 'images' ? 'Getting images…' : 'Copy and save'}
            </button>
          </div>
          <p className="help">
            You can also paste <code>.name</code>, <code>#name</code>, or <code>class="…"</code> straight from the page’s code.
          </p>
          <label className="toggle">
            <input type="checkbox" checked={withImages} onChange={(e) => onSaveSettings({ ...settings, clip: { ...settings.clip, images: e.target.checked } })} />
            <span>
              Include images
              <span className="help toggle-help">Downloads the pictures inside the part and puts them in the Word file. Off keeps clips small and quick.</span>
            </span>
          </label>
        </form>

        {message && (
          <div className={`notice ${message.kind === 'info' ? '' : message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>
            {message.text}
            {message.hint && <div className="notice-hint">{message.hint}</div>}
          </div>
        )}
      </section>

      <section className="section" aria-label="Saved clips">
        <div className="row spread">
          <h2 className="section-title">Saved clips{clips.length > 0 && ` (${clips.length})`}</h2>
          {clips.length > 0 &&
            (confirmClear ? (
              <span className="row">
                <span className="help">Delete all {clips.length}?</span>
                <button
                  type="button"
                  className="link-button danger"
                  onClick={() => {
                    setClips([]);
                    void saveClips([]);
                    void deleteClipImages().catch(() => {});
                    setConfirmClear(false);
                    setListMessage(undefined);
                  }}
                >
                  Delete all
                </button>
                <button type="button" className="link-button" onClick={() => setConfirmClear(false)}>
                  Keep
                </button>
              </span>
            ) : (
              <button type="button" className="link-button" onClick={() => setConfirmClear(true)}>
                Clear
              </button>
            ))}
        </div>

        {clips.length === 0 ? (
          <p className="empty">Nothing clipped yet. What you copy from pages is kept here until you delete it.</p>
        ) : (
          <>
            <button type="button" className="button primary clip-export" onClick={() => void exportWord()} disabled={exporting}>
              <DownloadIcon /> {exporting ? 'Making the file…' : 'Save as Word (.docx)'}
            </button>
            {listMessage && (
              <div className={`notice ${listMessage.kind}`} role={listMessage.kind === 'error' ? 'alert' : 'status'}>
                {listMessage.text}
              </div>
            )}
            {clips.map((c) => (
              <ClipCard key={c.id} clip={c} onDelete={() => remove(c.id)} />
            ))}
          </>
        )}
      </section>
    </div>
  );
}
