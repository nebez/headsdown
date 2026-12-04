import { expect, test } from '@playwright/test';

test('taps, dialog autofocus and duration selection leave controls without focus outlines', async ({
  page,
}) => {
  await page.goto('./');
  await page.keyboard.press('Tab');
  await expect(page.locator('a:focus')).toHaveCSS('outline-style', 'none');
  await page.getByRole('button', { name: 'Play this deck' }).tap();
  await expect(page.getByRole('dialog').locator(':focus')).toHaveCSS('outline-style', 'none');
  const duration = page.getByRole('radio', { name: '30 sec' });
  await duration.focus();
  await expect(duration).toHaveCSS('outline-style', 'none');
  await expect(page.locator('.segments input:focus + span')).toHaveCSS('outline-style', 'none');
  await page.keyboard.press('Space');
  await expect(duration).toBeChecked();
});

test('Start plays an audible cue during the tap, before the round begins', async ({ page }) => {
  await page.addInitScript(() => {
    window.startCue = { peak: 0, playedDuringGesture: false };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (destination, ...args) {
      const result = connect.call(this, destination, ...args);
      if (destination === this.context.destination) {
        window.startCue.playedDuringGesture ||= navigator.userActivation.isActive;
        const analyser = this.context.createAnalyser();
        connect.call(this, analyser);
        const samples = new Float32Array(analyser.fftSize);
        const read = setInterval(() => {
          analyser.getFloatTimeDomainData(samples);
          for (const sample of samples)
            window.startCue.peak = Math.max(window.startCue.peak, Math.abs(sample));
        }, 10);
        setTimeout(() => {
          clearInterval(read);
          analyser.disconnect();
        }, 500);
      }
      return result;
    };
  });
  await page.goto('./');
  await page.getByRole('button', { name: 'Play this deck' }).tap();
  await page.getByRole('button', { name: 'Start round' }).tap();
  await expect(page.getByRole('heading', { name: 'Turn your phone' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.startCue.peak)).toBeGreaterThan(0.005);
  expect(await page.evaluate(() => window.startCue.playedDuringGesture)).toBe(true);
  await page.getByRole('button', { name: 'End round' }).tap();
  await expect(page.getByRole('heading', { name: 'Deck library' })).toBeVisible();
});
