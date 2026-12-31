/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { bundleClientModule } from './client-module.mjs';

test('Ghostty Web terminal input in Chrome', async t => {
	const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
	t.after(() => browser.close());
	const page = await browser.newPage();
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	const imeModule = await bundleClientModule('vssh/terminal-ime-ghostty.ts');
	const layoutModule = await bundleClientModule('vssh/terminal-helpers.ts');
	await page.route('http://localhost/**', route => {
		const path = new URL(route.request().url()).pathname;
		if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="terminal"></div><input id="other">' });
		if (path === '/terminal-ime-ghostty.js') return route.fulfill({ contentType: 'application/javascript', body: imeModule });
		if (path === '/terminal-helpers.js') return route.fulfill({ contentType: 'application/javascript', body: layoutModule });
		if (path !== '/ghostty.js') return route.abort();
		return route.fulfill({ path: fileURLToPath(import.meta.resolve('ghostty-web')), contentType: 'application/javascript' });
	});
	await page.goto('http://localhost/');
	await page.evaluate(async () => {
		const { init, Terminal } = await import('/ghostty.js');
		const { createGhosttyImeAddon } = await import('/terminal-ime-ghostty.js');
		await init();
		const term = new Terminal({ cursorBlink: true, theme: { foreground: '#222222', background: '#ffffff' } });
		window.sent = [];
		term.onData(data => window.sent.push(data));
		// Ghostty listens for the wheel on the same element, so register first as terminal.ts does.
		const { createMouseReportingFilter, forwardWheelToProgram } = await import('/terminal-helpers.js');
		window.filter = createMouseReportingFilter();
		forwardWheelToProgram(document.getElementById('terminal'), term, window.filter.acceptsWheel, data => window.sent.push(data));
		term.open(document.getElementById('terminal'));
		term.loadAddon(createGhosttyImeAddon(() => window.sent.push('\n')));
		term.focus();
		window.term = term;
	});
	await page.waitForFunction(() => document.activeElement === window.term.textarea);
	const client = await page.context().newCDPSession(page);
	const compose = text => client.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
	const read = () => page.evaluate(() => window.sent.splice(0).join(''));

	await t.test('direct text, IME Process, ordinary keys and intentional repeats', async () => {
		await page.keyboard.insertText('한글');
		await page.evaluate(() => window.term.textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Process', keyCode: 229, bubbles: true })));
		await page.keyboard.insertText('가');
		await page.keyboard.type('aB 2!');
		for (const text of '지금처럼처럼') {
			await compose(text);
			await page.keyboard.insertText(text);
		}
		assert.equal(await read(), '한글가aB 2!지금처럼처럼');
	});

	await t.test('late native commit supersedes preview after capture', async () => {
		await page.evaluate(() => {
			const fire = (type, data) => window.term.textarea.dispatchEvent(new CompositionEvent(type, { bubbles: true, data }));
			fire('compositionstart', '');
			fire('compositionupdate', '하');
			window.dispatchEvent(new Event('blur'));
			window.dispatchEvent(new Event('focus'));
			fire('compositionend', '한');
			window.term.textarea.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: '한' }));
		});
		await page.keyboard.press('b');
		assert.equal(await read(), '한b');
	});

	await t.test('missing end recovers before the next keystroke', async () => {
		await page.evaluate(() => {
			const input = window.term.textarea;
			input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
			input.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: '글' }));
			window.dispatchEvent(new Event('blur'));
			window.dispatchEvent(new Event('focus'));
		});
		await page.keyboard.press('c');
		await page.evaluate(() => window.term.textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '글' })));
		assert.equal(await read(), '글c');
	});

	await t.test('direct commit on blur replaces the pending syllable without taking focus', async () => {
		await page.evaluate(() => {
			const input = window.term.textarea;
			input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
			input.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: '하' }));
			document.getElementById('other').focus();
			input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: '한' }));
		});
		assert.equal(await read(), '한');
		assert.equal(await page.evaluate(() => document.activeElement.id), 'other');
		await page.evaluate(() => window.term.textarea.focus());
	});

	await t.test('cancelled composition does not submit the preview', async () => {
		await compose('지');
		await compose('');
		await page.keyboard.press('d');
		assert.equal(await read(), 'd');
	});

	await t.test('transparent preview and Shift+Enter commit order', async () => {
		await compose('한');
		const transparent = await page.evaluate(() => {
			const canvas = window.term.element.lastElementChild;
			const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
			return !canvas.hidden && pixels[3] === 0 && pixels.some((value, index) => index % 4 === 3 && value > 0);
		});
		assert.ok(transparent);
		await page.keyboard.press('Shift+Enter');
		await page.waitForFunction(() => window.sent.includes('\n'));
		assert.equal(await read(), '한\n');
	});

	await t.test('Shift+Enter during composition waits for a late native commit and sends one newline', async () => {
		const key = (type, virtualKey) => client.send('Input.dispatchKeyEvent', {
			type, modifiers: 8, code: 'Enter', key: virtualKey === 229 ? 'Process' : 'Enter', windowsVirtualKeyCode: virtualKey
		});
		for (const late of [0, 30]) {
			for (const reposted of [false, true]) {
				await compose('한');
				await key('rawKeyDown', 229);
				await page.waitForTimeout(late);
				await page.keyboard.insertText('한');
				if (reposted) await key('rawKeyDown', 13);
				await key('keyUp', 13);
				await page.waitForTimeout(150);
				await compose('글');
				await page.keyboard.insertText('글');
				assert.equal(await read(), '한\n글', `late=${late} reposted=${reposted}`);
			}
		}
	});
	await t.test('the wheel is sent to a program that requests mouse reporting, and a drag still selects text', async () => {
		await page.evaluate(async () => {
			const { filter } = window;
			window.writeFiltered = data => new Promise(resolve => {
				const output = filter(data);
				if (output) window.term.write(output, resolve);
				else resolve();
			});
			await window.writeFiltered('\x1b[?1049h\x1b[2J\x1b[Hcopy me');
		});
		const box = await page.locator('#terminal canvas').first().boundingBox();
		const size = await page.evaluate(() => [window.term.cols, window.term.rows]);
		await page.mouse.move(box.x + box.width / size[0] * 4.5, box.y + box.height / size[1] * 2.5);
		const wheel = async delta => {
			await page.mouse.wheel(0, delta);
			await page.waitForTimeout(100);
			return read();
		};
		await read();
		const before = await wheel(-120);
		await page.evaluate(() => window.writeFiltered('\x1b[?1000h\x1b[?1002h\x1b[?1006h'));
		const during = [await wheel(-120), await wheel(120), await wheel(1)];
		await page.mouse.move(box.x + 1, box.y + 5);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width / 2, box.y + 5, { steps: 5 });
		await page.mouse.up();
		const selection = await page.evaluate(() => window.term.getSelection().trim());
		const dragInput = await read();
		await page.evaluate(() => window.writeFiltered('\x1b[?1000l\x1b[?1002l\x1b[?1006l'));
		const after = await wheel(-120);
		await page.evaluate(() => { window.term.clearSelection(); return window.writeFiltered('\x1b[?1049l'); });
		assert.match(before, /^(\x1b[[O]A)+$/);
		assert.deepEqual(during, ['\x1b[<64;5;3M', '\x1b[<65;5;3M', '']);
		assert.deepEqual([selection, dragInput], ['copy me', '']);
		assert.match(after, /^(\x1b[[O]A)+$/);
	});
	await page.evaluate(() => window.term.dispose());
	assert.deepEqual(errors, []);
});
