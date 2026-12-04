import { test, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { decks } from '../../src/decks.js';
import { serveBuild } from './serve.mjs';

const landscape = { width: 852, height: 393 };
const portrait = { width: 393, height: 852 };

async function chooseDurationAndStart(page, seconds) {
  await page.getByRole('radio', { name: `${seconds} sec`, exact: true }).check();
  await page.getByRole('button', { name: 'Start round', exact: true }).click();
}

async function startRound(page, seconds) {
  await page.setViewportSize(landscape);
  await chooseDurationAndStart(page, seconds);
  await expect(page.locator('.countdown')).toBeVisible();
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

// Wait for Chrome to deliver each real sensor event before sending another.
async function tilt(page, sensor, beta, gamma) {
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

test('portrait holds the lead-in, pauses a live round, and resumes the same card and clock', async ({ page, context }) => {
  const start = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  await page.goto('./');
  await page.getByRole('button', { name: 'Play this deck' }).click();
  await chooseDurationAndStart(page, 30);
  await expect(page.getByRole('heading', { name: 'Turn your phone', exact: true })).toBeVisible();
  await page.clock.fastForward(95_000);
  const word = page.locator('#word');
  await expect(word).toBeHidden();
  await expect(page.locator('.countdown')).toBeHidden();

  await page.setViewportSize(landscape);
  await expect(page.locator('.countdown')).toBeVisible();
  await expect(page.locator('.countdown')).toHaveText('3');
  await page.clock.runFor(1200);
  await expect(page.locator('.countdown')).toHaveText('2');
  await page.setViewportSize(portrait);
  await expect(page.locator('.countdown')).toBeHidden();
  await page.clock.fastForward(95_000);
  await page.setViewportSize(landscape);
  await expect(page.locator('.countdown')).toBeVisible();
  await expect(page.locator('.countdown')).toHaveText('2');
  await page.clock.runFor(1900);
  await expect(word).toBeVisible();
  await page.getByRole('button', { name: 'Correct', exact: true }).tap();
  await page.clock.runFor(1400);
  const second = await word.innerText();
  const time = await page.locator('#time-left').innerText();
  await page.setViewportSize(portrait);
  await expect(page.getByRole('heading', { name: 'Round paused', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Correct', exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Pass', exact: true })).toBeHidden();
  await page.keyboard.press('ArrowUp');
  const sensor = await context.newCDPSession(page);
  await tilt(page, sensor, 0, 89);
  await tilt(page, sensor, 179, 35);
  await page.clock.fastForward(95_000);
  await expect(page.getByRole('heading', { name: 'Round paused', exact: true })).toBeVisible();
  await page.setViewportSize(landscape);
  await expect(word).toBeVisible();
  await expect(word).toHaveText(second);
  await expect(page.locator('#time-left')).toHaveText(time);
  await page.keyboard.press('ArrowUp');
  await page.clock.fastForward(31_000);
  await expect(page.locator('#correct-count')).toHaveText('1');
  await expect(page.locator('#passed-count')).toHaveText('1');
});

async function screenColors(page) {
  return page.evaluate(() => {
    // Canvas normalizes hexadecimal and RGB spellings to the same CSS color.
    const ctx = document.createElement('canvas').getContext('2d');
    function normalize(color) {
      ctx.fillStyle = color;
      return ctx.fillStyle;
    }
    return {
      theme: normalize(document.querySelector('meta[name="theme-color"]').content),
      root: normalize(getComputedStyle(document.documentElement).backgroundColor),
      deck: normalize(getComputedStyle(document.querySelector('#round-page')).backgroundColor),
    };
  });
}

test('the page and browser theme follow each deck, then return to the library color', async ({ page }) => {
  await page.clock.install();
  await page.goto('./');
  const library = await screenColors(page);
  let previousColor = library.theme;
  for (const deck of ['At the Movies', 'Animal Kingdom']) {
    await page.getByRole('button', { name: `Play ${deck}`, exact: true }).click();
    await startRound(page, 30);
    const colors = await screenColors(page);
    expect(colors.theme).toBe(colors.deck);
    expect(colors.root).toBe(colors.deck);
    expect(colors.theme).not.toBe(previousColor);
    previousColor = colors.theme;
    await page.clock.fastForward(31_000);
    await page.getByRole('button', { name: 'Deck library' }).click();
    const restored = await screenColors(page);
    expect(restored.theme).toBe(library.theme);
    expect(restored.root).toBe(library.root);
  }
});

test('scoring and the final ten seconds play distinct cues; portrait silences the ticking', async ({ page }) => {
  await page.addInitScript(() => {
    // Observe the real Web Audio graph while Chrome plays the tones.
    window.playedTones = [];
    const create = BaseAudioContext.prototype.createOscillator;
    BaseAudioContext.prototype.createOscillator = function (...args) {
      const oscillator = create.apply(this, args);
      const start = oscillator.start.bind(oscillator);
      oscillator.start = (...timing) => {
        window.playedTones.push(oscillator.type);
        return start(...timing);
      };
      return oscillator;
    };
  });
  const start = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  await page.goto('./');
  await page.getByRole('button', { name: 'Play this deck' }).click();
  await startRound(page, 30);
  async function takeTones() {
    return page.evaluate(() => window.playedTones.splice(0));
  }
  const word = page.locator('#word');
  await takeTones();
  const first = await word.innerText();
  await page.getByRole('button', { name: 'Correct', exact: true }).tap();
  const success = page.locator('.game-feedback[data-value="correct"]');
  await expect(success).toContainText(/correct/i);
  await expect(success).toContainText(first);
  const correctTones = await takeTones();
  expect(correctTones.length).toBeGreaterThan(0);
  await page.clock.runFor(900);
  await expect(word).not.toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const second = await word.innerText();
  await page.getByRole('button', { name: 'Pass', exact: true }).tap();
  const passed = page.locator('.game-feedback[data-value="pass"]');
  await expect(passed).toContainText(/pass/i);
  await expect(passed).toContainText(second);
  const passTones = await takeTones();
  expect(passTones.length).toBeGreaterThan(0);
  expect(passTones).not.toEqual(correctTones);
  await page.clock.runFor(700);
  await expect(word).toHaveCSS('animation-name', 'none');

  await page.clock.runFor(17_800);
  await expect(page.locator('#time-left')).toHaveText('11');
  expect(await takeTones()).toEqual([]);
  await page.clock.runFor(1000);
  await expect(page.locator('.timer[data-urgent] #time-left')).toHaveText('10');
  expect((await takeTones()).length).toBeGreaterThan(0);
  await page.setViewportSize(portrait);
  await expect(page.getByRole('heading', { name: 'Round paused', exact: true })).toBeVisible();
  await takeTones();
  await page.clock.fastForward(30_000);
  expect(await takeTones()).toEqual([]);
  await page.setViewportSize(landscape);
  await expect(page.locator('#word')).toBeVisible();
  await takeTones();
  await page.clock.runFor(1000);
  await expect(page.locator('#time-left')).toHaveText('9');
  expect((await takeTones()).length).toBeGreaterThan(0);
});

test('Chrome orientation sensor scores one card per gesture in landscape', async ({ page, context }) => {
  await page.clock.install();
  await page.goto('./');
  await page.getByRole('button', { name: 'Play this deck' }).click();
  await startRound(page, 30);
  const sensor = await context.newCDPSession(page);
  const word = page.locator('#word');
  const first = await word.innerText();
  await tilt(page, sensor, 0, 89);
  await tilt(page, sensor, 179, 35);
  await expect(word).not.toHaveText(first);
  const second = await word.innerText();
  await tilt(page, sensor, 172, 32); // Hold the downward tilt.
  await expect(word).toHaveText(second);
  await page.clock.runFor(800);
  await tilt(page, sensor, 0, 89);
  await tilt(page, sensor, 0, 35);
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
