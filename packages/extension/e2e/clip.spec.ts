import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { expect, test } from './fixtures';

test('copies the text inside a class and an id, keeps them, and saves them as one Word file', async ({ openForm, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { panel } = await openForm('/article.html');
  await panel.getByRole('tab', { name: 'Clip' }).click();

  const name = panel.getByLabel('Class name');
  await name.fill('job-body');
  await panel.getByRole('button', { name: 'Copy and save' }).click();
  await expect(panel.getByText('from 2 elements with .job-body, and copied it with its formatting.', { exact: false })).toBeVisible();

  const saved = panel.getByRole('region', { name: 'Saved clips' });
  await expect(saved.getByRole('heading', { level: 2 })).toHaveText('Saved clips (1)');
  const first = saved.getByRole('article', { name: 'Product designer at Northwind' });
  await expect(first).toContainText('About the role');
  await expect(first).toContainText('Remote-friendly, Oslo office.');
  // Hidden text and what's typed into fields are left out.
  await expect(first).not.toContainText('Internal');
  expect(await panel.evaluate(() => navigator.clipboard.readText())).toContain('You will design calm tools for busy people.');

  // A name that isn't on the page says so and keeps nothing.
  await name.fill('job-bodyy');
  await panel.getByRole('button', { name: 'Copy and save' }).click();
  await expect(panel.getByRole('alert')).toContainText('Nothing on this page has the class .job-bodyy.');

  // By id, picked with the toggle.
  await panel.getByRole('radio', { name: 'ID' }).check();
  await panel.getByLabel('Element id').fill('job-title');
  await panel.getByRole('button', { name: 'Copy and save' }).click();
  await expect(saved.getByRole('heading', { level: 2 })).toHaveText('Saved clips (2)');

  const download = panel.waitForEvent('download');
  await panel.getByRole('button', { name: 'Save as Word (.docx)' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^formhand-clips-\d{4}-\d{2}-\d{2}\.docx$/);
  const parts = unzipSync(new Uint8Array(readFileSync((await file.path())!)));
  const xml = strFromU8(parts['word/document.xml']!);
  // Oldest first: the class clip, then the id clip.
  expect(xml.indexOf('About the role')).toBeGreaterThan(0);
  expect(xml.indexOf('About the role')).toBeLessThan(xml.indexOf('#job-title'));
  expect(xml).not.toContain('Typed by me');
  await expect(panel.getByText(/Saved formhand-clips-.*\.docx with 2 clips/)).toBeVisible();

  // Deleting one, then clearing the rest after confirming.
  await saved.getByRole('button', { name: 'Delete clip from Product designer at Northwind' }).first().click();
  await expect(saved.getByRole('heading', { level: 2 })).toHaveText('Saved clips (1)');
  await saved.getByRole('button', { name: 'Clear' }).click();
  await saved.getByRole('button', { name: 'Delete all' }).click();
  await expect(saved).toContainText('Nothing clipped yet.');
});

test('remembers the class used on a site, and keeps clips after the panel closes', async ({ openForm }) => {
  const first = await openForm('/article.html');
  await first.panel.getByRole('tab', { name: 'Clip' }).click();
  await first.panel.getByLabel('Class name').fill('class="job-body"');
  await first.panel.getByRole('button', { name: 'Copy and save' }).click();
  await expect(first.panel.getByText('Saved clips (1)')).toBeVisible();
  await first.panel.close();

  const again = await openForm('/article.html');
  await again.panel.getByRole('tab', { name: 'Clip' }).click();
  await expect(again.panel.getByLabel('Class name')).toHaveValue('class="job-body"');
  await expect(again.panel.getByText('Saved clips (1)')).toBeVisible();
});

/** The parts of a downloaded Word file. */
async function wordParts(download: import('@playwright/test').Download) {
  return unzipSync(new Uint8Array(readFileSync((await download.path())!)));
}

test('keeps headings, lists, tables, links and text styles in the panel, on the clipboard and in Word', async ({ openForm, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { panel } = await openForm('/article.html');
  await panel.getByRole('tab', { name: 'Clip' }).click();
  await panel.getByLabel('Class name').fill('job-body');
  await panel.getByRole('button', { name: 'Copy and save' }).click();
  const card = panel.getByRole('article', { name: 'Product designer at Northwind' });
  await expect(card).toBeVisible();

  // Styles that come from the page's CSS classes, not only from tags.
  await expect(card.locator('strong', { hasText: 'calm tools' })).toBeVisible();
  await expect(card.locator('em > u', { hasText: 'busy people' })).toBeVisible();
  await expect(card.getByRole('link', { name: 'Meet the team' })).toHaveAttribute('href', 'https://northwind.test/team');
  await expect(card.locator('ul > li > ol > li')).toHaveText(['Interviews', 'Usability tests']);
  await expect(card.locator('table th')).toHaveText(['Benefit', 'Detail']);
  await expect(card.locator('p[style*="center"]', { hasText: 'Apply by' })).toContainText('Apply by 1 December');
  // Images are off by default.
  await expect(card.locator('img')).toHaveCount(0);

  const html = await panel.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return (await item!.getType('text/html')).text();
  });
  expect(html).toContain('color:#b3261e');
  expect(html).toContain('<a href="https://northwind.test/team">Meet the team</a>');
  expect(html).toContain('<ol><li>Interviews</li><li>Usability tests</li></ol>');
  expect(html).not.toContain('Internal');

  const download = panel.waitForEvent('download');
  await panel.getByRole('button', { name: 'Save as Word (.docx)' }).click();
  const parts = await wordParts(await download);
  const doc = strFromU8(parts['word/document.xml']!);
  expect(doc).toMatch(/<w:color w:val="B3261E"\/>[^]*?calm tools/);
  // The page's h2, one level under the clip's own Heading 1.
  expect(doc).toContain('<w:pStyle w:val="Heading3"/>');
  expect(doc).toContain('<w:numPr><w:ilvl w:val="1"/>');
  expect(doc).toContain('<w:tbl>');
  expect(doc).toContain('<w:jc w:val="center"/>');
  expect(strFromU8(parts['word/_rels/document.xml.rels']!)).toContain('Target="https://northwind.test/team"');
  expect(Object.keys(parts).some((p) => p.startsWith('word/media/'))).toBe(false);
});

test('with Include images on, downloads the images, redraws an SVG as PNG, and puts them in Word', async ({ openForm }) => {
  const { panel } = await openForm('/article.html');
  await panel.getByRole('tab', { name: 'Clip' }).click();
  const include = panel.getByRole('checkbox', { name: /Include images/ });
  await expect(include).not.toBeChecked();
  await include.check();
  await panel.getByLabel('Class name').fill('job-body');
  await panel.getByRole('button', { name: 'Copy and save' }).click();
  await expect(panel.getByText('and 2 images from 2 elements with .job-body', { exact: false })).toBeVisible();

  const card = panel.getByRole('article', { name: 'Product designer at Northwind' });
  await expect(card.getByRole('img', { name: 'Northwind logo' })).toHaveAttribute('src', /^blob:/);
  await expect(card.getByRole('img', { name: 'Growth chart' })).toHaveAttribute('src', /^blob:/);

  const download = panel.waitForEvent('download');
  await panel.getByRole('button', { name: 'Save as Word (.docx)' }).click();
  const parts = await wordParts(await download);
  const media = Object.keys(parts).filter((p) => p.startsWith('word/media/')).sort();
  expect(media).toEqual(['word/media/image1.png', 'word/media/image2.png']);
  // Both are real PNGs: the logo as it was, the SVG redrawn.
  for (const path of media) expect([...parts[path]!.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  expect(strFromU8(parts['word/document.xml']!)).toContain('descr="Growth chart"');

  // The choice is remembered, and deleting the clip deletes its images.
  await panel.reload();
  await panel.getByRole('tab', { name: 'Clip' }).click();
  await expect(panel.getByRole('checkbox', { name: /Include images/ })).toBeChecked();
  const stored = () =>
    panel.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const open = indexedDB.open('formhand');
          open.onsuccess = () => {
            const count = open.result.transaction('clipImages').objectStore('clipImages').count();
            count.onsuccess = () => resolve(count.result);
          };
        }),
    );
  expect(await stored()).toBe(2);
  await panel.getByRole('button', { name: 'Delete clip from Product designer at Northwind' }).click();
  await expect(panel.getByText('Nothing clipped yet.')).toBeVisible();
  await expect.poll(stored).toBe(0);
});
