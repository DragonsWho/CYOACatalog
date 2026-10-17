// Chat "new here" marks: the guarantees users notice when broken. Reader = TEST_USER on
// /chat/threads (index in the middle, rooms + topics in the side panel, nothing active); writer =
// TEST_USER2 over the API. Each case states the latency budget it guards: live events must show
// within seconds, and so must what happened while the reader was away (the minute ping is only a
// fallback, not the delivery path).

import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { TEST_USER, TEST_USER2 } from '../constants';
import { getAdminToken, getUserToken } from '../helpers/pb-api';
import { loginViaApi } from '../helpers/login';

const API = '/api/custom/shoutbox';
// Well under the 60 s ping: passing within it proves the mark didn't wait for the fallback.
const FAST = 10_000;

// The server enforces a min gap between one user's posts; ride 429s out.
async function post(request: APIRequestContext, token: string, channel: string, text: string, replyTo?: string) {
  const headers = { Authorization: `Bearer ${token}` };
  const data = replyTo ? { text, channel, reply_to: replyTo } : { text, channel };
  let res = await request.post(API, { data, headers });
  for (let i = 0; res.status() === 429 && i < 15; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    res = await request.post(API, { data, headers });
  }
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { id: string }).id;
}

// "New game: ..." announcement: written by the server WITHOUT a channel, shown in the default room.
async function systemPost(request: APIRequestContext, text: string) {
  const res = await request.post('/api/collections/shoutbox_messages/records', {
    data: { text, kind: 'system', channel: '' },
    headers: { Authorization: `Bearer ${await getAdminToken()}` },
  });
  expect(res.status(), await res.text()).toBe(200);
}

// "@" next to a room: side panel row and the index's room pill.
async function mentionMarks(page: Page, name: string): Promise<number> {
  return page.evaluate((n) => Array.from(document.querySelectorAll('button'))
    .filter((b) => (b.textContent ?? '').replace(/[#@\s]/gu, '') === n
      && Array.from(b.querySelectorAll('span,div')).some((x) => x.textContent === '@'))
    .length, name);
}

async function newThread(request: APIRequestContext, token: string, title: string) {
  const res = await request.post(`${API}/community/rooms`, {
    data: { title, tags: ['sfw'], op_text: `${title} opening post` },
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()).room as { id: string; slug: string };
}

// Side panel row: bold = unread (nothing is active on the index, so bold can't mean "open").
async function sideUnread(page: Page, name: string): Promise<boolean | null> {
  return page.evaluate((n) => {
    // Room rows read "#Name" (the hash is a child span); topic rows carry the title attribute.
    const b = Array.from(document.querySelectorAll('button'))
      .find((x) => (x.getAttribute('title') ?? '').startsWith(n)
        || (x.textContent ?? '').trim().replace(/^[#🔒]\s*/u, '').startsWith(n));
    return b ? Number(getComputedStyle(b).fontWeight) >= 600 : null;
  }, name);
}

// Index row: the left stripe is painted only on unread rows.
async function indexUnread(page: Page, title: string): Promise<boolean | null> {
  return page.evaluate((t) => {
    const rows = Array.from(document.querySelectorAll('div')).filter((d) => (
      getComputedStyle(d).borderLeftWidth === '2px' && (d.textContent ?? '').includes(t)
      && !Array.from(d.querySelectorAll('div')).some((c) => (
        getComputedStyle(c).borderLeftWidth === '2px' && (c.textContent ?? '').includes(t)))
    ));
    if (!rows.length) return null;
    return getComputedStyle(rows[0]).borderLeftColor !== 'rgba(0, 0, 0, 0)';
  }, title);
}

// Header chat icon: "Chat — N new" / "Chat — someone wrote to you" / "Chat".
async function headerBadge(page: Page): Promise<number | 'personal'> {
  const label = await page.locator('button[aria-label^="Chat"]').first().getAttribute('aria-label').catch(() => null);
  if (!label) return -1;
  if (label.includes('wrote to you')) return 'personal';
  const m = label.match(/(\d+) new/);
  return m ? Number(m[1]) : 0;
}

// Load a page and wait for its first sync answer: before it, "0" only means "not asked yet".
async function synced(page: Page, path = '/') {
  const answer = page.waitForResponse((r) => r.url().includes('/shoutbox/ping') && r.ok(), { timeout: 20_000 });
  if (path === 'reload') await page.reload();
  else await page.goto(path);
  await answer;
}

async function openIndex(page: Page) {
  await page.goto('/chat/threads');
  await page.waitForRequest((r) => r.url().includes('/api/realtime') && r.method() === 'POST', { timeout: 20_000 });
}

// Open a room/topic and sit at its tail long enough for the read mark (throttled to 1/s).
async function read(page: Page, path: string) {
  await page.goto(path);
  await page.waitForTimeout(3500);
}

test.describe('chat unread marks', () => {
  test.describe.configure({ timeout: 120_000 });
  let writer = '';

  test.beforeAll(async () => {
    writer = await getUserToken(TEST_USER2.username, TEST_USER2.password);
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await loginViaApi(page, TEST_USER);
    await expect(page.getByText(TEST_USER.username).first()).toBeVisible({ timeout: 10_000 });
  });

  test('topic reply while away lights on return, not a minute later', async ({ page, request }) => {
    const title = `Away ${Date.now() % 1e6}`;
    const t = await newThread(request, writer, title);
    await post(request, writer, t.slug, 'first reply');
    await read(page, `/chat/t/${t.slug}`);
    await page.goto('/');
    await post(request, writer, t.slug, 'reply while away');
    await openIndex(page);
    await expect.poll(() => sideUnread(page, title), { timeout: FAST }).toBe(true);
    await expect.poll(() => indexUnread(page, title), { timeout: FAST }).toBe(true);
  });

  test('room message while away lights on return', async ({ page, request }) => {
    await read(page, '/chat/r/suggestions');
    await page.goto('/');
    await post(request, writer, 'suggestions', `room while away ${Date.now()}`);
    await openIndex(page);
    await expect.poll(() => sideUnread(page, 'Suggestions'), { timeout: FAST }).toBe(true);
    // Leave the room read: the header tests count from a clean slate.
    await read(page, '/chat/r/suggestions');
  });

  test('live topic reply lights at once', async ({ page, request }) => {
    const title = `Live ${Date.now() % 1e6}`;
    const t = await newThread(request, writer, title);
    await post(request, writer, t.slug, 'first reply');
    await read(page, `/chat/t/${t.slug}`);
    await openIndex(page);
    await page.waitForTimeout(2000);
    expect(await indexUnread(page, title)).toBe(false);
    await post(request, writer, t.slug, 'live reply');
    await expect.poll(() => sideUnread(page, title), { timeout: 5_000 }).toBe(true);
    await expect.poll(() => indexUnread(page, title), { timeout: 5_000 }).toBe(true);
  });

  test('opened topic with no replies still lights on its first reply', async ({ page, request }) => {
    const title = `Empty ${Date.now() % 1e6}`;
    const t = await newThread(request, writer, title);
    await read(page, `/chat/t/${t.slug}`);
    await page.goto('/');
    await post(request, writer, t.slug, 'first ever reply');
    await openIndex(page);
    await expect.poll(() => indexUnread(page, title), { timeout: FAST }).toBe(true);
  });

  test('read topic stays unlit after reload', async ({ page, request }) => {
    const title = `Read ${Date.now() % 1e6}`;
    const t = await newThread(request, writer, title);
    await post(request, writer, t.slug, 'only reply');
    await read(page, `/chat/t/${t.slug}`);
    await openIndex(page);
    // Past the first ping and the list fetches: nothing may re-light a topic read to its end.
    await page.waitForTimeout(8_000);
    expect(await sideUnread(page, title)).toBe(false);
    expect(await indexUnread(page, title)).toBe(false);
  });

  // ---- header badge: same store, outside chat ----

  test('header: pinned topic counts, unfollowed topic does not', async ({ page, request }) => {
    const me = await getUserToken(TEST_USER.username, TEST_USER.password);
    const pinned = await newThread(request, writer, `Pinned ${Date.now() % 1e6}`);
    const other = await newThread(request, writer, `Other ${Date.now() % 1e6}`);
    const pin = await request.post(`${API}/pins`, {
      data: { pins: [pinned.id] }, headers: { Authorization: `Bearer ${me}` },
    });
    expect(pin.status(), await pin.text()).toBe(200);
    // Pinning happens from inside the topic, so its opening post is read.
    await read(page, `/chat/t/${pinned.slug}`);
    await synced(page);
    expect(await headerBadge(page)).toBe(0);
    await post(request, writer, other.slug, 'nobody follows this');
    await synced(page, 'reload');
    expect(await headerBadge(page)).toBe(0);
    await post(request, writer, pinned.slug, 'you pinned this');
    await page.reload();
    await expect.poll(() => headerBadge(page), { timeout: FAST }).toBe(1);
    await read(page, `/chat/t/${pinned.slug}`);
  });

  test('header: room message counts; reading the room clears it', async ({ page, request }) => {
    await synced(page);
    expect(await headerBadge(page)).toBe(0);
    await post(request, writer, 'suggestions', `header room ${Date.now()}`);
    await page.reload();
    await expect.poll(() => headerBadge(page), { timeout: FAST }).toBe(1);
    await read(page, '/chat/r/suggestions');
    await expect.poll(() => headerBadge(page), { timeout: FAST }).toBe(0);
    // ...and it stays read across a reload (the mark reached the server or the store).
    await synced(page);
    expect(await headerBadge(page)).toBe(0);
  });

  test('header: my own message from another device is not "new"', async ({ page, request }) => {
    const me = await getUserToken(TEST_USER.username, TEST_USER.password);
    await synced(page);
    expect(await headerBadge(page)).toBe(0);
    await post(request, me, 'suggestions', `from my phone ${Date.now()}`);
    await synced(page, 'reload');
    expect(await headerBadge(page)).toBe(0);
  });

  test('read on one device clears the other', async ({ page, browser, request }) => {
    await synced(page);
    expect(await headerBadge(page)).toBe(0);
    await post(request, writer, 'suggestions', `two devices ${Date.now()}`);
    await page.reload();
    await expect.poll(() => headerBadge(page), { timeout: FAST }).toBe(1);
    // Second device: fresh browser context, same account, reads the room.
    const other = await browser.newContext();
    const phone = await other.newPage();
    await phone.setViewportSize({ width: 1400, height: 900 });
    await phone.goto('/');
    await loginViaApi(phone, TEST_USER);
    await read(phone, '/chat/r/suggestions');
    await phone.waitForTimeout(2000);
    await other.close();
    // Back on the first device: the next sync (on focus/reload) brings the server mark.
    await page.reload();
    await expect.poll(() => headerBadge(page), { timeout: FAST }).toBe(0);
  });

  test('header: reply in my own topic counts on any page', async ({ page, request }) => {
    const me = await getUserToken(TEST_USER.username, TEST_USER.password);
    const t = await newThread(request, me, `Mine ${Date.now() % 1e6}`);
    await synced(page);
    expect(await headerBadge(page)).toBe(0);
    await post(request, writer, t.slug, 'reply in your topic');
    await page.reload();
    // A reply in my topic is addressed to me: the badge shows "!" (or a count), never nothing.
    await expect.poll(async () => (await headerBadge(page)) !== 0, { timeout: FAST }).toBe(true);
    await read(page, `/chat/t/${t.slug}`);
    await synced(page);
    expect(await headerBadge(page)).toBe(0);
  });

  test('room opened from the index lands at its tail', async ({ page, request }) => {
    // Short viewport so a few long messages overflow the feed.
    await page.setViewportSize({ width: 1400, height: 520 });
    for (let i = 0; i < 6; i++) {
      await post(request, writer, 'general', `tail ${i}\n` + 'line\n'.repeat(12) + `end ${i}`);
    }
    await openIndex(page);
    await page.locator('button', { hasText: /^#?General$/ }).first().click();
    await expect(page).toHaveURL(/\/chat\/r\/general/);
    await page.waitForTimeout(2500);
    const gap = await page.evaluate(() => {
      const feed = Array.from(document.querySelectorAll<HTMLElement>('div'))
        .find((d) => d.querySelector('[data-mid]') && /auto|scroll/.test(getComputedStyle(d).overflowY));
      return feed ? feed.scrollHeight - feed.scrollTop - feed.clientHeight : -1;
    });
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(60);
  });

  test('reply "@" clears on reading even when a system post is the newest', async ({ page, request }) => {
    const me = await getUserToken(TEST_USER.username, TEST_USER.password);
    const mine = await post(request, me, 'general', `quote me ${Date.now()}`);
    await post(request, writer, 'general', 'replying to you', mine);
    await systemPost(request, `New game: Test ${Date.now()}`);
    await openIndex(page);
    // Both places: side panel and the room pill in the middle.
    await expect.poll(() => mentionMarks(page, 'General'), { timeout: FAST }).toBe(2);
    await read(page, '/chat/r/general');
    await openIndex(page);
    await page.waitForTimeout(2000);
    expect(await mentionMarks(page, 'General')).toBe(0);
    // Server side too: a reload must not bring it back.
    await synced(page, '/chat/threads');
    await page.waitForTimeout(2000);
    expect(await mentionMarks(page, 'General')).toBe(0);
  });
});
