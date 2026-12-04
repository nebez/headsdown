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
  await expect(page.getByRole('button', { name: /^(pass|correct)$/i, includeHidden: true })).toHaveCount(0);
  await expect(page.locator('.game-hint').filter({ hasText: /\btap\b/i })).toHaveCount(0);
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

async function tiltCard(page, sensor, outcome) {
  await tilt(page, sensor, 0, 89);
  await tilt(page, sensor, outcome === 'correct' ? 179 : 0, 35);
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
  const sensor = await context.newCDPSession(page);
  await tiltCard(page, sensor, 'correct');
  await page.clock.runFor(1400);
  const second = await word.innerText();
  const time = await page.locator('#time-left').innerText();
  await page.setViewportSize(portrait);
  await expect(page.getByRole('heading', { name: 'Round paused', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Correct', exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Pass', exact: true })).toBeHidden();
  await tiltCard(page, sensor, 'correct');
  await page.clock.fastForward(95_000);
  await expect(page.getByRole('heading', { name: 'Round paused', exact: true })).toBeVisible();
  await page.setViewportSize(landscape);
  await expect(word).toBeVisible();
  await expect(word).toHaveText(second);
  await expect(page.locator('#time-left')).toHaveText(time);
  await tiltCard(page, sensor, 'pass');
  await page.clock.fastForward(31_000);
  await expect(page.locator('#correct-count')).toHaveText('1');
  await expect(page.locator('#passed-count')).toHaveText('1');
});

test('offline audio says three, two, one and Go with the first card, once each across rotation', async ({
  context, page,
}) => {
  await page.addInitScript(() => {
    window.countdownClips = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const result = start.apply(this, args);
      const clip = { buffer: this.buffer };
      window.countdownClips.push(clip);
      // Let the same render finish placing its digit or first card into the DOM.
      queueMicrotask(() => {
        clip.screen = document.querySelector('#word')?.textContent || document.querySelector('.countdown')?.textContent;
      });
      return result;
    };
  });
  const start = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  await page.goto('./');
  await readyOffline(page);
  await context.setOffline(true);
  expect((await page.reload()).fromServiceWorker()).toBe(true);
  await page.getByRole('button', { name: 'Play this deck' }).tap();
  await page.getByRole('radio', { name: '30 sec' }).check();
  await page.getByRole('button', { name: 'Start round' }).tap();
  await expect(page.getByRole('heading', { name: 'Turn your phone' })).toBeVisible();
  const screens = () => page.evaluate(() => window.countdownClips.map(clip => clip.screen));
  expect(await screens()).toEqual([]);

  await page.setViewportSize(landscape);
  const countdown = page.locator('.countdown');
  await expect(countdown).toBeVisible();
  await expect.poll(screens).toEqual(['3']);
  await page.clock.runFor(1300);
  await expect(countdown).toHaveText('2');
  expect(await screens()).toEqual(['3', '2']);

  await page.setViewportSize(portrait);
  await expect(countdown).toBeHidden();
  await page.clock.fastForward(10_000);
  await page.setViewportSize(landscape);
  await expect(countdown).toBeVisible();
  await page.clock.runFor(650);
  await expect(countdown).toHaveText('2');
  expect(await screens()).toEqual(['3', '2']);

  await page.clock.runFor(100);
  await expect(countdown).toHaveText('1');
  expect(await screens()).toEqual(['3', '2', '1']);
  await page.clock.runFor(1000);
  const word = page.locator('#word');
  await expect(word).toBeVisible();
  const firstWord = await word.innerText();
  await page.clock.runFor(1000);
  expect(await screens()).toEqual(['3', '2', '1', firstWord]);

  // Match the samples actually played against independently decoded cached WAVs.
  const matches = await page.evaluate(async () => {
    const names = ['three', 'two', 'one', 'go'];
    return Promise.all(window.countdownClips.map(async ({ buffer }, index) => {
      const file = await fetch('./public/audio/' + names[index] + '.wav');
      const decoder = new OfflineAudioContext(1, 1, buffer.sampleRate);
      const decoded = await decoder.decodeAudioData(await file.arrayBuffer());
      const actual = buffer.getChannelData(0);
      const expected = decoded.getChannelData(0);
      return actual.length === expected.length
        && actual.some(sample => Math.abs(sample) > 0.01)
        && actual.every((sample, i) => sample === expected[i]);
    }));
  });
  expect(matches).toEqual([true, true, true, true]);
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

test('scoring and the final ten seconds play distinct cues; portrait silences the ticking', async ({ page, context }) => {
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
  const sensor = await context.newCDPSession(page);
  await tiltCard(page, sensor, 'correct');
  const success = page.locator('.game-feedback[data-value="correct"]');
  await expect(success).toContainText(/correct/i);
  await expect(success).toContainText(first);
  const correctTones = await takeTones();
  expect(correctTones.length).toBeGreaterThan(0);
  await page.clock.runFor(900);
  await expect(word).not.toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const second = await word.innerText();
  await tiltCard(page, sensor, 'pass');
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
  test(`${seconds}-second round honors the selected duration and scores both tilt directions`, async ({ page, context }) => {
    await page.clock.install();
    await page.goto('./');
    await page.getByRole('button', { name: 'Play Animal Kingdom' }).click();
    await startRound(page, seconds);
    const card = page.locator('#word');
    expect(decks.find(deck => deck.id === 'animals').words).toContain(await card.innerText());
    const sensor = await context.newCDPSession(page);
    await tiltCard(page, sensor, 'correct');
    await page.clock.runFor(800);
    await tiltCard(page, sensor, 'pass');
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

test('a phone can retry denied motion access from the same setup and then tilt to score', async ({ page, context }) => {
  await page.addInitScript(() => {
    let attempts = 0;
    DeviceOrientationEvent.requestPermission = async () => ++attempts === 1 ? 'denied' : 'granted';
  });
  await page.clock.install();
  await page.setViewportSize(landscape);
  await page.goto('./');
  await page.getByRole('button', { name: 'Play Animal Kingdom' }).tap();
  await page.getByRole('radio', { name: '30 sec' }).check();
  const start = page.getByRole('button', { name: 'Start round', exact: true });
  await start.tap();
  const issue = page.locator('#motion-issue');
  await expect(issue).toBeVisible();
  await expect(issue).toContainText(/motion|tilt/i);
  await page.clock.fastForward(95_000);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('#round-page')).toBeHidden();
  await expect(start).toBeEnabled();
  await start.tap();
  await expect(page.locator('.countdown')).toBeVisible();
  await page.clock.runFor(3100);
  await expect(page.locator('#word')).toBeVisible();
  await tiltCard(page, await context.newCDPSession(page), 'correct');
  await page.clock.fastForward(31_000);
  await expect(page.locator('#correct-count')).toHaveText('1');
});

test('a phone without an orientation sensor stays in setup', async ({ page }) => {
  await page.addInitScript(() => { delete window.DeviceOrientationEvent; });
  await page.setViewportSize(landscape);
  await page.goto('./');
  await page.getByRole('button', { name: 'Play this deck' }).tap();
  await page.getByRole('button', { name: 'Start round' }).tap();
  await expect(page.locator('#motion-issue')).toBeVisible();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('#round-page')).toBeHidden();
});

test.describe('desktop keyboard play', () => {
  test.use({ viewport: landscape, isMobile: false, hasTouch: false });

  test('a desktop without motion scores with the down and up arrow keys', async ({ page }) => {
    await page.addInitScript(() => { delete window.DeviceOrientationEvent; });
    await page.clock.install();
    await page.goto('./');
    await page.getByRole('button', { name: 'Play this deck' }).click();
    await startRound(page, 30);
    await page.keyboard.press('ArrowDown');
    await page.clock.runFor(800);
    await page.keyboard.press('ArrowUp');
    await page.clock.fastForward(31_000);
    await expect(page.locator('#correct-count')).toHaveText('1');
    await expect(page.locator('#passed-count')).toHaveText('1');
  });
});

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
    await tiltCard(offline, await context.newCDPSession(offline), 'pass');
    await offline.clock.fastForward(31_000);
    await expect(offline.locator('#passed-count')).toHaveText('1');
    await offline.getByRole('button', { name: 'Deck library' }).click();
    await expect(offline.getByRole('button', { name: 'Play this deck' })).toBeVisible();
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

// Each test owns its origin and both builds. A single held asset makes the download
// observable even on loopback without slowing other tests or changing the worker.
const updateTest = test.extend({
  releases: async ({}, use) => {
    const fixture = await mkdtemp(join(tmpdir(), 'headsdown-releases-'));
    let held = Promise.withResolvers();
    const extraAsset = 'public/new-release.txt';
    let server;
    try {
      const sources = ['index.html', 'manifest.webmanifest', 'src', 'public', 'scripts', 'THIRD-PARTY-NOTICES.md'];
      await Promise.all(sources.map(source => cp(source, join(fixture, source), { recursive: true })));
      const catalog = join(fixture, 'src', 'decks.js');
      const fullCatalog = await readFile(catalog, 'utf8');
      // The installed release predates the three newest decks.
      await writeFile(catalog, fullCatalog + '\ndecks.splice(-3);\n');
      const build = () => promisify(execFile)(process.execPath, [join(fixture, 'scripts/build.mjs')]);
      await build();
      server = await serveBuild(join(fixture, 'dist'), 0, asset => {
        if (asset === extraAsset) return held.promise;
      });
      await use({
        url: server.url,
        async publish() {
          const html = join(fixture, 'index.html');
          const first = await readFile(html, 'utf8');
          await writeFile(html, first.replace('</head>', '<meta name="test-release" content="two"></head>'));
          await writeFile(catalog, fullCatalog);
          await writeFile(join(fixture, extraAsset), 'Second release');
          await build();
        },
        servedAsset: join(fixture, 'dist', extraAsset),
        holdDownload() { held = Promise.withResolvers(); },
        finishDownload() { held.resolve(); },
      });
    } finally {
      held.resolve();
      await server?.close();
      await rm(fixture, { recursive: true, force: true });
    }
  },
});

updateTest('a library left open discovers new decks without leaving or reloading the app', async ({
  page, releases,
}) => {
  await page.clock.install();
  await page.goto(releases.url);
  await readyOffline(page);
  const cards = page.locator('#deck-grid .deck');
  await expect(cards).toHaveCount(decks.length - 3);
  await releases.publish();

  // Keep the same foreground window and connection throughout publication.
  expect(await page.evaluate(() => document.visibilityState)).toBe('visible');
  await page.clock.fastForward(60_000);
  await expect(page.locator('#update-notice[data-state="downloading"]')).toBeVisible();
  releases.finishDownload();
  await expect(cards).toHaveCount(decks.length);
  await expect(page.locator('#update-notice[data-state="updated"]')).toBeVisible();
});

updateTest('opening an installed copy checks for new decks at launch', async ({
  context, page, releases,
}) => {
  await page.goto(releases.url);
  await readyOffline(page);
  await expect(page.locator('#deck-grid .deck')).toHaveCount(decks.length - 3);
  await page.close();
  await releases.publish();

  const reopened = await context.newPage();
  expect((await reopened.goto(releases.url)).fromServiceWorker()).toBe(true);
  await expect(reopened.locator('#deck-grid .deck')).toHaveCount(decks.length - 3);
  await expect(reopened.locator('#update-notice[data-state="downloading"]')).toBeVisible();
  releases.finishDownload();
  await expect(reopened.locator('#deck-grid .deck')).toHaveCount(decks.length);
  await expect(reopened.locator('#update-notice[data-state="updated"]')).toBeVisible();
});

updateTest('restoring a window that missed its controller change catches up to the installed release', async ({
  page, context, releases,
}) => {
  await page.addInitScript(() => {
    navigator.serviceWorker.addEventListener('controllerchange', event => {
      if (window.suppressWorkerSwitch) {
        event.stopImmediatePropagation();
        window.missedWorkerSwitch = true;
      }
    });
  });
  await page.goto(releases.url);
  await readyOffline(page);
  await page.evaluate(() => { window.suppressWorkerSwitch = true; });
  await context.setOffline(true);
  await releases.publish();
  await context.setOffline(false);
  await expect(page.locator('#update-notice[data-state="downloading"]')).toBeVisible();
  releases.finishDownload();
  await expect.poll(() => page.evaluate(() => window.missedWorkerSwitch)).toBe(true);
  await expect(page.locator('#deck-grid .deck')).toHaveCount(decks.length - 3);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('#deck-grid .deck')).toHaveCount(decks.length);
  await expect(page.locator('#update-notice[data-state="updated"]')).toBeVisible();
});

updateTest('shows a real download in both windows and confirms the update after the round', async ({
  context, page, releases,
}) => {
  await page.goto(releases.url);
  await readyOffline(page);
  await expect(page.getByText('Ready for offline play')).toBeVisible();
  await expect(page.locator('#update-notice')).toBeHidden();

  const game = await context.newPage();
  await game.clock.install();
  await game.goto(releases.url);
  await game.getByRole('button', { name: 'Play this deck' }).click();
  await startRound(game, 30);
  const firstCard = await game.locator('#word').innerText();
  await context.setOffline(true);
  await releases.publish();
  await context.setOffline(false);
  for (const window of [page, game]) {
    await expect(window.locator('#update-notice[data-state="downloading"]')).toBeVisible();
  }

  releases.finishDownload();
  for (const window of [page, game]) {
    await expect(window.locator('#update-notice[data-state="ready"]')).toBeVisible();
    await expect(window.locator('meta[name="test-release"]')).toHaveCount(0);
  }
  await expect(game.locator('#word')).toHaveText(firstCard);
  await tiltCard(game, await context.newCDPSession(game), 'correct');
  await game.clock.fastForward(31_000);
  await expect(game.locator('#correct-count')).toHaveText('1');
  await expect(game.locator('#update-notice[data-state="ready"]')).toBeVisible();
  await game.getByRole('button', { name: 'Deck library' }).click();

  for (const window of [page, game]) {
    await expect(window.locator('meta[name="test-release"]')).toHaveCount(1);
    await expect(window.locator('#update-notice[data-state="updated"]')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Dismiss update notice' }).click();
  await expect(page.locator('#update-notice')).toBeHidden();
  await context.setOffline(true);
  const response = await page.reload();
  expect(response.fromServiceWorker()).toBe(true);
  await expect(page.locator('meta[name="test-release"]')).toHaveCount(1);
  await expect(page.getByText('Ready for offline play')).toBeVisible();
  await expect(page.locator('#update-notice')).toBeHidden();
});

updateTest('a rejected asset leaves the previous game usable offline and Retry installs the repaired release', async ({
  context, page, releases,
}) => {
  await page.goto(releases.url);
  await readyOffline(page);
  await context.setOffline(true);
  await releases.publish();
  // Return bytes that fail the real worker's integrity check.
  await writeFile(releases.servedAsset, 'Incomplete transfer');
  await context.setOffline(false);
  await expect(page.locator('#update-notice[data-state="downloading"]')).toBeVisible();
  releases.finishDownload();
  await expect(page.locator('#update-notice[data-state="failed"]')).toBeVisible();
  await expect(page.locator('meta[name="test-release"]')).toHaveCount(0);

  // Hold the repair so we can play the previous release offline during the retry.
  releases.holdDownload();
  await writeFile(releases.servedAsset, 'Second release');
  await page.getByRole('button', { name: 'Retry update' }).click();
  await expect(page.locator('#update-notice[data-state="downloading"]')).toBeVisible();

  const offline = await context.newPage();
  const cdp = await context.newCDPSession(offline);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  await offline.clock.install();
  const response = await offline.goto(releases.url);
  expect(response.fromServiceWorker()).toBe(true);
  expect(await offline.evaluate(() => navigator.onLine)).toBe(false);
  await expect(offline.locator('meta[name="test-release"]')).toHaveCount(0);
  await offline.getByRole('button', { name: 'Play this deck' }).click();
  await startRound(offline, 30);
  await tiltCard(offline, cdp, 'correct');
  await offline.clock.fastForward(31_000);
  await expect(offline.locator('#correct-count')).toHaveText('1');
  await offline.close();

  releases.finishDownload();
  await expect(page.locator('meta[name="test-release"]')).toHaveCount(1);
  await expect(page.locator('#update-notice[data-state="updated"]')).toBeVisible();
});

updateTest('reopening after the last window closes confirms the waiting release once', async ({
  context, page, releases,
}) => {
  await page.goto(releases.url);
  await readyOffline(page);
  await page.getByRole('button', { name: 'Play this deck' }).click();
  await context.setOffline(true);
  await releases.publish();
  const installingWorker = context.waitForEvent('serviceworker');
  await context.setOffline(false);
  await expect(page.locator('#update-notice[data-state="downloading"]')).toBeVisible();
  releases.finishDownload();
  await expect(page.locator('#update-notice[data-state="ready"]')).toBeVisible();
  const newWorker = await installingWorker;
  await page.close();
  await expect.poll(() => newWorker.evaluate(() => (
    !self.registration.waiting && self.registration.active?.state === 'activated'
  ))).toBe(true);

  // A new window has no sessionStorage from the app that closed.
  const reopened = await context.newPage();
  await context.setOffline(true);
  expect((await reopened.goto(releases.url)).fromServiceWorker()).toBe(true);
  await expect(reopened.locator('meta[name="test-release"]')).toHaveCount(1);
  await expect(reopened.locator('#update-notice[data-state="updated"]')).toBeVisible();
  await reopened.reload();
  await expect(reopened.getByText('Ready for offline play')).toBeVisible();
  await expect(reopened.locator('#update-notice')).toBeHidden();
});
