import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { writeCsv } from '../../shared/language-evidence.js';
import type { ReferenceLanguage } from '../../shared/schemas/atlas-comparison.js';

/** Synthetic spellings keyed to the licensed WOLD pilot. Empty transcriptions force grapheme review. */
function reviewRows(english: ReferenceLanguage): { id: string; form: string; meaning: string; transcription: string }[] {
  // Three words support e → a. In eye the first e drops, while either e in tree can drop.
  const spellings = { water: 'watar', fire: 'fira', tongue: 'tongua', eye: 'ya', tree: 'tra' };
  return Object.entries(spellings).map(([word, form]) => {
    const entry = english.entries.find(e => e.form === word);
    if (!entry?.meaning) throw new Error('Missing English reference word ' + word);
    return { id: 'review-' + word, form, meaning: entry.meaning, transcription: '' };
  });
}

export async function verifyRuleReview(page: Page, reportRegion: Locator, english: ReferenceLanguage,
  output: string, audit: (name: string) => Promise<void>, screenshots: string[], checks: string[]) {
  // The original report format already contains both token streams. Exercise a saved
  // comparison with deliberate exceptions, including two positions in the same word.
  const compare = async (records: ReturnType<typeof reviewRows>, version: number) => {
    const csv = writeCsv(records, ['id', 'form', 'meaning', 'transcription']);
    await page.getByRole('button', { name: 'Add evidence', exact: true }).click();
    await page.getByLabel('Evidence content').fill(csv);
    await page.getByLabel('Creator or source contributors').fill('WOLD English contributors · modified test records');
    await page.getByLabel('License or usage rights').fill('CC-BY-4.0');
    await page.getByLabel('Source URL').fill(english.sourceUrl);
    await page.getByRole('button', { name: 'Review upload', exact: true }).click();
    await page.getByRole('button', { name: 'Upload this version' }).click();
    await expect(page.getByLabel('Evidence version', { exact: true })).toContainText('Version ' + version);
    await page.getByRole('button', { name: 'Run comparison', exact: true }).click();
    await expect(reportRegion.getByRole('heading', { name: 'English', exact: true })).toBeVisible({ timeout: 30000 });
  };
  await compare(reviewRows(english), 3);
  const link = reportRegion.getByRole('link', { name: 'Export report' });
  const url = await link.getAttribute('href');
  assert(url);
  const original = await page.request.get(new URL(url, page.url()).href);
  assert.equal(original.status(), 200);
  const saved = await original.body();
  await page.reload();
  await expect(link).toHaveAttribute('href', url, { timeout: 30000 });
  await reportRegion.getByText('Correspondences & counterexamples', { exact: false }).click();
  const review = reportRegion.locator('.correspondence-inspector');
  await expect(review.getByRole('heading', { name: 'e → a' })).toBeVisible();
  await expect(review).toContainText('3 cited concepts');
  const filter = (name: string) => review.getByRole('button', { name, exact: true });
  const examples = review.locator('.position-example');
  await expect(examples).toHaveCount(5);
  await expect(review.getByRole('status')).toHaveText('Showing 1–5 of 7 positions');
  await filter('Next').click();
  await expect(examples).toHaveCount(2);
  await filter('Cited 3').click();
  await expect(examples).toHaveCount(3);
  await expect(review).toContainText('watar');
  await expect(review).toContainText('fira');
  await expect(review).toContainText('tongua');
  await filter('Contradicts 1').click();
  await expect(examples).toHaveCount(1);
  await expect(examples).toContainText('Position 1 · e → deletion');
  await examples.getByText('Record IDs').click();
  await expect(examples.getByText('review-eye', { exact: true })).toBeVisible();
  await expect(examples.getByText('English-4-21-1', { exact: true })).toBeVisible();
  await filter('Agrees 1').click();
  await expect(examples).toContainText('Position 3 · e → a');
  await filter('Ambiguous 2').click();
  await expect(examples).toHaveCount(2);
  await expect(examples.first()).toContainText('Position 3 · e → a or deletion');
  await expect(examples.last()).toContainText('Position 4 · e → a or deletion');
  await filter('All 7').click();
  await examples.first().getByText('Record IDs').click();
  await audit('correspondences');
  await review.screenshot({ path: path.join(output, 'atlas-correspondences.png') });
  screenshots.push('atlas-correspondences.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(examples.first().getByText('review-eye', { exact: true })).toBeVisible();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert(await review.evaluate(element => element.scrollWidth <= element.clientWidth));
  await audit('mobile-correspondences');
  await review.screenshot({ path: path.join(output, 'atlas-mobile-correspondences.png') });
  screenshots.push('atlas-mobile-correspondences.png');
  await filter('Ambiguous 2').click();
  await expect(examples).toHaveCount(2);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const restoredDownload = page.waitForEvent('download');
  await link.click();
  assert.deepEqual(await readFile(await (await restoredDownload).path()), saved);
  checks.push('A reopened comparison shows support, exceptions, ambiguity and provenance on desktop and mobile with unchanged export bytes');
  // Three included words have n, with a deliberately conflicting output in "sun".
  // "eye" has spelling only and must stay out of the phonetic comparison.
  await compare(english.entries.map(entry => ({
    id: 'segment-' + entry.id, meaning: entry.meaning!, form: entry.form,
    transcription: entry.form === 'eye' ? '' : entry.form === 'sun' ? 's ʌ m' : entry.transcription ?? '',
  })), 4);
  await reportRegion.getByText('Correspondences & counterexamples', { exact: false }).click();
  const picker = review.getByRole('combobox', { name: 'Inspect phonetic segments' });
  await expect(picker).toBeVisible();
  await review.getByText('Missing paired transcription', { exact: false }).click();
  await expect(review.locator('.position-missing')).toContainText('segment-English-4-21-1');
  await picker.selectOption({ label: 'n → m or n' });
  await expect(review.getByRole('heading', { name: 'n → m or n' })).toBeVisible();
  await expect(examples).toHaveCount(3);
  await expect(review).toContainText('s ʌ m');
  await expect(review).toContainText('Position 3 · n → m');
  await picker.selectOption({ label: 'ʌ → ʌ' });
  await expect(review.getByRole('heading', { name: 'ʌ → ʌ' })).toBeVisible();
  await expect(examples).toHaveCount(3);
  await expect(review).toContainText('t ʌ ŋ');
  await expect(review).toContainText('tongue');
  await audit('phonetic-correspondences');
  checks.push('Segment review keeps missing transcriptions separate and distinguishes conflicting outputs from a supported rule');
}
