import { useEffect, useId, useState, type FormEvent } from 'react';
import { CLIP_MAX_CHARS, clipTarget, type Clip, type ClipKind } from '@formhand/core';
import { downloadClips } from '../lib/clips';
import { loadClips, loadClipTarget, onClipsChanged, saveClips, saveClipTarget } from '../lib/settings';
import { sendToTab } from '../lib/tabs';
import { CopyIcon, DownloadIcon, TrashIcon } from './icons';

interface Props {
  tabId?: number;
  pageUrl?: string;
}

type Message = { kind: 'error' | 'success' | 'info'; text: string; hint?: string };

const PREVIEW_CHARS = 280;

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

function ClipCard({ clip, onDelete }: { clip: Clip; onDelete: () => void }) {
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const long = clip.text.length > PREVIEW_CHARS;
  const name = clip.title.trim() || host(clip.url) || 'Untitled page';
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
            title={copied ? 'Copied' : 'Copy text'}
            onClick={() => void navigator.clipboard.writeText(clip.text).then(() => setCopied(true), () => {})}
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
      </p>
      <p className="clip-text">{open || !long ? clip.text : `${clip.text.slice(0, PREVIEW_CHARS).trimEnd()}…`}</p>
      {long && (
        <button type="button" className="link-button clip-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : `Show all ${count(clip.text.length, 'character')}`}
        </button>
      )}
    </article>
  );
}

/**
 * The page clipper: copies the text inside the element(s) with a class or id, keeps it,
 * and writes everything kept into one Word file.
 */
export function ClipView({ tabId, pageUrl }: Props) {
  const [kind, setKind] = useState<ClipKind>('class');
  const [value, setValue] = useState('');
  const [clips, setClips] = useState<Clip[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>();
  const [listMessage, setListMessage] = useState<Message>();
  const [confirmClear, setConfirmClear] = useState(false);
  const inputId = useId();
  const site = host(pageUrl);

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
    setBusy(true);
    try {
      const read = await sendToTab(tabId, { type: 'formhand:clip', selector: target.selector });
      if (read.matches === 0) {
        setMessage({
          kind: 'error',
          text: `Nothing on this page has the ${target.label.startsWith('#') ? 'id' : 'class'} ${target.label}.`,
          hint: 'Names must match exactly, capitals too. To find one, right-click the part of the page and choose Inspect.',
        });
        return;
      }
      if (!read.text.trim()) {
        setMessage({ kind: 'info', text: `Found ${count(read.matches, 'element')} with ${target.label}, but there is no text inside.` });
        return;
      }
      const next: Clip = { id: newId(), url: read.url || pageUrl || '', title: read.title, target: target.label, text: read.text, matches: read.matches, at: new Date().toISOString() };
      const list = [next, ...clips];
      await saveClips(list);
      setClips(list);
      void saveClipTarget(site, { kind, value: value.trim() });
      const copied = await navigator.clipboard.writeText(read.text).then(
        () => true,
        () => false,
      );
      setMessage({
        kind: 'success',
        text: `Saved ${count(read.text.length, 'character')} from ${read.matches === 1 ? target.label : `${read.matches} elements with ${target.label}`}${copied ? ', and copied it' : ''}.`,
        hint: read.truncated ? `That was more than ${CLIP_MAX_CHARS.toLocaleString()} characters, so only the first ${CLIP_MAX_CHARS.toLocaleString()} were kept.` : undefined,
      });
    } catch (e) {
      const text = (e as Error).message;
      setMessage({ kind: 'error', text: /quota/i.test(text) ? 'The browser’s storage for Formhand is full. Save your clips as Word, then clear some.' : text });
    } finally {
      setBusy(false);
    }
  }

  function remove(id: string) {
    const list = clips.filter((c) => c.id !== id);
    setClips(list);
    void saveClips(list);
  }

  async function exportWord() {
    try {
      const name = await downloadClips(clips, navigator.language);
      setListMessage({ kind: 'success', text: `Saved ${name} with ${count(clips.length, 'clip')}. Your browser puts it with your downloads.` });
    } catch (e) {
      setListMessage({ kind: 'error', text: `Formhand couldn’t make the Word file: ${(e as Error).message}` });
    }
  }

  const placeholder = kind === 'class' ? 'e.g. article-body' : 'e.g. main-content';

  return (
    <div className="view">
      <section className="section" aria-label="Clip text from the page">
        <h2 className="section-title">Clip text from the page</h2>
        <p className="help">
          Type the class or id of the part you want. Formhand copies the text inside it and keeps it here, in this browser. When you’re done, save everything as one Word
          file.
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
            <button type="submit" className="button primary" disabled={tabId === undefined || busy || !value.trim()}>
              {busy ? 'Copying…' : 'Copy and save'}
            </button>
          </div>
          <p className="help">You can also paste <code>.name</code>, <code>#name</code>, or <code>class="…"</code> straight from the page’s code.</p>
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
          <p className="empty">Nothing clipped yet. Text you copy from pages is kept here until you delete it.</p>
        ) : (
          <>
            <button type="button" className="button primary clip-export" onClick={() => void exportWord()}>
              <DownloadIcon /> Save as Word (.docx)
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
