// Run against the local Go dev server. The lab is deliberately absent from the production build.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { resolve } from 'node:path';

const origin = new URL(process.env.PB_URL ?? 'http://127.0.0.1:8190').origin;
assert.match(origin, /^http:\/\/(localhost|127\.0\.0\.1):(8090|8190)$/);
const source = process.env.LAB_DIST;
const demo = 'lib.lab.demo.v1';
const errors = [];
const games = Array.from({ length: 60 }, (_, i) => ({
  id: 'sample' + String(i).padStart(9, '0'), title: `Game ${i} · A very long title for a small cover`,
  created: new Date(Date.now() - i * 86400000).toISOString(), img_or_link: i % 2 ? 'link' : 'img',
  description: '<p>First &amp; second</p><p>&quot;Last&quot;</p>',
  game_updated_at: new Date().toISOString(), comments_count: 107, upvotes_count: 1234,
  expand: { authors: [{ name: 'AnAuthorWithALongName' }], tags: [{ id: 'tag', name: 'Fantasy' }] },
}));
const browser = await chromium.launch();
const button = (p, name) => p.getByRole('button', { name, exact: true });
const state = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), demo);
const tool = async (p, label) => {
  await button(p, 'Shelf tools').click();
  await button(p.getByRole('group', { name: 'Shelf actions' }), label).click();
};

async function open(width, touch = false, config = {}) {
  const p = await browser.newPage({ viewport: { width, height: 840 }, isMobile: touch, hasTouch: touch, serviceWorkers: 'block' });
  p.setDefaultTimeout(6000);
  p.on('pageerror', (e) => errors.push(e.message));
  await p.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== origin) return r.abort();
    if (u.pathname === '/api/collections/games/records') {
      assert.equal(r.request().method(), 'GET');
      const items = games.slice(0, Number(u.searchParams.get('perPage')) || 60);
      return r.fulfill({ json: { page: 1, perPage: items.length, totalItems: items.length, totalPages: 1, items } });
    }
    if (source && u.pathname === '/library-lab') return r.fulfill({ path: resolve(source, 'index.html') });
    if (source && u.pathname.startsWith('/assets/')) return r.fulfill({ path: resolve(source, u.pathname.slice(1)) });
    return r.continue();
  });
  await p.addInitScript((settings) => {
    if (localStorage.getItem('lib.lab.open') !== null) return;
    localStorage.setItem('lib.lab.open', 'false');
    localStorage.setItem('lib.lab.notesWinOpen', '0');
    localStorage.setItem('lib.lab.choices', JSON.stringify(settings));
  }, config);
  await p.goto(origin + '/library-lab?library=1');
  await button(p, 'Small cards').click();
  await expect(p.locator('[data-card]')).toHaveCount(46);
  await p.evaluate(() => document.fonts.ready);
  return p;
}

async function geometry(p, width) {
  await p.setViewportSize({ width, height: 840 });
  const tops = [];
  for (const target of ['[aria-label=Order] button[value=top]', 'button[value=order]',
    'button[value=added]', '[aria-label="Favorites order"] button[value=built]', 'button[value=mine]']) {
    const b = p.locator(target);
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
    const positions = await p.locator('[data-card]').evaluateAll((cards) => cards.map((c) => {
      const r = c.getBoundingClientRect();
      const m = c.querySelector('[data-lab~=compactMarks]');
      return [Math.round(r.top + scrollY), r.height, m?.clientHeight, m && m.scrollWidth - m.clientWidth];
    }));
    assert.ok(positions.length);
    tops.push(positions[0][0]);
    assert.equal(positions[0][0], positions[1][0], 'At least two small covers fit on a phone');
    assert.ok(positions.every(([, h, marks, overflow]) => Math.abs(h - positions[0][1]) < 1 && (!marks || marks === 28) && overflow <= 1),
      `Unexpected card dimensions at ${width} for ${target} ${JSON.stringify(positions.slice(0, 4))}`);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.ok(Math.max(...tops) - Math.min(...tops) < 2, `First row moved at ${width}: ${tops}`);
}

async function editNote(p) {
  const card = p.locator('[data-card]').first();
  const id = await card.getAttribute('data-card');
  const h = (await card.boundingBox()).height;
  await card.hover();
  await card.locator('[data-lab~=quietNotes]').click();
  const note = p.getByRole('textbox', { name: 'Private note' });
  await note.fill('First line\nSecond line\nLonger than the card');
  await note.press('Control+Enter');
  await card.locator('[data-lab~=quietNotes]').click();
  await note.fill('Discard');
  await note.press('Escape');
  assert.equal((await state(p)).entries[id].note, 'First line\nSecond line\nLonger than the card');
  assert.equal((await card.boundingBox()).height, h);
  await card.locator('[data-lab~=compactMarks] button').click();
  const title = p.locator('#reader-title');
  await expect(title).toBeVisible();
  const dialog = p.getByRole('dialog');
  await expect(dialog).toContainText('First & second "Last"');
  await button(dialog, 'Edit private note').click();
  await note.fill('Cancel inside preview');
  await note.press('Escape');
  await expect(title).toBeVisible();
  await expect(button(dialog, 'Edit private note')).toBeFocused();
  assert.equal((await state(p)).entries[id].note, 'First line\nSecond line\nLonger than the card');
  const first = await title.textContent();
  await p.keyboard.press('ArrowRight');
  await expect(title).not.toHaveText(first);
  await p.keyboard.press('ArrowLeft');
  await expect(title).toHaveText(first);
  await button(p, 'Close preview').click();
}

async function views(p) {
  await tool(p, 'Updated since my build');
  const ids = () => p.locator('[data-card]').evaluateAll((cards) => cards.map((c) => c.dataset.card));
  const updated = await ids();
  assert.ok(updated.length > 2 && updated.length < 46);
  await tool(p, 'Save this view');
  await p.getByRole('textbox', { name: 'View name' }).fill('Recent changes');
  await button(p, 'Save').click();
  await tool(p, 'Show all saved');
  await expect(p.locator('[data-card]')).toHaveCount(46);
  await p.reload();
  await tool(p, 'Recent changes');
  await expect(p.locator('button[value=mine]')).toHaveAttribute('aria-pressed', 'true');
  assert.deepEqual(await ids(), updated);
  await tool(p, 'Pick a game');
  const seen = new Set();
  for (let i = 0; i < updated.length; i++) {
    if (i) await button(p, 'Draw again').click();
    const name = await p.locator('#reader-title').textContent();
    assert.ok(!seen.has(name));
    seen.add(name);
  }
  await expect(button(p, 'New round')).toBeVisible();
  await p.keyboard.press('Escape');
  await button(p, 'Clear updated since my build').click();
}

async function batch(p) {
  const before = await state(p);
  await tool(p, 'Select games');
  await button(p, 'All 46').click();
  await button(p, 'Organize').click();
  await p.getByRole('combobox', { name: 'Action' }).click();
  await p.getByRole('option', { name: 'Add to new folder…' }).click();
  await p.getByRole('textbox', { name: 'Folder name' }).fill('Batch');
  await button(p, 'Apply').click();
  const changed = await state(p);
  const id = changed.folders.find((f) => f.name === 'Batch').id;
  assert.equal(Object.values(changed.entries).filter((e) => e.folders?.includes(id)).length, 46);
  await button(p, 'Undo').click();
  const after = await state(p);
  assert.deepEqual(after.entries, before.entries);
  assert.deepEqual(after.folders, before.folders);
}

async function switches(p) {
  await button(p.locator('[data-labpanel]'), 'Open').click();
  const round = p.getByRole('checkbox', { name: 'Round 8', exact: true });
  await round.click();
  await expect(button(p, 'Shelf tools')).toHaveCount(0);
  await expect(p.locator('[data-switch=page] input')).toBeChecked();
  await round.click();
  await expect(button(p, 'Shelf tools')).toBeVisible();
  const toggle = (id) => p.locator(`[data-switch="${id}"] input`).click();
  for (const id of ['quickLook', 'sinceBuild', 'savedViews', 'pickOne', 'batchEdit', 'compactMarks', 'quietNotes']) await toggle(id);
  await expect(button(p, 'Shelf tools')).toHaveCount(0);
  await expect(p.locator('[data-lab~=quietNotes], [data-lab~=compactMarks]')).toHaveCount(0);
  await p.reload();
  await expect(p.locator('[data-switch=pickOne] input')).not.toBeChecked();
  await button(p, 'As now').click();
  await expect(p.locator('[data-card]')).toHaveCount(16);
  await button(p, 'All new').click();
  await expect(p.locator('[data-switch=pickOne] input')).toBeChecked();
}

try {
  const p = await open(1220);
  for (const w of [1220, 900, 768, 1440]) await geometry(p, w);
  await editNote(p);
  await views(p);
  await batch(p);
  await switches(p);
  await p.close();
  const phone = await open(320, true, { ratingScale: 'stars' });
  for (const w of [320, 360, 390]) await geometry(phone, w);
  await button(phone, 'Filters').click();
  await expect(phone.getByPlaceholder('Authors...')).toBeVisible();
  await expect(button(phone, 'Interactive')).toBeVisible();
  await button(phone, 'Filters').click();
  await expect(button(phone, 'Interactive')).toHaveCount(0);
  await button(phone, 'Folders').click();
  await button(phone, 'Manage Fantasy').click();
  await expect(phone.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await phone.close();
  const own = await open(390, true, { place: 'page', ratingScale: 'ten' });
  await batch(own);
  await own.close();
  assert.deepEqual(errors, []);
  console.log('Passed: desktop and touch layouts, 7 widths, notes, reader, filters, draws, bulk undo, switches and both shelf layouts.');
} finally {
  await browser.close();
}
