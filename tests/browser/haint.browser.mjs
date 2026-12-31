import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { bundleClientModule } from './client-module.mjs';

let browser, bundle;
before(async () => {
	bundle = await bundleClientModule('../../tests/browser/haint.entry.ts');
	browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
});
after(() => browser?.close());

async function openEditor(t) {
	const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
	t.after(() => page.close());
	await page.route('https://haint.test/**', route => {
		const path = new URL(route.request().url()).pathname;
		if (path === '/vendor/haint/convert.js' || path === '/vendor/haint/magick.wasm') {
			return route.fulfill({ path: 'dist/public' + path });
		}
		if (route.request().url().endsWith('/editor.js')) return route.fulfill({ contentType: 'text/javascript', body: bundle });
		return route.fulfill({ contentType: 'text/html', body: '<canvas width="120" height="80"></canvas>' });
	});
	await page.goto('https://haint.test/');
	await page.evaluate(async () => {
		window.haint = await import('/editor.js');
		window.canvas = document.querySelector('canvas');
		window.editor = haint.createEditor(canvas);
		window.pixel = (x, y) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data];
		window.drag = (tool, x, y, endX, endY) => {
			editor.begin(tool, { x, y }, { width: 4, color: '#e02040', fill: true });
			editor.move({ x: x + 1, y: y + 1 });
			editor.finish({ x: endX, y: endY });
		};
	});
	return page;
}

test('[H1-2] 그리기·지우기·도형·글자 편집과 취소를 캔버스 픽셀에 반영한다', async t => {
	const page = await openEditor(t);
	const result = await page.evaluate(() => {
		editor.blank(120, 80, false);
		const blank = pixel(25, 25);
		drag('brush', 10, 25, 50, 25);
		const brush = pixel(25, 25);
		drag('eraser', 25, 10, 25, 50);
		const erased = pixel(25, 25);
		editor.undo();
		const restored = pixel(25, 25);
		editor.redo();
		const redone = pixel(25, 25);
		drag('ellipse', 20, 20, 40, 40);
		const ellipse = pixel(30, 30);
		editor.begin('rectangle', { x: 0, y: 0 }, { color: 'blue', fill: true, width: 1 });
		editor.move({ x: 100, y: 70 });
		editor.cancel();
		const cancelled = pixel(30, 30);
		editor.text({ x: 50, y: 35 }, 'Hello', 'black', 20);
		const ink = canvas.getContext('2d').getImageData(50, 35, 65, 40).data.some(v => v < 100);
		return { blank, brush, erased, restored, redone, ellipse, cancelled, ink };
	});
	const red = [224, 32, 64, 255], clear = [0, 0, 0, 0];
	assert.deepEqual(result, { blank: [255, 255, 255, 255], brush: red, erased: clear, restored: red, redone: clear, ellipse: red, cancelled: red, ink: true });
});

test('[H1-2] 브라우저가 처리하지 못하는 PPM과 TIFF 파일을 별도 워커에서 연다', async t => {
	const page = await openEditor(t);
	const result = await page.evaluate(async () => {
		const tiff = new Uint8Array(112);
		const view = new DataView(tiff.buffer);
		tiff.set([73, 73, 42, 0, 8, 0, 0, 0, 8, 0]);
		// 2 × 1, uncompressed, 8-bit grayscale.
		const entries = [[256, 2], [257, 1], [258, 8], [259, 1], [262, 1], [273, 110], [278, 1], [279, 2]];
		entries.forEach(([tag, value], i) => {
			const offset = 10 + 12 * i;
			view.setUint16(offset, tag, true);
			view.setUint16(offset + 2, 3, true);
			view.setUint32(offset + 4, 1, true);
			view.setUint16(offset + 8, value, true);
		});
		tiff.set([0, 255], 110);
		const results = [];
		for (const file of [new File(['P3\n2 1\n255\n0 0 0 255 255 255\n'], 'test.ppm'), new File([tiff], 'test.tif')]) {
			editor.open(await haint.decode(file));
			results.push([canvas.width, canvas.height, pixel(0, 0)[0], pixel(1, 0)[0]]);
		}
		return results;
	});
	assert.deepEqual(result, [[2, 1, 0, 255], [2, 1, 0, 255]]);
});

test('[H1-2] 선택 영역만 모자이크·복사·잘라내고 붙여넣기와 자르기 후 크기를 복원한다', async t => {
	const page = await openEditor(t);
	const result = await page.evaluate(async () => {
		editor.blank(120, 80, false);
		drag('rectangle', 0, 0, 20, 20);
		drag('select', 30, 20, 10, 0);
		editor.mosaic(20);
		const mixed = pixel(12, 8);
		const outside = pixel(7, 8);
		await haint.copyImage(editor.copy());
		editor.clear();
		const cleared = pixel(12, 8);
		drag('select', 110, 70, 120, 80);
		editor.paste(await haint.readImage());
		const pasted = pixel(125, 85);
		editor.crop();
		const size = [canvas.width, canvas.height];
		editor.resize(10, 10);
		editor.undo();
		const restored = [canvas.width, canvas.height];
		editor.undo();
		const enlarged = [canvas.width, canvas.height];
		return { mixed, outside, cleared, pasted, size, restored, enlarged };
	});
	const mixed = [240, 144, 160, 255];
	assert.deepEqual(result, { mixed, outside: [224, 32, 64, 255], cleared: [0, 0, 0, 0], pasted: mixed, size: [20, 20], restored: [20, 20], enlarged: [130, 90] });
});

test('[H1-2] 지원하는 저장 형식을 다시 열고 잘못된 파일을 거부한다', async t => {
	const page = await openEditor(t);
	const saved = await page.evaluate(async () => {
		editor.blank(32, 32, true);
		drag('rectangle', 0, 0, 16, 16);
		const results = [];
		for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
			const blob = await haint.encode(canvas, type);
			editor.open(await haint.decode(blob), 'sample');
			results.push([blob.type, canvas.width, pixel(28, 28)[3]]);
			editor.undo();
		}
		return results;
	});
	assert.deepEqual(saved, [['image/png', 32, 0], ['image/jpeg', 32, 255], ['image/webp', 32, 0]]);
	await assert.rejects(page.evaluate(() => haint.decode(new Blob(['broken']))), /이미지/);
});

test('[H1-2] 확대된 화면의 드래그와 단축키를 원본 좌표로 처리하고 다른 화면의 키는 가로채지 않는다', async t => {
	const page = await openEditor(t);
	await page.evaluate(() => {
		canvas.tabIndex = 0;
		canvas.style.width = '240px';
		window.active = true;
		window.tool = 'rectangle';
		window.errors = [];
		window.controller = haint.wireEditorEvents(canvas, {
			active: () => window.active,
			tool: () => window.tool,
			stroke: () => ({ width: 1, color: '#ff0000', fill: true }),
			tolerance: () => 0,
			insertText() {},
			refresh() {},
			error: message => errors.push(message)
		});
		window.editor = controller.editor;
	});
	const { x, y } = await page.locator('canvas').boundingBox();
	async function drag(from, to) {
		await page.mouse.move(x + from, y + from);
		await page.mouse.down();
		await page.mouse.move(x + to, y + to, { steps: 4 });
		await page.mouse.up();
	}
	await drag(20, 60);
	assert.deepEqual(await page.evaluate(() => pixel(15, 15)), [255, 0, 0, 255]);
	await page.evaluate(() => { window.tool = 'select'; });
	await drag(60, 20);
	assert.deepEqual(await page.evaluate(() => editor.selection), { x: 10, y: 10, width: 20, height: 20 });
	await page.keyboard.press('Control+x');
	await page.waitForFunction(() => !controller.busy);
	assert.equal(await page.evaluate(() => pixel(15, 15)[3]), 0);
	await page.keyboard.press('Control+v');
	await page.waitForFunction(() => editor.selection?.x === 0);
	assert.deepEqual(await page.evaluate(() => pixel(5, 5)), [255, 0, 0, 255]);
	await page.evaluate(() => { window.active = false; });
	await page.keyboard.press('Control+z');
	assert.equal(await page.evaluate(() => pixel(5, 5)[3]), 255);
	await page.evaluate(() => { window.active = true; });
	await page.keyboard.press('Control+z');
	assert.equal(await page.evaluate(() => pixel(5, 5)[3]), 0);
	assert.deepEqual(await page.evaluate(() => errors), []);
});

test('[H1-2] 클립보드 쓰기가 거부되면 잘라낼 픽셀과 선택 영역이 남는다', async t => {
	const page = await openEditor(t);
	const result = await page.evaluate(async () => {
		const errors = [];
		const controller = haint.wireEditorEvents(canvas, {
			active: () => true, refresh() {}, error: message => errors.push(message)
		});
		controller.editor.blank(4, 3, false);
		controller.editor.selectAll();
		Object.defineProperty(navigator.clipboard, 'write', { value: async () => { throw new Error('denied'); } });
		await controller.run('cut');
		return { errors, selection: controller.editor.selection, color: pixel(1, 1) };
	});
	assert.match(result.errors[0], /클립보드 권한/);
	assert.deepEqual(result.selection, { x: 0, y: 0, width: 4, height: 3 });
	assert.deepEqual(result.color, [255, 255, 255, 255]);
});

test('[H1-2] 내려받는 파일은 원본 이름과 선택한 형식의 확장자를 쓴다', async t => {
	const page = await openEditor(t);
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.evaluate(async () => {
			editor.blank(4, 3, false);
			await haint.download(canvas, '샘플', 'image/jpeg');
		})
	]);
	assert.equal(download.suggestedFilename(), '샘플.jpg');
	assert.equal(await download.failure(), null);
});
