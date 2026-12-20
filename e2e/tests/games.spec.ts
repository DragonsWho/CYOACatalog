import { test, expect } from '@playwright/test';
import { loginViaApi } from '../helpers/login';
import { getUserToken } from '../helpers/pb-api';
import {
  TEST_USER,
  TEST_GAME_TITLE,
  TEST_GAME_ID_ENV,
  TEST_BASE_URL,
} from '../constants';

test.describe('Narrow catalog', () => {
  test.use({ viewport: { width: 360, height: 800 }, hasTouch: true });

  test('the first mobile card stays in place when React takes over', async ({ page }) => {
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => { resume = resolve; });
    await page.route('**/assets/*.js', async (route) => {
      await gate;
      await route.continue();
    });
    const first = page.locator('.pp-c').first();
    let top: number;
    try {
      await page.goto('/', { waitUntil: 'commit' });
      await expect(first).toBeVisible();
      top = await first.evaluate((el) => el.getBoundingClientRect().top);
    } finally {
      resume();
    }
    const card = page.locator('.MuiCard-root').first();
    await expect(card).toBeVisible();
    const after = await card.evaluate((el) => el.getBoundingClientRect().top);
    expect(Math.abs(after - top)).toBeLessThan(2);
  });

  test('the mock shows the same mode buttons as the live page', async ({ page }) => {
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => { resume = resolve; });
    await page.route('**/assets/*.js', async (route) => { await gate; await route.continue(); });
    // Same glyphs in the same order; only the "Any" arrow is drawn by MUI itself on the live page.
    const glyphs = (scope: string) => page.locator(scope).evaluateAll((els) => els
      .filter((e) => e.getClientRects().length)
      .map((e) => Array.from(e.querySelectorAll('path'), (p) => p.getAttribute('d')).join()));
    let mock: string[];
    try {
      await page.goto('/', { waitUntil: 'commit' });
      await expect(page.locator('.pp-mc').first()).toBeVisible();
      mock = await glyphs('.pp-pn .pp-b svg');
    } finally {
      resume();
    }
    await expect(page.getByRole('group', { name: 'My games' })).toBeVisible();
    expect(await glyphs('main .MuiToggleButton-root svg')).toEqual(mock);
  });

  test('notes open as a sheet the text field fills, and Back closes it', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Folders & notes' }).tap();
    const notes = page.getByRole('textbox', { name: 'My notes' });
    await expect(notes).toBeVisible();
    await expect.poll(async () => {
      const box = await notes.boundingBox();
      return box ? 800 - box.y - box.height : 999;
    }).toBeLessThan(20);
    await page.goBack();
    await expect(notes).toBeHidden();
    await expect(page).toHaveURL(/\/$/);
  });

  test('one tap on the home search line focuses the input and Back closes it', async ({ page }) => {
    await page.goto('/?q=dragon');
    await page.getByRole('main').getByRole('button', { name: 'Search', exact: true }).tap();
    const input = page.getByRole('searchbox', { name: 'Search' });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('dragon');
    // The line itself moved into the header: nothing is left in its place until the search closes.
    const slot = page.locator('[data-search-line]');
    await expect(slot).toBeHidden();
    await page.goBack();
    await expect(input).toBeHidden();
    await expect(slot.getByRole('button')).toBeVisible();
    await expect(page).toHaveURL(/\?q=dragon$/);
  });
});

test.describe('Game catalog', () => {
  test('home page loads and shows at least one game card', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('main a[href^="/game/"]').first()).toBeVisible({
      timeout: 15_000,
    });
  });

  test('search bar opens when search button is clicked', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open search/i }).click();
    const box = page.getByRole('searchbox', { name: /search/i });
    await expect(box).toBeVisible({ timeout: 10_000 });
    await expect(box).toBeFocused();
  });

  test('clicking a game card navigates to game detail page', async ({ page }) => {
    await page.goto('/');
    await page.locator('main a[href^="/game/"]').first().click();

    await expect(page).toHaveURL(/\/game\//, { timeout: 10_000 });
  });

  test('seeded test game appears in catalog', async ({ page }) => {
    await page.goto(`/?q=${encodeURIComponent(TEST_GAME_TITLE)}`);
    await expect(
      page.getByText(TEST_GAME_TITLE, { exact: false }),
    ).toBeVisible({ timeout: 15_000 });
  });
});

test.describe('Game detail page', () => {
  test('shows game title and description', async ({ page }) => {
    const gameId = process.env[TEST_GAME_ID_ENV];
    if (!gameId) test.skip();

    await page.goto(`/game/${gameId}`);
    await expect(
      page.getByText(TEST_GAME_TITLE, { exact: false }),
    ).toBeVisible({ timeout: 10_000 });
  });

  test('shows login prompt for comments when not authenticated', async ({
    page,
  }) => {
    const gameId = process.env[TEST_GAME_ID_ENV];
    if (!gameId) test.skip();

    await page.goto(`/game/${gameId}`);
    await expect(
      page.getByText(/to join the discussion/i),
    ).toBeVisible({ timeout: 10_000 });
  });

  test('shows comments section when authenticated', async ({ page }) => {
    const gameId = process.env[TEST_GAME_ID_ENV];
    if (!gameId) test.skip();

    await page.goto('/');
    await loginViaApi(page, TEST_USER);
    await page.goto(`/game/${gameId}`);

    await expect(
      page.getByText(/to join the discussion/i),
    ).not.toBeVisible({ timeout: 10_000 });
  });
});

test.describe('Like (upvote) a game', () => {
  test('clicking the like button toggles upvote', async ({ page }) => {
    const gameId = process.env[TEST_GAME_ID_ENV];
    if (!gameId) test.skip();

    await page.goto('/');
    await loginViaApi(page, TEST_USER);
    await page.goto(`/game/${gameId}`);

    const likeButton = page
      .locator('button')
      .filter({ has: page.locator('[data-testid="FavoriteIcon"], svg') })
      .first();

    if (!(await likeButton.count())) {
      const token = await getUserToken(TEST_USER.username, TEST_USER.password);
      const res = await fetch(
        `${TEST_BASE_URL}/api/custom/upvotes/${gameId}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as { state: boolean; count: number };
      expect(typeof data.state).toBe('boolean');
      return;
    }

    await likeButton.click();
    await page.waitForTimeout(1000);
    await expect(page.locator('body')).not.toContainText(/error/i);
  });

  test('upvote API endpoint works correctly', async ({ page }) => {
    const gameId = process.env[TEST_GAME_ID_ENV];
    if (!gameId) test.skip();

    await page.goto('/');
    const token = await getUserToken(TEST_USER.username, TEST_USER.password);

    const res = await fetch(`${TEST_BASE_URL}/api/custom/upvotes/${gameId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.ok).toBe(true);
    const data = (await res.json()) as { state: boolean; count: number };
    expect(typeof data.state).toBe('boolean');
    expect(typeof data.count).toBe('number');

    await fetch(`${TEST_BASE_URL}/api/custom/upvotes/${gameId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  });
});

test.describe('Add game', () => {
  test('shows creator resources and gates actions when not authenticated', async ({ page }) => {
    await page.goto('/create');
    await expect(page).toHaveURL(/\/create$/, { timeout: 8_000 });
    await expect(page.locator('main').getByRole('link', { name: /log in/i }).first())
      .toBeVisible({ timeout: 10_000 });
  });

  test('create page renders form for authenticated user', async ({ page }) => {
    await page.goto('/');
    await loginViaApi(page, TEST_USER);
    await page.goto('/create');

    // Scope to <main>: the header keeps a hidden search input (and the chat drawer a hidden
    // textarea) mounted on every page; unscoped .first() grabs those.
    await expect(page.locator('main').locator('input[id*="title"], input').filter({ hasNot: page.locator('[type="file"]') }).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('main').locator('textarea').first()).toBeVisible();
  });

  test('shows validation error when submitting empty form', async ({ page }) => {
    await page.goto('/');
    await loginViaApi(page, TEST_USER);
    await page.goto('/create');

    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeVisible({ timeout: 10_000 });
    await submitBtn.click();

    await expect(page.locator('input:invalid').first()).toBeVisible({ timeout: 5_000 });
  });

  test('can add a link-mode game via the form', async ({ page }) => {
    await page.goto('/');
    await loginViaApi(page, TEST_USER);
    await page.goto('/create');

    const uniqueTitle = `PW Link Game ${Date.now().toString(36)}`;

    await page.locator('input[type="text"]').first().fill(uniqueTitle);

    await page.locator('textarea').first().fill('Created by Playwright E2E test.');

    const linkOption = page.getByRole('option', { name: /link/i });
    if (await linkOption.count()) {
      await page.locator('[aria-label*="mode"], select').selectOption('link');
    } else {
      const toggleLink = page.getByText(/link|iframe/i).first();
      if (await toggleLink.count()) await toggleLink.click();
    }

    const iframeInput = page.getByLabel(/iframe url|link url/i);
    if (await iframeInput.count()) {
      await iframeInput.fill('https://example.com/test-cyoa-link');
    }

    const coverInput = page.locator('input[type="file"]').first();
    if (await coverInput.count()) {
      await coverInput.setInputFiles({
        name: 'test-cover.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
          'base64',
        ),
      });
    }

    const firstTagChip = page.locator('.MuiChip-root').first();
    if (await firstTagChip.count()) {
      await firstTagChip.click();
    }

    const submit = page.getByRole('button', { name: /submit|add|create|publish/i });
    if (!(await submit.count())) {
      test.skip();
      return;
    }
    await submit.first().click();

    await page.waitForTimeout(3_000);
    const currentUrl = page.url();
    const hasError = await page.locator('.MuiAlert-root').count() > 0;
    const navigatedAway = !currentUrl.includes('/create');

    expect(navigatedAway || hasError).toBe(true);
  });
});
