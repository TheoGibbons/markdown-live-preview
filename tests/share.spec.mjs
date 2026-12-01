import { test, expect } from '@playwright/test';
import { createShareUrl, readSharedText } from '../src/share.js';

test('compressed links preserve Unicode, empty documents and URL punctuation', async () => {
    for (const text of ['', '# Hello 🌍\n日本語 & + ? # / %', 'repeat\n'.repeat(10000)]) {
        const url = await createShareUrl(text);
        expect(url).toMatch(/^https:\/\/theogibbons.github.io\/markdown-live-preview\/\?share=v1\.[\w-]+$/);
        expect(await readSharedText(new URL(url).search)).toBe(text);
    }
    await expect(readSharedText('?share=v1.invalid')).rejects.toThrow();
    await expect(createShareUrl('a'.repeat(1024 * 1024 + 1))).rejects.toThrow(/too large/);
    const random = Array.from({ length: 20000 }, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join('');
    await expect(createShareUrl(random)).rejects.toThrow(/limit/);
});

test('shared text opens in preview mode and can be edited and shared again', async ({ page }) => {
    const text = '# Shared 🌍\n\nHello **reader**.';
    const url = await createShareUrl(text);
    await page.addInitScript(() => localStorage.setItem('com.markdownlivepreview_hidden_pane', 'preview'));
    await page.goto(`./${new URL(url).search}`);
    // The sample document renders before the shared text replaces it; a list match
    // retries through that, where a single-element match fails on the sample's two h1s.
    await expect(page.locator('#output h1')).toHaveText(['Shared 🌍']);
    await expect(page.locator('#edit')).toBeHidden();
    await expect(page.locator('#preview')).toBeVisible();
    await page.locator('#toggle-edit-pane').click();
    await expect(page.locator('#edit')).toBeVisible();
    await page.locator('#share-button').click();
    await expect(page.locator('#share-dialog')).toBeVisible();
    const generated = await page.locator('#share-link').inputValue();
    expect(await readSharedText(new URL(generated).search)).toBe(text);
});

test('invalid shared text leaves the editor usable', async ({ page }) => {
    const errors = [];
    page.on('dialog', async (dialog) => { errors.push(dialog.message()); await dialog.accept(); });
    await page.goto('./?share=v1.invalid');
    await expect(page.locator('.monaco-editor textarea')).toBeVisible();
    await expect.poll(() => errors.length).toBe(1);
    await expect(page.locator('#output h1').first()).toHaveText('Markdown syntax guide');
});

test('the share dialog shortens the link and shows it in a copyable input', async ({ page }) => {
    const requests = [];
    await page.route('https://short.sinkmailer.com/gen', async (route) => {
        requests.push(route.request());
        await route.fulfill({
            status: 200,
            headers: { 'access-control-allow-origin': '*' },
            contentType: 'application/json',
            body: JSON.stringify({ short_url: 'https://short.sinkmailer.com/AbC123xy', code: 'AbC123xy' })
        });
    });
    await page.goto('./');
    await expect(page.locator('.monaco-editor textarea')).toBeVisible();
    await page.locator('#share-button').click();
    await expect(page.locator('#share-dialog')).toBeVisible();
    await expect(page.locator('#share-short')).toBeHidden();
    const longUrl = await page.locator('#share-link').inputValue();

    await page.locator('#share-shorten').click();
    await expect(page.locator('#share-short-link')).toHaveValue('https://short.sinkmailer.com/AbC123xy');
    await expect(page.locator('#share-short-link')).toBeFocused();
    await expect(page.locator('#share-shorten')).toBeHidden();
    expect(requests).toHaveLength(1);
    expect(requests[0].method()).toBe('POST');
    expect(new URLSearchParams(requests[0].postData()).get('url')).toBe(longUrl);

    // Reopening for the same document reuses the short link instead of making another.
    await page.locator('#share-close').click();
    await page.locator('#share-button').click();
    await expect(page.locator('#share-short-link')).toHaveValue('https://short.sinkmailer.com/AbC123xy');
    expect(requests).toHaveLength(1);
});

test('shortener errors are shown and the link can be shortened again', async ({ page }) => {
    let calls = 0;
    await page.route('https://short.sinkmailer.com/gen', async (route) => {
        calls += 1;
        await route.fulfill(calls === 1 ? {
            status: 429,
            headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Retry-After', 'retry-after': '30' },
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Too many requests.' })
        } : {
            status: 200,
            headers: { 'access-control-allow-origin': '*' },
            contentType: 'application/json',
            body: JSON.stringify({ short_url: 'https://short.sinkmailer.com/Retry123' })
        });
    });
    await page.goto('./');
    await expect(page.locator('.monaco-editor textarea')).toBeVisible();
    await page.locator('#share-button').click();
    await page.locator('#share-shorten').click();
    await expect(page.locator('#share-short-status')).toContainText('Too many links shortened');
    await expect(page.locator('#share-short')).toBeHidden();
    await expect(page.locator('#share-shorten')).toBeEnabled();
    await page.locator('#share-shorten').click();
    await expect(page.locator('#share-short-link')).toHaveValue('https://short.sinkmailer.com/Retry123');
});
