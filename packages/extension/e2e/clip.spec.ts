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
  await expect(panel.getByText('from 2 elements with .job-body, and copied it.', { exact: false })).toBeVisible();

  const saved = panel.getByRole('region', { name: 'Saved clips' });
  await expect(saved.getByRole('heading')).toHaveText('Saved clips (1)');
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
  await expect(saved.getByRole('heading')).toHaveText('Saved clips (2)');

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
  await expect(saved.getByRole('heading')).toHaveText('Saved clips (1)');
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
