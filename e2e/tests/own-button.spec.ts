import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const panel = '.cc-panel';
const ask = '#ask-ai';

async function expectAccessible(page: Page) {
  await page.evaluate(() =>
    Promise.all((document.querySelector('.chatcops-root')?.shadowRoot?.getAnimations() ?? []).map((animation) => animation.finished.catch(() => undefined)))
  );
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' > ')).join(', ')}`)).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/own-button.html');
});

test('draws nothing until the page asks for the chat', async ({ page }) => {
  // Longer than the welcome bubble's delay, which is 0.
  await page.waitForTimeout(300);
  await expect(page.locator('.chatcops-root')).toHaveCount(0);
  await expectAccessible(page);

  await page.locator(ask).click();
  await expect(page.locator(panel)).toHaveClass(/cc-visible/);
  await expect(page.locator('.cc-fab')).toHaveCount(0);
  await expect(page.locator('.cc-bubble')).toHaveCount(0);
  await expectAccessible(page);

  // In the corner, without the space the launcher would take.
  const box = await page.locator(panel).boundingBox();
  const view = page.viewportSize();
  expect(box && view && [Math.round(view.width - box.x - box.width), Math.round(view.height - box.y - box.height)]).toEqual([20, 20]);
});

test('works with the keyboard, and gives the focus back to the button', async ({ page }) => {
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator(ask)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.cc-input')).toBeFocused();

  await page.keyboard.type('Hi there');
  await page.keyboard.press('Enter');
  await expect(page.locator('.cc-message-assistant').last()).toContainText('Hello from the test server.');

  await page.keyboard.press('Escape');
  await expect(page.locator(panel)).not.toHaveClass(/cc-visible/);
  await expect(page.locator(ask)).toBeFocused();

  // The closed chat isn't in the way of the page's own links.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Blog' })).toBeFocused();

  // The second time it's there at once, with the conversation.
  await page.locator(ask).click();
  await expect(page.locator('.cc-message-assistant').last()).toContainText('Hello from the test server.');
  await page.locator('.cc-header-close').click();
  await expect(page.locator(ask)).toBeFocused();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('fills the screen, and its close button goes back to the page', async ({ page }) => {
    await page.locator(ask).tap();
    await expect(page.locator(panel)).toHaveClass(/cc-visible/);
    await expect.poll(async () => {
      const box = await page.locator(panel).boundingBox();
      return box && [box.x, box.y, box.width, box.height].map(Math.round);
    }).toEqual([0, 0, 390, 844]);
    await expectAccessible(page);

    await page.locator('.cc-header-close').tap();
    await expect(page.locator(panel)).not.toHaveClass(/cc-visible/);
    await expect(page.locator(ask)).toBeFocused();
  });
});
