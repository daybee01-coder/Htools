import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openApp, until } from '../helpers/app.mjs';

const icon = name => readFileSync(new URL(`../../public/icons/${name}`, import.meta.url));

/** 실제 블록 편집기로 메모 하나를 연다. */
async function openEditor(t, content = '', options = {}) {
	const app = await openApp(t, {
		...options,
		prepare: async app => {
			app.note = (await app.api('POST', '/api/vsmm/notes', { name: '노트', format: 'markdown', content })).data;
			await options.prepare?.(app);
		}
	});
	const { page } = app;
	const editor = page.locator('.vsmm-blocknote-host .bn-editor');
	const read = async () => (await app.api('GET', `/api/vsmm/note?id=${encodeURIComponent(app.note.id)}`)).data;
	const openNote = async () => {
		await page.locator('#vsmm-tree .tree-row', { hasText: '노트' }).first().click();
		await editor.waitFor();
		await page.waitForTimeout(100);
	};
	await openNote();
	const saves = [];
	page.on('request', request => { if (request.method() === 'PUT' && request.url().endsWith('/api/vsmm/note')) saves.push(request.postDataJSON()); });
	return Object.assign(app, {
		editor, read, saves, openNote,
		waitMarkdown: async pattern => { await until(async () => pattern.test((await read()).markdown), '저장되지 않았다').catch(async () => assert.match((await read()).markdown, pattern)); return read(); },
		typeAtEnd: async text => { await editor.locator('.bn-block-content').last().click({ position: { x: 2, y: 5 } }); await page.keyboard.press('Control+End'); await page.keyboard.type(text); },
		pasteFile: (data, type, name) => editor.evaluate((element, [base64, type, name]) => {
			const transfer = new DataTransfer();
			transfer.items.add(new File([Uint8Array.from(atob(base64), char => char.charCodeAt(0))], name, { type }));
			element.querySelector('[contenteditable], p')?.focus?.();
			element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
		}, [data.toString('base64'), type, name]),
		images: page.locator('.vsmm-inline-image img')
	});
}

test('[N5-1] 입력한 본문을 저장하고 다시 열면 같고, 변경이 없으면 저장하지 않는다', async t => {
	const { page, editor, typeAtEnd, waitMarkdown, saves, open, openNote, read } = await openEditor(t, '# 제목\n\n첫 문단');
	await editor.click();
	await page.keyboard.press('ArrowDown');
	await page.waitForTimeout(900);
	assert.equal(saves.length, 0);
	await typeAtEnd(' 이어 쓴 글');
	await page.keyboard.press('Enter');
	await page.keyboard.type('- 목록 하나');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Tab');
	await page.keyboard.type('안쪽');
	const saved = await waitMarkdown(/첫 문단 이어 쓴 글[\s\S]*목록 하나[\s\S]*안쪽/);
	const text = await editor.innerText();
	await open();
	await openNote();
	assert.equal(await editor.innerText(), text);
	assert.equal((await read()).content, saved.content);
});

test('[N5-1] / 메뉴로 블록을 넣는다', async t => {
	const { page, typeAtEnd, waitMarkdown } = await openEditor(t, '본문');
	await typeAtEnd('\n/제목1');
	await page.locator('.bn-suggestion-menu-item').first().waitFor();
	await page.keyboard.press('Enter');
	await page.keyboard.type('메뉴로 넣은 제목');
	await waitMarkdown(/^# 메뉴로 넣은 제목/m);
	await page.keyboard.press('Enter');
	await page.keyboard.type('/표');
	await page.locator('.bn-suggestion-menu-item', { hasText: '간단한 표' }).click();
	await page.locator('.bn-editor table').waitFor();
	await waitMarkdown(/\|/);
});

test('[N5-2] 메뉴로 넣은 노트 링크를 저장하고, 누르면 그 메모를 연다', async t => {
	const app = await openEditor(t, '본문 ', {
		prepare: async app => { app.other = (await app.api('POST', '/api/vsmm/notes', { name: '연결 대상', format: 'text', content: '대상 본문' })).data; }
	});
	const { page, typeAtEnd, waitMarkdown, modal, other } = app;
	await typeAtEnd('/노트 링크');
	await page.locator('.bn-suggestion-menu-item', { hasText: '노트 링크' }).click();
	await modal.locator('#m-link-search').fill('연결');
	await modal.locator('.tree-row').click();
	await waitMarkdown(new RegExp(`\\[연결 대상\\]\\(#vsmm-note/${other.uid}\\)`));
	await page.locator('.bn-editor a', { hasText: '연결 대상' }).click();
	await until(async () => await page.locator('.vsmm-pane-stage textarea').inputValue().catch(() => '') === '대상 본문');
});

test('[N5-3] 이미지를 붙여넣기·끌기·파일 선택으로 넣고 다시 열어도 보인다', async t => {
	const { page, editor, typeAtEnd, pasteFile, images, read, open, openNote } = await openEditor(t, '본문');
	await typeAtEnd(' /이미지');
	const item = page.locator('.bn-suggestion-menu-item', { hasText: '이미지' }).first();
	await item.waitFor();
	const chooser = page.waitForEvent('filechooser');
	await item.click();
	await (await chooser).setFiles({ name: 'pick.png', mimeType: 'image/png', buffer: icon('icon-192.png') });
	await until(async () => await images.count() === 1, '고른 이미지가 없다');
	await pasteFile(icon('icon-32.png'), 'image/png', 'paste.png');
	await until(async () => await images.count() === 2, '붙여넣은 이미지가 없다');
	await editor.evaluate((element, base64) => {
		const transfer = new DataTransfer();
		transfer.items.add(new File([Uint8Array.from(atob(base64), char => char.charCodeAt(0))], 'drop.png', { type: 'image/png' }));
		const { left, top } = element.querySelector('p').getBoundingClientRect();
		element.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true, clientX: left + 4, clientY: Math.max(top + 5, 60) }));
	}, icon('icon-180.png').toString('base64'));
	await until(async () => await images.count() === 3, '끌어 놓은 이미지가 없다');
	await until(async () => ((await read()).content.match(/\.vsmm-assets\/[0-9a-f]{64}\.png/g) ?? []).length === 3, '저장된 이미지가 3개가 아니다');
	await open();
	await openNote();
	await until(async () => (await images.evaluateAll(list => list.map(image => image.naturalWidth))).sort((a, b) => a - b).join() === '32,180,192');
});

test('[N5-3] 지원하지 않는 파일은 넣지 않고 알린다', async t => {
	const { pasteFile, typeAtEnd, toast, images } = await openEditor(t, '본문');
	await typeAtEnd(' ');
	await pasteFile(Buffer.from('<svg/>'), 'image/svg+xml', 'a.svg');
	await toast('이미지를 첨부하지 못했습니다');
	assert.equal(await images.count(), 0);
});

test('[N5-4] 이미지 크기를 바꾸면 저장 후에도 유지되고 한도를 넘지 않는다', async t => {
	const { page, typeAtEnd, pasteFile, images, read, open, openNote } = await openEditor(t, '본문');
	await typeAtEnd(' ');
	await pasteFile(icon('icon-192.png'), 'image/png', 'a.png');
	await until(async () => await images.count() === 1);
	const width = async () => Number(await images.getAttribute('width'));
	assert.equal(await width(), 500, '처음에는 높이 500에 맞춘다');
	await images.click();
	await page.click('[aria-label="이미지 축소"]');
	await until(async () => await width() === 400);
	await page.locator('.vsmm-inline-menu button', { hasText: '이미지 크기' }).click();
	const dialog = page.locator('.vsmm-size-dialog');
	const [widthInput, heightInput] = [dialog.locator('input').nth(0), dialog.locator('input').nth(1)];
	await widthInput.fill('99999');
	assert.ok(await dialog.locator('button[type="submit"]').isDisabled());
	await widthInput.fill('0');
	assert.ok(await dialog.locator('button[type="submit"]').isDisabled());
	await widthInput.fill('150');
	assert.equal(await heightInput.inputValue(), '150', '비율을 유지한다');
	await dialog.locator('button[type="submit"]').click();
	await until(async () => await width() === 150);
	await until(async () => /"previewWidth": 150/.test((await read()).content), '크기를 저장하지 않았다');
	await open();
	await openNote();
	await until(async () => await images.count() === 1);
	assert.equal(await width(), 150);
});

test('[N6-1][N6-3] 알림 날짜를 직접 입력·휠·화살표·달력으로 고쳐 저장하고 해제한다', async t => {
	const { page, typeAtEnd, api, note } = await openEditor(t, '본문');
	await typeAtEnd(' /알림');
	await page.locator('.bn-suggestion-menu-item', { hasText: '알림' }).first().click();
	await page.click('.vsmm-reminder-calendar');
	const picker = page.locator('dialog.vsmm-reminder-picker[open]');
	const segment = label => picker.locator(`.vsmm-reminder-segment[aria-label="${label}"]`);
	const values = () => picker.locator('.vsmm-reminder-segment').evaluateAll(list => list.map(input => input.value).join(' '));
	const fill = async entries => { for (const [label, value] of Object.entries(entries)) await segment(label).fill(value); };
	await fill({ 연도: '2031', 월: '1', 일: '31', 시: '9', 분: '5' });
	await segment('월').press('ArrowUp');
	assert.equal(await values(), '2031 02 28 09 05', '없는 날짜는 그달의 마지막 날로 맞춘다');
	await segment('분').hover();
	await page.mouse.wheel(0, 100);
	await until(async () => await values() === '2031 02 28 09 04');
	await segment('시').press('ArrowDown');
	assert.equal(await values(), '2031 02 28 08 04');
	await picker.locator('input[type="date"]').fill('2032-02-29');
	assert.equal(await values(), '2032 02 29 08 04');
	await fill({ 연도: '2031' });
	await picker.locator('button[type="submit"]').click();
	await picker.getByText('유효한 날짜와 시간을 선택하세요.').waitFor();
	await fill({ 일: '28' });
	await picker.locator('button[type="submit"]').click();
	await picker.waitFor({ state: 'hidden' });
	assert.equal(await page.locator('.vsmm-reminder-inline time').textContent(), '2031.02.28 08:04');
	const reminders = async () => (await api('GET', '/api/vsmm/reminders')).data.reminders;
	assert.deepEqual((await reminders()).map(([uid, dueAt]) => [uid, dueAt]), [[note.uid, new Date(2031, 1, 28, 8, 4).getTime()]]);
	await page.click('.vsmm-reminder-inline time');
	await picker.locator('button', { hasText: '해제' }).click();
	await until(async () => (await reminders()).length === 0);
});
