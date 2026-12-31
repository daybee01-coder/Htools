import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp, until } from '../helpers/app.mjs';

async function openConverter(t) {
	const app = await openApp(t);
	const { page } = app;
	await page.click('#vsmm-open-converter');
	const output = page.locator('#conv-output');
	return Object.assign(app, { output, waitOutput: async pattern => { await until(async () => pattern.test(await output.inputValue())).catch(() => {}); assert.match(await output.inputValue(), pattern); } });
}

test('[N7-2] 형식을 고르면 고를 수 있는 결과와 변환 결과가 바뀐다', async t => {
	const { page, waitOutput } = await openConverter(t);
	const targets = () => page.locator('#conv-target option').allTextContents();
	await page.fill('#conv-input', '# 제목');
	await waitOutput(/<h1>제목<\/h1>/);
	await page.selectOption('#conv-target', 'text');
	await waitOutput(/^제목$/);
	assert.equal(await page.locator('#conv-view-seg').isVisible(), false);
	await page.selectOption('#conv-source', 'text');
	assert.deepEqual(await targets(), ['HTML', 'Markdown', '유니코드', 'JSON 객체']);
	await page.selectOption('#conv-target', 'unicode');
	await page.fill('#conv-input', '가A');
	await waitOutput(/^\\uAC00\\u0041$/);
	await page.check('#conv-preserve-ascii');
	await waitOutput(/^\\uAC00A$/);
	assert.equal(await page.textContent('#conv-source-stats'), '1 줄 · 2 자');
});

test('[N7-2] 바꾸기·복사·메모로 저장·지우기·닫기가 동작한다', async t => {
	const { page, waitOutput, toast, clipboard, api, output } = await openConverter(t);
	await page.fill('#conv-input', '**굵게**');
	await waitOutput(/<strong>굵게<\/strong>/);
	const html = await output.inputValue();
	await page.click('#conv-copy');
	await toast('복사');
	assert.equal(await clipboard(), html);
	await page.click('#conv-swap');
	assert.equal(await page.inputValue('#conv-source'), 'html');
	assert.equal(await page.inputValue('#conv-input'), html);
	await waitOutput(/^\*\*굵게\*\*$/);
	await page.click('#conv-save');
	await toast('새 노트로 저장');
	const [note] = (await api('GET', '/api/vsmm/tree')).data.notes;
	assert.equal(note.format, 'markdown');
	assert.match((await api('GET', `/api/vsmm/note?id=${encodeURIComponent(note.id)}`)).data.markdown, /\*\*굵게\*\*/);
	await page.locator('.vsmm-blocknote-host strong', { hasText: '굵게' }).waitFor();
	await page.click('#vsmm-open-converter');
	await page.click('#conv-clear');
	await waitOutput(/^$/);
	await page.click('#conv-close');
	assert.equal(await page.locator('#vsmm-converter-stage').isVisible(), false);
});

test('[N7-1] 미리보기에서 입력한 스크립트가 실행되지 않는다', async t => {
	const { page } = await openConverter(t);
	await page.fill('#conv-input', '정상 **글**\n\n<img src="/없음.png" onerror="window.hacked = true">\n\n<script>window.hacked = true</script>\n\n<a id="나쁜링크" href="javascript:window.hacked = true">링크</a>\n\n<iframe srcdoc="<script>parent.hacked = true</script>"></iframe>\n\n- [x] 끝낸 일');
	await page.click('[data-conv-view="preview"]');
	await page.locator('#conv-preview strong', { hasText: '글' }).waitFor();
	await page.waitForTimeout(500);
	await page.locator('#conv-preview a', { hasText: '링크' }).click();
	assert.equal(await page.evaluate(() => window.hacked), undefined);
	assert.equal(await page.locator('#conv-preview input[type="checkbox"]').isChecked(), true, '할 일 표시는 남는다');
});
