import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { expect, test } from './fixtures';

const savedClips = (panel: import('./fixtures').Tab) =>
  panel.run<{ title: string; text: string }[]>(
    'return [...document.querySelectorAll(\'main:not([hidden]) section[aria-label="Saved clips"] article\')].map((a) => ({ title: a.getAttribute("aria-label"), text: a.querySelector(".clip-body").textContent }))',
  );

test('copies the text inside a class and an id, keeps them, and saves them as Word', async ({ openForm, downloads }) => {
  const { panel } = await openForm('/article.html');
  await panel.click('Clip');

  await panel.type('main:not([hidden]) .clip-input-row input', 'job-body');
  await panel.click('Copy and save');
  await panel.waitForText('from 2 elements with .job-body');
  const [first] = await savedClips(panel);
  expect(first!.title).toBe('Product designer at Northwind');
  expect(first!.text).toContain('About the role');
  expect(first!.text).toContain('Remote-friendly, Oslo office.');
  expect(first!.text).not.toContain('Internal');

  await panel.clickOn('main:not([hidden]) .segment:nth-child(2) input');
  await panel.type('main:not([hidden]) .clip-input-row input', 'job-title');
  await panel.click('Copy and save');
  await panel.waitForText('Saved clips (2)');
  expect((await savedClips(panel))[0]!.text).toBe('Product designer');

  await panel.click('Save as Word (.docx)');
  await panel.waitForText('with 2 clips');
  // Firefox writes a .part file first; wait for the finished .docx.
  const file = await panel.driver.wait(() => readdirSync(downloads).find((f) => f.endsWith('.docx') && !existsSync(join(downloads, `${f}.part`))), 10_000, 'No .docx was downloaded');
  expect(file).toMatch(/^formhand-clips-\d{4}-\d{2}-\d{2}\.docx$/);
  const xml = strFromU8(unzipSync(new Uint8Array(readFileSync(join(downloads, file!))))['word/document.xml']!);
  expect(xml).toContain('About the role');
  expect(xml).toContain('#job-title');
});

test('keeps formatting, and with Include images on puts the images in Word', async ({ openForm, downloads }) => {
  const { panel } = await openForm('/article.html');
  await panel.click('Clip');
  await panel.clickOn('main:not([hidden]) .clip-form .toggle input');
  await panel.type('main:not([hidden]) .clip-input-row input', 'job-body');
  await panel.click('Copy and save');
  await panel.waitForText('and 2 images from 2 elements with .job-body');

  const preview = await panel.run<{ strong: string[]; nested: string[]; images: string[] }>(`
    const card = document.querySelector('main:not([hidden]) article');
    return {
      strong: [...card.querySelectorAll('strong')].map((e) => e.textContent),
      nested: [...card.querySelectorAll('ul > li > ol > li')].map((e) => e.textContent),
      images: [...card.querySelectorAll('img')].map((i) => i.getAttribute('src').slice(0, 5)),
    };`);
  expect(preview.strong).toContain('calm tools');
  expect(preview.nested).toEqual(['Interviews', 'Usability tests']);
  expect(preview.images).toEqual(['blob:', 'blob:']);

  await panel.click('Save as Word (.docx)');
  await panel.waitForText('with 1 clip');
  const file = await panel.driver.wait(() => readdirSync(downloads).find((f) => f.endsWith('.docx') && !existsSync(join(downloads, `${f}.part`))), 10_000, 'No .docx was downloaded');
  const parts = unzipSync(new Uint8Array(readFileSync(join(downloads, file!))));
  const media = Object.keys(parts).filter((p) => p.startsWith('word/media/')).sort();
  expect(media).toEqual(['word/media/image1.png', 'word/media/image2.png']);
  for (const path of media) expect([...parts[path]!.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  const doc = strFromU8(parts['word/document.xml']!);
  expect(doc).toContain('<w:color w:val="B3261E"/>');
  expect(doc).toContain('<w:tbl>');
});
