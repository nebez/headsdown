import { test, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { decks } from '../../src/decks.js';
import { serveBuild } from './serve.mjs';

async function startRound(page, seconds) {
  await page.getByRole('radio', { name: `${seconds} sec`, exact: true }).check();
  await page.getByRole('button', { name: 'Start round', exact: true }).click();
  await page.clock.runFor(3100);
  await expect(page.locator('#word')).toBeVisible();
}

async function readyOffline(page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return;
    await new Promise(resolve => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
    });
  });
}

test('library shows all decks with their difficulty and size, help and installation', async ({ page }) => {
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.goto('./');
  for (const deck of decks) {
    const button = page.getByRole('button', { name: `Play ${deck.name}`, exact: true });
    await expect(button).toHaveAccessibleDescription(`${deck.difficulty} ${deck.words.length} cards`);
  }
  await page.getByRole('button', { name: 'Play this deck' }).click();
  const setup = page.getByRole('dialog');
  await expect(setup.getByText('Medium', { exact: true })).toBeVisible();
  await expect(setup.getByText('200 cards', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  for (const name of ['How to play', 'Install app']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();
  }
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  expect(failures).toEqual([]);
});

test('Chrome orientation sensor scores one card per gesture in landscape', async ({ page, context }) => {
  await page.setViewportSize({ width: 852, height: 393 });
  await page.clock.install();
  await page.goto('./');
  await page.getByRole('button', { name: 'Play this deck' }).click();
  await startRound(page, 30);
  const sensor = await context.newCDPSession(page);
  // Wait for Chrome to deliver each real sensor event before sending another.
  async function tilt(beta, gamma) {
    await page.evaluate(expected => {
      window.nextTiltSample = new Promise(resolve => {
        function sample(e) {
          // Chromium can first report a null reading before its virtual sensor is ready.
          if (!Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return;
          if (Math.abs(e.beta - expected.beta) > 0.5 || Math.abs(e.gamma - expected.gamma) > 0.5) return;
          window.removeEventListener('deviceorientation', sample);
          resolve({ beta: e.beta, gamma: e.gamma, trusted: e.isTrusted });
        }
        window.addEventListener('deviceorientation', sample);
      });
    }, { beta, gamma });
    await sensor.send('DeviceOrientation.setDeviceOrientationOverride', { alpha: 0, beta, gamma });
    const reading = await page.evaluate(() => window.nextTiltSample);
    expect(reading.trusted).toBe(true);
    expect(reading.beta).toBeCloseTo(beta, 0);
    expect(reading.gamma).toBeCloseTo(gamma, 0);
  }
  const word = page.locator('#word');
  const first = await word.innerText();
  await tilt(0, 89);
  await tilt(179, 35);
  await expect(word).not.toHaveText(first);
  const second = await word.innerText();
  await tilt(172, 32); // Hold the downward tilt.
  await expect(word).toHaveText(second);
  await page.clock.runFor(800);
  await tilt(0, 89);
  await tilt(0, 35);
  await expect(word).not.toHaveText(second);
  await page.clock.fastForward(31_000);
  await expect(page.getByRole('heading', { name: 'Round complete' })).toBeVisible();
  await expect(page.locator('#correct-count')).toHaveText('1');
  await expect(page.locator('#passed-count')).toHaveText('1');
  await expect(page.getByText(first, { exact: true })).toBeVisible();
  await expect(page.getByText(second, { exact: true })).toBeVisible();
});

for (const seconds of [30, 60, 90]) {
  test(`${seconds}-second round honors the selected duration and records touch and keyboard input`, async ({ page }) => {
    await page.addInitScript(() => {
      DeviceOrientationEvent.requestPermission = async () => 'denied';
    });
    await page.clock.install();
    await page.goto('./');
    await page.getByRole('button', { name: 'Play Animal Kingdom' }).click();
    await startRound(page, seconds);
    const card = page.locator('#word');
    expect(decks.find(deck => deck.id === 'animals').words).toContain(await card.innerText());
    await page.getByRole('button', { name: 'Correct', exact: true }).tap();
    await page.clock.runFor(800);
    await page.keyboard.press('ArrowUp');
    await page.clock.fastForward((seconds - 3) * 1000);
    await expect(card).toBeVisible();
    await page.clock.fastForward(3000);
    await expect(page.getByRole('heading', { name: 'Round complete' })).toBeVisible();
    await expect(page.locator('#correct-count')).toHaveText('1');
    await expect(page.locator('#passed-count')).toHaveText('1');
    await page.getByRole('button', { name: 'Play again' }).click();
    await expect(page.getByRole('radio', { name: `${seconds} sec`, exact: true })).toBeChecked();
  });
}

test('installable game survives a full Chrome restart offline with every deck available', async ({
  playwright, baseURL, launchOptions, viewport,
}) => {
  const profile = await mkdtemp(join(tmpdir(), 'headsdown-player-'));
  const options = { ...launchOptions, baseURL, viewport, isMobile: true, hasTouch: true };
  // Use a regular profile so Chrome evaluates installation and persists its offline cache.
  let context;
  try {
    context = await playwright.chromium.launchPersistentContext(profile, options);
    const first = context.pages()[0];
    await first.goto('./');
    await readyOffline(first);
    const cdp = await context.newCDPSession(first);
    const manifest = await cdp.send('Page.getAppManifest');
    expect(manifest.errors).toEqual([]);
    const data = JSON.parse(manifest.data);
    expect(data.display).toBe('standalone');
    expect(data.icons.map(icon => icon.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    expect(installabilityErrors).toEqual([]);
    const launch = new URL(data.start_url, manifest.url);
    expect(launch.pathname).toMatch(/^\/headsdown\//);
    expect(manifest.manifest.id).toBe(launch.href);
    await context.close();

    context = await playwright.chromium.launchPersistentContext(profile, { ...options, offline: true });
    const offline = context.pages()[0];
    await offline.clock.install();
    const response = await offline.goto(launch.href);
    expect(response.fromServiceWorker()).toBe(true);
    await offline.getByRole('button', { name: 'Play Myth & Magic' }).click();
    await startRound(offline, 30);
    const fantasyWords = decks.find(deck => deck.id === 'fantasy').words;
    expect(fantasyWords).toContain(await offline.locator('#word').innerText());
    await offline.getByRole('button', { name: 'Pass', exact: true }).tap();
    await offline.clock.fastForward(31_000);
    await expect(offline.locator('#passed-count')).toHaveText('1');
    await offline.getByRole('button', { name: 'Deck library' }).click();
    await expect(offline.getByRole('button', { name: 'Play this deck' })).toBeVisible();
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('reconnection downloads an update and keeps the active round playable', async ({ context, page }) => {
  const fixture = await mkdtemp(join(tmpdir(), 'headsdown-releases-'));
  let server;
  try {
    // Rebuild a second release in isolation. Other tests continue using dist/.
    await cp('dist', fixture, { recursive: true });
    await cp('scripts', join(fixture, 'scripts'), { recursive: true });
    const build = () => promisify(execFile)(process.execPath, [join(fixture, 'scripts/build.mjs')]);
    await build();
    server = await serveBuild(join(fixture, 'dist'));
    await page.clock.install();
    await page.goto(server.url);
    await readyOffline(page);
    await page.getByRole('button', { name: 'Play this deck' }).click();
    await startRound(page, 30);
    await context.setOffline(true);
    const html = join(fixture, 'index.html');
    const first = await readFile(html, 'utf8');
    await writeFile(html, first.replace('</head>', '<meta name="test-release" content="two"></head>'));
    await build();
    await context.setOffline(false);
    await expect.poll(() => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return Boolean(registration.waiting);
    })).toBe(true);
    await expect(page.locator('meta[name="test-release"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Correct', exact: true }).tap();
    await page.clock.fastForward(31_000);
    await expect(page.locator('#correct-count')).toHaveText('1');
    await page.getByRole('button', { name: 'Deck library' }).click();
    await expect(page.locator('meta[name="test-release"]')).toHaveCount(1);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('meta[name="test-release"]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Play this deck' })).toBeVisible();
  } finally {
    await server?.close();
    await rm(fixture, { recursive: true, force: true });
  }
});
