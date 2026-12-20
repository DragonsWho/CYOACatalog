import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { TEST_USER } from '../constants';
import { loginViaApi } from '../helpers/login';

test('guest creator tools work on a narrow screen and reject invalid game URLs', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/create');
  await page.getByRole('button', { name: /Open in ICC2/ }).click();
  await expect(page.getByRole('dialog')).toContainText('not available yet');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: /Game screenshot/ }).click();
  const url = page.getByLabel('Playable game link');
  await url.fill(page.url());
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  await expect(page.getByText(/separate hosting domain/)).toBeVisible();
  await expect(page.getByTitle('Game preview')).not.toHaveAttribute('src', /.+/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('converts embedded art locally and keeps project fields and links', async ({ page }) => {
  await page.goto('/create?tool=images');
  await page.getByRole('button', { name: /ICC project.json/ }).click();
  const art = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 300;
    canvas.getContext('2d')!.fillRect(0, 0, 300, 300);
    return canvas.toDataURL();
  });
  const data = { rows: [{ image: art }, { image: 'art/other.png' }], title: 'Test' };
  await page.locator('input[accept=".json"]').setInputFiles({
    name: 'project.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await page.getByRole('button', { name: 'Optimize project' }).click();
  const link = page.getByRole('link', { name: 'Download project.json' });
  await expect(link).toBeVisible({ timeout: 15000 });
  const output = await link.evaluate(async (a) => (await fetch((a as HTMLAnchorElement).href)).json());
  expect(output).toEqual({
    ...data,
    rows: [{ image: expect.stringMatching(/^data:image\/avif;base64,/) }, data.rows[1]],
  });
});

test('folder update posts only three changed images and project.json, retaining omitted files', async ({
  page,
}, info) => {
  test.setTimeout(60000);
  await page.goto('/create');
  await loginViaApi(page, TEST_USER);
  const game = {
    id: 'fixture',
    slug: 'demo',
    title: 'Demo',
    status: 'active',
    version: 2,
    url: 'https://game.invalid/',
    file_count: 1502,
    size_bytes: 6008,
    versions: [],
  };
  await page.route('**/api/hosting/my-games', (r) => r.fulfill({ json: { games: [game] } }));
  const folder = info.outputPath('demo');
  mkdirSync(folder + '/art', { recursive: true });
  const paths = Array.from({ length: 1500 }, (_, i) => `art/${i}.png`);
  paths.push('project.json');
  paths.forEach((path, i) => writeFileSync(folder + '/' + path, i < 3 || i === 1500 ? 'edit' : 'same'));
  const sha256 = createHash('sha256').update('same').digest('hex');
  const files = [...paths, 'index.html'].map((path) => ({ path, size: 4, sha256 }));
  let posted = '';
  await page.route('**/api/hosting/files/fixture', (r) => {
    if (r.request().method() === 'POST') posted = r.request().postDataBuffer()!.toString();
    return r.fulfill({ json: { version: 2, files } });
  });
  await page.getByRole('button', { name: 'My games', exact: true }).click();
  await page.getByRole('button', { name: 'Manage files' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('index.html')).toBeVisible();
  await dialog.locator('input[webkitdirectory]').setInputFiles(folder);
  await expect(dialog).toContainText('4 files staged · 1497 unchanged', { timeout: 30000 });
  await dialog.getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Replace on publish' })).toHaveCount(4);
  await dialog.getByRole('button', { name: 'Publish changes' }).click();
  await expect(dialog).toBeHidden();
  expect(posted.match(/name="files"/g)).toHaveLength(4);
  expect(posted).toContain('"delete":[]');
  for (const path of [...paths.slice(0, 3), 'project.json']) expect(posted).toContain(path);
});

test('a hosted game starts a separate card and both drafts survive reload', async ({ page }) => {
  await page.goto('/create?tool=card');
  await loginViaApi(page, TEST_USER);
  const game = {
    id: 'fixture',
    title: 'Hosted sample',
    status: 'active',
    version: 1,
    url: 'https://game.invalid/',
    file_count: 1,
    size_bytes: 128,
    versions: [],
  };
  await page.route('**/api/hosting/my-games', (r) => r.fulfill({ json: { games: [game] } }));
  await page.getByLabel('Title', { exact: false }).first().fill('Keep this card');
  await expect(page.getByText(/Saved – you can close/)).toBeVisible();
  await page.getByRole('button', { name: 'Add a game', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Add a game' })).toBeVisible();
  await page.getByRole('button', { name: 'My games', exact: true }).click();
  await page.getByRole('button', { name: /More actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Create catalog card' }).click();
  await page.getByRole('button', { name: 'Start card', exact: true }).click();
  await expect(page.getByLabel('Link to the playable game')).toHaveValue(game.url);
  await expect(page.getByText(/Saved – you can close/)).toBeVisible();
  await page.reload();
  await expect(page.getByText('Keep this card', { exact: true })).toBeVisible();
  await expect(page.getByText(game.title, { exact: true })).toBeVisible();
});

test('hosting a folder keeps nested paths in the ZIP and requires index.html', async ({ page }, info) => {
  await page.goto('/create?tool=host');
  await page.route('**/api/hosting/my-games', (r) => r.fulfill({ json: { games: [] } }));
  await loginViaApi(page, TEST_USER);
  const folder = info.outputPath('sample');
  mkdirSync(folder + '/images', { recursive: true });
  writeFileSync(folder + '/images/cover.png', 'sample image data');
  const input = page.locator('input[webkitdirectory]');
  await input.setInputFiles(folder);
  await expect(page.getByText(/Select the game folder containing index.html/)).toBeVisible();
  writeFileSync(folder + '/index.html', '<img src="images/cover.png">');
  await input.setInputFiles(folder);
  await expect(page.getByText(/sample.zip/)).toBeVisible();
  await page.getByLabel('Game title').fill('Folder demo');
  let body = '';
  await page.route('**/api/hosting/upload', (r) => {
    body = r.request().postDataBuffer()!.toString('latin1');
    return r.fulfill({ json: { url: 'https://demo.invalid/' } });
  });
  await page.getByRole('button', { name: 'Host game', exact: true }).click();
  await expect(page.getByText(/Uploaded!/)).toBeVisible();
  expect(body).toContain('PK\x03\x04');
  expect(body).toContain('images/cover.png');
  expect(body).not.toContain('sample/images/');
  expect(body).toContain('PK\x05\x06');
});

test('a guest can suggest a link but cannot promote it or bypass review', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/create?tool=suggest');
  const url = 'https://example.org/guest-link';
  await page.getByLabel('Game link').fill(url);
  await expect(page.getByText(/original releases are pinned/i)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const response = page.waitForResponse('**/api/create/guest');
  await page.getByRole('button', { name: 'Suggest game', exact: true }).click();
  expect(await (await response).json()).toEqual({ ok: true, state: 'suggested' });
  await expect(page.getByText(/your suggestion is in/i)).toBeVisible();
  const duplicate = await page.request.post('/api/create/guest', {
    multipart: { kind: 'interactive', source_url: url + '/index.html', type: 'SFW', state: 'approved' },
  });
  expect(await duplicate.json()).toEqual({ duplicate: true, where: 'queue' });
  const invalid = await page.request.post('/api/create/guest', {
    multipart: { kind: 'interactive', source_url: 'http://127.0.0.1/', type: 'SFW' },
  });
  expect(invalid.status()).toBe(400);
});

for (const gameType of ['Static', 'Interactive']) {
  test(`guest submits a complete ${gameType} card for moderation`, async ({ page }) => {
    test.setTimeout(45000);
    const draftWrites: string[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET' && r.url().includes('game_draft')) draftWrites.push(r.url());
    });
    await page.goto('/create?tool=card');
    await page.getByLabel('Title', { exact: false }).first().fill('Guest sample');
    await page.getByLabel('Description').first().fill('A game for review.');
    const image = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 600;
      c.height = 800;
      const ctx = c.getContext('2d')!;
      const gradient = ctx.createLinearGradient(0, 0, 600, 800);
      gradient.addColorStop(0, 'teal');
      gradient.addColorStop(1, 'orange');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 600, 800);
      return c.toDataURL().split(',')[1];
    });
    const file = { name: 'one.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') };
    if (gameType === 'Static') {
      await page.locator('input[type=file][multiple]').setInputFiles(file);
      await expect(page.getByText(/1 page\(s\) ready/)).toBeVisible();
    } else {
      await page.getByRole('button', { name: 'Playable link' }).click();
      await page.getByLabel('Link to the playable game').fill('https://example.org/guest-card');
      await expect(page.getByRole('button', { name: 'Take a game screenshot' })).toBeVisible();
    }
    await page.locator('#card-image-upload').setInputFiles(file);
    await expect(page.locator('.reactEasyCrop_Image')).toBeVisible();
    await page.getByRole('button', { name: 'Crop', exact: true }).click();
    await expect(page.getByAltText('Card image')).toBeVisible();
    await page.getByRole('button', { name: 'Choose tags' }).click();
    for (const name of [
      'SFW',
      gameType,
      'Male POV',
      '1min',
      'Full',
      'Character Creation',
      'Playful',
      'Linear',
      'Anime',
    ]) {
      await page.getByRole('button', { name, exact: true }).first().click();
    }
    await page.getByRole('button', { name: 'Review card' }).click();
    const response = page.waitForResponse('**/api/create/guest');
    await page.getByRole('button', { name: 'Submit for review' }).click();
    expect(await (await response).json()).toEqual({ ok: true, state: 'awaiting_review' });
    await expect(page.getByText(/Card submitted for review/)).toBeVisible();
    expect(draftWrites).toEqual([]);
  });
}
