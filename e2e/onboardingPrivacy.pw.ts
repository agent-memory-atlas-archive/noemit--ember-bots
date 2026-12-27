import { expect, test } from '@playwright/test';

for (const theme of ['stone', 'graphite']) {
  test(theme + ' privacy finale is readable, linked and cannot bypass model setup', async ({ page }, testInfo) => {
    await page.addInitScript((theme) => localStorage.setItem('ember-pi-read-state', JSON.stringify({ theme })), theme);
    await page.goto('/?fixture=onboarding&noDock');
    const wizard = page.getByTestId('onboarding');
    const next = wizard.getByTestId('onboarding-next');
    await next.click();
    await wizard.getByRole('radio', { name: /Work directly on this computer/ }).check();
    await next.click();
    const privacy = wizard.getByRole('button', { name: /Yours to use/ });
    await expect(privacy).toBeDisabled();
    await wizard.getByTestId('onboarding-discovered-providers').getByRole('button', { name: /^Test / }).first().click();
    await expect(next).toBeEnabled();
    await next.click();
    await wizard.getByLabel('Default model for').click();
    const picker = page.getByRole('dialog', { name: 'Choose a model' });
    await expect.poll(() => picker.locator('[data-model-key]').count()).toBeGreaterThan(0);
    await picker.locator('[data-model-key]').first().click();
    await picker.getByRole('button', { name: 'Use as default', exact: true }).click();
    await expect(privacy).toBeDisabled();
    await wizard.getByRole('button', { name: /Pick a workspace/ }).click();
    await wizard.getByRole('button', { name: 'Use workspace' }).click();
    await expect(wizard.getByRole('heading', { name: 'Free, open source, and private.' })).toBeVisible();
    await expect(wizard).toContainText('Your chosen AI provider receives');
    await expect(wizard).toContainText(/only checks GitHub.*when you ask or turn on automatic checks/);
    await expect(wizard).toContainText(/local records.*sent to us/s);
    await expect(wizard.getByRole('button', { name: 'Back', exact: true })).toBeInViewport();
    await page.evaluate(() => {
      const opened: string[] = [];
      Object.assign(window, { privacyOpened: opened });
      window.ember.openExternal = async url => { opened.push(url); };
    });
    await wizard.getByRole('link', { name: 'Em', exact: true }).click();
    await wizard.getByRole('link', { name: 'mail@emtbh.com', exact: true }).click();
    expect(await page.evaluate(() => (window as unknown as { privacyOpened: string[] }).privacyOpened))
      .toEqual(['https://x.com/em_tbh', 'mailto:mail@emtbh.com']);
    await expect(wizard.getByRole('button', { name: 'Finish', exact: true })).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath(theme + '-final.png'), fullPage: true });
    await wizard.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(wizard.getByRole('heading', { name: 'Where does your work live?' })).toBeVisible();
  });
}
