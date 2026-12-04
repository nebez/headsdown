import { expect, test } from '@playwright/test';

// Sample rendered frames so removing the dialog before its exit can paint is detectable.
async function framesDuringClick(button) {
  return button.evaluate(async (element) => {
    const dialog = document.querySelector('#sheet');
    const content = dialog.querySelector('.sheet-inner');
    const frames = [];
    function sample() {
      if (!content.getClientRects().length) return;
      const backdrop = getComputedStyle(dialog, '::backdrop');
      frames.push({
        top: content.getBoundingClientRect().top,
        backdrop: backdrop.opacity + ' ' + backdrop.backgroundColor,
      });
    }
    sample();
    element.click();
    do {
      await new Promise(requestAnimationFrame);
      sample();
    } while (dialog.getAnimations({ subtree: true }).some((animation) =>
      animation.pending || animation.playState === 'running'));
    return frames;
  });
}

test('the help sheet and backdrop animate into view and back out', async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => document.fonts.ready);
  const help = page.getByRole('button', { name: 'How to play' });
  const dialog = page.getByRole('dialog', { name: 'How to play' });

  const entering = await framesDuringClick(help);
  await expect(dialog).toBeVisible();
  expect(entering[0].top - entering.at(-1).top).toBeGreaterThan(1);
  expect(new Set(entering.map(frame => frame.backdrop)).size).toBeGreaterThan(1);

  const leaving = await framesDuringClick(dialog.getByRole('button', { name: 'Got it' }));
  await expect(dialog).toBeHidden();
  expect(leaving.at(-1).top - leaving[0].top).toBeGreaterThan(1);
  expect(new Set(leaving.map(frame => frame.backdrop)).size).toBeGreaterThan(1);

  await help.tap();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await help.tap();
  await expect(dialog).toBeVisible();
  await page.touchscreen.tap(2, 2);
  await expect(dialog).toBeHidden();
});

test('reduced motion opens and dismisses help without moving the sheet', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  await page.evaluate(() => document.fonts.ready);
  const dialog = page.getByRole('dialog', { name: 'How to play' });
  const entering = await framesDuringClick(page.getByRole('button', { name: 'How to play' }));
  await expect(dialog).toBeVisible();
  const leaving = await framesDuringClick(dialog.getByRole('button', { name: 'Close' }));
  await expect(dialog).toBeHidden();
  for (const frames of [entering, leaving]) {
    expect(new Set(frames.map(frame => frame.top)).size).toBe(1);
  }
});
