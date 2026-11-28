import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test } from './fixtures';

// SCREENSHOTS=../../docs npx playwright test screenshots
const OUT = process.env.SCREENSHOTS;
test.skip(!OUT, 'Set SCREENSHOTS to a folder to write the README screenshots.');

const PROFILE = `Name: Jane Doe
Email: jane@northwind.test
Phone: +47 912 34 567
Date of birth: 14/02/1991
Street address: Storgata 1
City: Oslo
Postcode: 0155
Country: Norway
Years of experience: 7`;

test('README screenshots', async ({ openForm, setSettings, serviceWorker }) => {
  mkdirSync(OUT!, { recursive: true });
  const shot = (name: string) => join(OUT!, name);

  const code = 'SHOTS-ABCDE-FGHJK-MNPQR';
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(import.meta.dirname, '..', '..', 'mcp', 'dist', 'formhand-mcp.js')],
    env: { ...process.env, FORMHAND_PAIRING_CODE: code, FORMHAND_PORTS: '17399', FORMHAND_HOME: mkdtempSync(join(tmpdir(), 'formhand-shots-')) } as Record<string, string>,
    stderr: 'pipe',
  });
  const client = new Client({ name: 'claude-desktop', title: 'Claude Desktop', version: '1.0.0' });
  await client.connect(transport);

  try {
    await setSettings({ provider: 'anthropic', providers: { anthropic: { apiKey: 'sk-ant-xxxxxxxxxxxxxxxx' } }, bridge: { enabled: true, pairingCode: code, ports: [17399] } });
    await serviceWorker.evaluate((text) => {
      const at = '2026-11-03T12:00:00.000Z';
      const memory = [
        { question: 'Notice period', value: '3 months', kind: 'text', site: 'jobs.northwind.test', at },
        { question: 'Are you authorised to work in Norway?', value: 'Yes', kind: 'radio', site: 'careers.fjord.test', at },
        { question: 'How did you hear about us?', value: 'A friend', kind: 'select', site: 'jobs.northwind.test', at },
      ];
      const profiles = [
        { id: 'p1', name: 'Me', text },
        { id: 'p2', name: 'Work', text: 'Company: Northwind\nJob title: Product designer' },
      ];
      // @ts-expect-error chrome is the extension API inside the worker
      return chrome.storage.local.set({ profiles, activeProfile: 'p1', draft: text, memory });
    }, PROFILE);

    const { form, panel } = await openForm();
    await expect(panel.getByRole('button', { name: 'Claude Desktop connected' })).toBeVisible();
    await panel.getByRole('button', { name: 'Match fields' }).click();
    await expect(panel.getByText('fields ready')).toBeVisible();
    await panel.screenshot({ path: shot('panel-match.png') });

    await panel.emulateMedia({ colorScheme: 'dark' });
    await panel.screenshot({ path: shot('panel-match-dark.png') });
    await panel.emulateMedia({ colorScheme: 'light' });

    await panel.getByRole('button', { name: /^Fill \d+ fields$/ }).click();
    await expect(panel.getByText('Check them on the page')).toBeVisible();
    await form.bringToFront();
    await form.locator('main').screenshot({ path: shot('form-filled.png') });

    await panel.getByRole('tab', { name: 'Settings' }).click();
    await panel.screenshot({ path: shot('panel-settings.png'), fullPage: true });
    await panel.getByRole('tab', { name: 'Profiles' }).click();
    await panel.screenshot({ path: shot('panel-profiles.png'), fullPage: true });

    const signup = await openForm('/signup.html');
    await signup.panel.getByRole('tab', { name: 'Seed' }).click();
    await signup.panel.getByRole('button', { name: 'Fill', exact: true }).click();
    await expect(signup.panel.getByText('Filled 5 fields')).toBeVisible();
    await signup.panel.screenshot({ path: shot('panel-seed.png'), fullPage: true });

    const article = await openForm('/article.html');
    await article.panel.getByRole('tab', { name: 'Clip' }).click();
    await article.panel.getByRole('radio', { name: 'ID' }).check();
    await article.panel.getByLabel('Element id').fill('job-title');
    await article.panel.getByRole('button', { name: 'Copy and save' }).click();
    await article.panel.getByRole('radio', { name: 'Class' }).check();
    await article.panel.getByRole('checkbox', { name: /Include images/ }).check();
    await article.panel.getByLabel('Class name').fill('job-body');
    await article.panel.getByRole('button', { name: 'Copy and save' }).click();
    await expect(article.panel.getByText('Saved clips (2)')).toBeVisible();
    await expect(article.panel.getByRole('img', { name: 'Northwind logo' })).toBeVisible();
    await article.panel.screenshot({ path: shot('panel-clip.png'), fullPage: true });
  } finally {
    await client.close();
  }
});
