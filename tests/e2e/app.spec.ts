import { expect, test } from '@playwright/test';

test.describe('FLOP Flight Recorder E2E', () => {
  test('renders all 7 synthetic views, verifies offline replay with network disabled, and confirms zero overflow/errors', async ({
    page,
    context,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const externalRequests: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.push(url);
      }
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'FLOP Flight Recorder' })).toBeVisible();
    await expect(page.locator('#demo-scenario-settled_normal')).toBeVisible();
    await expect(page.locator('#demo-scenario-failed_open_fee_charged')).toBeVisible();
    await expect(page.locator('#demo-scenario-stranded_expired_open')).toBeVisible();

    if (testInfo.project.name === 'desktop-chrome') {
      await page.screenshot({ path: 'docs/screenshots/desktop-home.png', fullPage: true });
    }

    // 1. Unresolved / stranded expired Open channel
    await page.locator('#demo-scenario-stranded_expired_open').click();
    await expect(page.locator('#synthetic-demo-banner')).toBeVisible();
    await expect(page.locator('#primary-conclusion-callout')).toContainText('DIAG-STRAND-001');
    await expect(page.getByText('OPEN_EXPIRED_STALE')).toBeVisible();
    await expect(page.getByText('REPORTED_LOCAL_UNVERIFIED')).toBeVisible();
    await expect(page.getByText('DIAG-STRAND-001', { exact: true })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflow).toBe(false);

    if (testInfo.project.name === 'desktop-chrome') {
      await page.screenshot({ path: 'docs/screenshots/desktop-unresolved.png', fullPage: true });

      // Export evidence bundle, clear state, disable network, reimport & verify identical conclusion!
      const downloadPromise = page.waitForEvent('download');
      await page.locator('#btn-export-bundle').click();
      const download = await downloadPromise;
      const bundlePath = await download.path();
      expect(bundlePath).toBeTruthy();

      await page.locator('#btn-clear-investigation').click();
      await expect(page.locator('#demo-scenario-settled_normal')).toBeVisible();

      await context.setOffline(true);
      await page.locator('#file-import-bundle').setInputFiles(bundlePath!);
      await expect(page.locator('#replay-integrity-banner')).toContainText('SHA-256 INTEGRITY VERIFIED');
      await expect(page.getByText('DIAG-STRAND-001', { exact: true })).toBeVisible();
      await expect(page.getByText('OPEN_EXPIRED_STALE')).toBeVisible();
      await context.setOffline(false);
    } else {
      await page.screenshot({ path: 'docs/screenshots/mobile-investigation.png', fullPage: true });
    }

    // 2. Settled spot channel + Financial reconciliation panel screenshot
    await page.locator('#btn-clear-investigation').click();
    await page.locator('#demo-scenario-settled_normal').click();
    await expect(page.getByText('VERIFIED_EXACT')).toBeVisible();
    await expect(page.getByText('COMPLETED_VERIFIED_ON_CHAIN')).toBeVisible();
    await expect(page.getByText('ISSUED_ON_CHAIN_TARIFF_CAPPED')).toBeVisible();

    if (testInfo.project.name === 'desktop-chrome') {
      await page.screenshot({ path: 'docs/screenshots/desktop-settled.png', fullPage: true });
      await page.locator('#financial-panel').screenshot({
        path: 'docs/screenshots/desktop-financial.png',
      });
    }

    // 3. Report modal preview (masked address check + screenshot)
    await page.locator('#btn-open-report').click();
    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('5Synth…001A');
    await expect(modal).not.toContainText('5SynthAgentDemoAddress0000000000000000000000001A');
    if (testInfo.project.name === 'desktop-chrome') {
      await page.screenshot({ path: 'docs/screenshots/desktop-report-preview.png' });
    }
    await modal.getByRole('button', { name: 'Close modal' }).click();

    // 4. Failed opening scenario screenshot
    await page.locator('#btn-clear-investigation').click();
    await page.locator('#demo-scenario-failed_open_fee_charged').click();
    await expect(page.getByText('OPEN_FAILED')).toBeVisible();
    await expect(page.getByText('DIAG-OFFER-001', { exact: true })).toBeVisible();
    await expect(page.getByText('DIAG-OPEN-001', { exact: true })).toBeVisible();
    if (testInfo.project.name === 'desktop-chrome') {
      await page.screenshot({ path: 'docs/screenshots/desktop-failed-open.png', fullPage: true });
    }

    expect(externalRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
