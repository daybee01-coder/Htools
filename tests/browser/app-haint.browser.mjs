import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp } from '../helpers/app.mjs';

function controls(page) {
	const view = page.locator('#view-haint');
	const canvas = view.locator('canvas');
	return {
		canvas,
		action: name => view.locator(`[data-action="${name}"]`).click(),
		edit: name => view.locator(`[data-edit="${name}"]`).click(),
		tool: name => view.locator(`[data-tool="${name}"]`).click(),
		submit: () => page.click('.haint-dialog button[type=submit]'),
		pixel: (x, y) => canvas.evaluate((c, [x, y]) => Array.from(c.getContext('2d').getImageData(x, y, 1, 1).data), [x, y]),
		async drag(x, y, right, bottom) {
			const box = await canvas.boundingBox();
			await page.mouse.move(box.x + x, box.y + y);
			await page.mouse.down();
			await page.mouse.move(box.x + right, box.y + bottom, { steps: 4 });
			await page.mouse.up();
		}
	};
}

test('[H1-3] 새 그림에서 도형·모자이크·배경 제거를 적용하고 탭을 옮겨도 실행 취소와 저장이 된다', async t => {
	const { page, go } = await openApp(t);
	await go('haint');
	const { canvas, action, edit, tool, submit, pixel, drag } = controls(page);
	assert.ok(await page.locator('.statusbar [data-layout-toggle="sidebar"]').isDisabled());
	await action('new');
	await page.fill('.haint-dialog [name=w]', '200');
	await page.fill('.haint-dialog [name=h]', '120');
	await submit();
	assert.equal(await page.textContent('#haint-size'), '200 × 120 px');
	await tool('rectangle');
	await page.check('#haint-fill');
	await page.click('[data-color="#e74343"]');
	await drag(20, 20, 80, 80);
	assert.deepEqual(await pixel(40, 40), [231, 67, 67, 255]);
	await tool('select');
	await drag(74, 20, 86, 32);
	assert.equal(await page.textContent('#haint-region'), '선택 12 × 12');
	await action('mosaic');
	assert.deepEqual(await pixel(76, 24), [243, 161, 161, 255]);
	await tool('background');
	await canvas.click({ position: { x: 10, y: 10 } });
	assert.equal((await pixel(10, 10))[3], 0);
	await go('vsmm');
	await go('haint');
	await edit('undo');
	assert.deepEqual(await pixel(10, 10), [255, 255, 255, 255]);
	await action('resize');
	await page.fill('.haint-dialog [name=w]', '300');
	assert.equal(await page.inputValue('.haint-dialog [name=h]'), '180');
	await submit();
	await tool('text');
	await canvas.click({ position: { x: 120, y: 20 } });
	await page.fill('.haint-dialog textarea', '한글\nHaint');
	await submit();
	assert.ok(await canvas.evaluate(c => c.getContext('2d').getImageData(125, 20, 160, 110).data.some(v => v < 200)));
	await page.selectOption('#haint-format', 'image/webp');
	const [download] = await Promise.all([page.waitForEvent('download'), action('save')]);
	assert.equal(download.suggestedFilename(), 'Haint.webp');
	await page.setInputFiles('#haint-file', await download.path());
	await page.waitForFunction(() => document.querySelector('#haint-name').textContent !== '제목 없음');
	assert.equal(await page.textContent('#haint-size'), '300 × 180 px');
});

test('[H1-3] 파일 열기·자르기·확대·화질 개선과 실제 워커 변환을 지원한다', async t => {
	const { page } = await openApp(t, { tab: 'haint' });
	const { canvas, action, edit, tool, pixel, drag } = controls(page);
	const image = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#555"/></svg>';
	await page.setInputFiles('#haint-file', { name: '샘플.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(image) });
	await page.waitForFunction(() => document.querySelector('#haint-name').textContent === '샘플');
	await edit('enhance');
	assert.ok((await pixel(10, 10))[0] < 85);
	await action('in');
	assert.equal((await canvas.boundingBox()).width, 150);
	await tool('select');
	await drag(10, 10, 60, 60);
	await edit('crop');
	assert.equal(await page.textContent('#haint-size'), '40 × 40 px');
	await page.setInputFiles('#haint-file', { name: 'sample.ppm', mimeType: 'image/x-portable-pixmap', buffer: Buffer.from('P3\n1 1\n255\n16 80 240\n') });
	await page.waitForFunction(() => document.querySelector('#haint-name').textContent === 'sample');
	assert.deepEqual(await pixel(0, 0), [16, 80, 240, 255]);
});

test('[H1-3] 모바일 하단 탭에서 캔버스를 터치하고 선택 도구와 화면 맞춤을 사용한다', async t => {
	const { page } = await openApp(t, { context: { viewport: { width: 390, height: 780 }, hasTouch: true } });
	await page.tap('.mobile-bottom-nav [data-tab="haint"]');
	const { canvas, pixel, action, tool } = controls(page);
	assert.equal(await page.textContent('#mobile-title'), 'Haint');
	assert.equal(await page.locator('#btn-drawer-toggle').isVisible(), false);
	await action('new');
	await page.fill('.haint-dialog [name=w]', '200');
	await page.fill('.haint-dialog [name=h]', '200');
	await page.check('.haint-dialog [name=option]');
	await page.tap('.haint-dialog button[type=submit]');
	assert.equal((await pixel(100, 100))[3], 0);
	await canvas.tap({ position: { x: 100, y: 100 } });
	assert.equal((await pixel(100, 100))[3], 255);
	await tool('select');
	await page.tap('[data-edit="selectAll"]');
	assert.equal(await page.textContent('#haint-region'), '선택 200 × 200');
	await action('in');
	await action('fit');
	assert.equal((await canvas.boundingBox()).width, 200);
	assert.ok(await page.locator('#view-haint .haint-bar').evaluateAll(bars => bars.every(bar => bar.scrollWidth <= bar.clientWidth)));
});
