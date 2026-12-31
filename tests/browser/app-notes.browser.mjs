import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { drag, openApp, until } from '../helpers/app.mjs';

/** 이름만 주거나 { 이름: [하위] }로 텍스트 메모를 만든다. */
function notes(...items) {
	return async app => {
		app.ids = {};
		const add = async (item, parentId) => {
			const [name, children] = typeof item === 'string' ? [item, []] : Object.entries(item)[0];
			const { id } = (await app.api('POST', '/api/vsmm/notes', { name, parentId, format: 'text', content: `${name} 본문` })).data;
			app.ids[name] = id;
			for (const child of children) await add(child, id);
		};
		for (const item of items) await add(item, null);
	};
}

async function openNotes(t, ...items) {
	const app = await openApp(t, { prepare: notes(...items) });
	const outline = list => list.map(note => note.children?.length ? { [note.name]: outline(note.children) } : note.name);
	return Object.assign(app, {
		row: name => app.page.locator('#vsmm-tree .tree-row').filter({ has: app.page.locator(`.tree-name:text-is("${name}")`) }),
		favorite: name => app.page.locator('#vsmm-favorites .tree-row').filter({ has: app.page.locator(`.tree-name:text-is("${name}")`) }),
		visible: () => app.page.locator('#vsmm-tree .tree-name').allTextContents(),
		saved: async () => outline((await app.api('GET', '/api/vsmm/tree?by=name&direction=asc')).data.notes),
		favorites: async () => (await app.api('GET', '/api/vsmm/tree')).data.favorites.map(note => note.name),
		tabs: app.page.locator('#vsmm-panes-root .term-tab'),
		editor: app.page.locator('.vsmm-pane-stage textarea'),
		input: app.page.locator('.tree-inline-form input')
	});
}

const same = async (read, expected) => {
	await until(async () => JSON.stringify(await read()) === JSON.stringify(expected)).catch(() => {});
	assert.deepEqual(await read(), expected);
};

test('[N1-1] 트리에서 이름을 입력해 만들고, Esc로 취소하면 만들지 않는다', async t => {
	const { page, input, saved, tabs, toast, menu, row } = await openNotes(t, '부모');
	await page.click('#vsmm-new-md');
	await input.fill('버림');
	await page.keyboard.press('Escape');
	await input.waitFor({ state: 'detached' });
	await page.click('#vsmm-new-txt');
	assert.match(await input.inputValue(), /^\d{8}_\d{6}\.txt$/);
	await input.fill('텍스트.txt');
	await page.keyboard.press('Enter');
	await tabs.filter({ hasText: '텍스트' }).waitFor();
	await menu(row('부모'), '하위 메모 추가');
	await input.fill('자식');
	await page.keyboard.press('Enter');
	await tabs.filter({ hasText: '자식' }).waitFor();
	await same(saved, [{ 부모: ['자식'] }, '텍스트']);
	await page.click('#vsmm-new-txt');
	await input.fill('텍스트.txt');
	await page.keyboard.press('Enter');
	await toast('이미');
	await same(saved, [{ 부모: ['자식'] }, '텍스트']);
});

test('[N1-3] 탭으로 열린 메모의 이름을 바꾸면 저장한 뒤 탭 제목도 바뀐다', async t => {
	const { page, input, tabs, row, editor, api, menu } = await openNotes(t, '전');
	await row('전').click();
	await editor.fill('바꾸기 직전 입력');
	await menu(row('전'), '이름 바꾸기');
	await input.fill('후');
	await page.keyboard.press('Enter');
	await tabs.filter({ hasText: '후' }).waitFor();
	assert.equal(await tabs.count(), 1);
	assert.equal(await editor.inputValue(), '바꾸기 직전 입력');
	await editor.fill('바꾼 뒤 입력');
	await until(async () => {
		const { notes: [note] } = (await api('GET', '/api/vsmm/tree')).data;
		return (await api('GET', `/api/vsmm/note?id=${encodeURIComponent(note.id)}`)).data.content === '바꾼 뒤 입력';
	});
	assert.equal((await api('GET', '/api/vsmm/tree')).data.notes.length, 1);
});

test('[N1-4] 확인을 취소하면 지우지 않고, 지우면 그 메모의 탭과 창을 닫는다', async t => {
	const { page, row, menu, modal, saved, tabs, editor, toast } = await openNotes(t, '탭 메모', '창 메모', '남는 메모');
	await row('탭 메모').click();
	await editor.waitFor();
	await menu(row('탭 메모'), '메모 삭제');
	await page.click('#m-cancel');
	await modal.waitFor({ state: 'hidden' });
	assert.equal((await saved()).length, 3);
	await row('창 메모').dblclick();
	await page.locator('.vsmm-float-win, .vsmm-floating-window').first().waitFor().catch(() => {});
	for (const name of ['탭 메모', '창 메모']) {
		await menu(row(name), '메모 삭제');
		await page.click('#m-ok');
		await toast('메모를 삭제했습니다.');
		await row(name).waitFor({ state: 'detached' });
	}
	assert.equal(await tabs.count(), 0);
	assert.equal(await page.locator('#vsmm-windows-stage > *').count(), 0);
	await same(saved, ['남는 메모']);
});

test('[N1-4] 상위 메모를 지우면 열려 있던 하위 메모의 탭도 닫힌다', { todo: '보류한 버그: 하위 메모의 탭이 남는다' }, async t => {
	const { page, row, menu, tabs, toast } = await openNotes(t, { 부모: ['자식'] });
	await row('부모').locator('.tree-icon').first().click();
	await row('자식').click();
	await tabs.filter({ hasText: '자식' }).waitFor();
	await menu(row('부모'), '메모 삭제');
	await page.click('#m-ok');
	await toast('메모를 삭제했습니다.');
	assert.equal(await tabs.count(), 0);
});

test('[N1-5] 잘라내어 붙이면 이동하고, 복사해 붙이면 복제한다', async t => {
	const { page, row, menu, saved } = await openNotes(t, '가', '나', '다');
	await menu(row('다'), '잘라내기');
	await page.locator('#vsmm-tree .tree-row.cut').waitFor();
	await menu(row('가'), '붙여넣기');
	await same(saved, [{ 가: ['다'] }, '나']);
	await menu(row('나'), '복사');
	await menu(row('가'), '붙여넣기');
	await until(async () => JSON.stringify(await saved()).includes('나 복사본') || JSON.stringify((await saved())[0]).includes('나'));
	const [first, ...rest] = await saved();
	assert.equal(first.가.length, 2);
	assert.deepEqual(rest, ['나']);
	await menu(row('나'), '복제');
	await row('나 복사본').waitFor();
});

test('[N1-5] 노트 링크와 본문을 클립보드에 복사한다', async t => {
	const { row, menu, toast, clipboard, api } = await openNotes(t, '메모');
	await menu(row('메모'), '노트 링크 복사');
	await toast('하이퍼링크를 복사');
	const [{ uid }] = (await api('GET', '/api/vsmm/tree')).data.notes;
	assert.equal(await clipboard(), `[메모](#vsmm-note/${uid})`);
	await menu(row('메모'), '텍스트 복사');
	await toast('텍스트를 복사했습니다.');
	assert.equal(await clipboard(), '메모 본문');
});

test('[N1-6] 돌아왔을 때 서버 내용이 다르면 묻고, 고른 대로 처리한다', async t => {
	const { page, row, editor, modal, api, ids } = await openNotes(t, '메모');
	const change = content => api('PUT', '/api/vsmm/note', { id: ids.메모, content, force: true });
	const refocus = () => page.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); });
	await row('메모').click();
	await editor.waitFor();
	await refocus();
	await page.waitForTimeout(200);
	assert.equal(await modal.isVisible(), false, '바뀌지 않았으면 묻지 않는다');
	await change('밖에서 고침');
	await refocus();
	await page.click('#m-cancel');
	assert.equal(await editor.inputValue(), '메모 본문');
	await refocus();
	await page.waitForTimeout(200);
	assert.equal(await modal.isVisible(), false, '같은 변경은 다시 묻지 않는다');
	await change('또 고침');
	await refocus();
	await page.click('#m-ok');
	await until(async () => await editor.inputValue() === '또 고침');
});

test('[N1-6][C2-5] 변경 안내를 Esc로 닫아도 다음 변경을 다시 알린다', async t => {
	const { page, row, editor, modal, api, ids } = await openNotes(t, '메모');
	const change = content => api('PUT', '/api/vsmm/note', { id: ids.메모, content, force: true });
	const refocus = () => page.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); });
	await row('메모').click();
	await editor.waitFor();
	await change('첫 변경');
	await refocus();
	await modal.waitFor();
	await page.keyboard.press('Escape');
	await modal.waitFor({ state: 'hidden' });
	await change('둘째 변경');
	await refocus();
	await modal.waitFor({ timeout: 1500 });
});

test('[N2-1] 검색하면 일치한 메모와 상위 메모만 보인다', async t => {
	const { page, visible } = await openNotes(t, { 업무: ['회의록', '할 일'] }, '회의 준비', '일기');
	await page.fill('#vsmm-search', '회의');
	assert.deepEqual((await visible()).sort(), ['업무', '회의 준비', '회의록'].sort());
	await page.fill('#vsmm-search', '없는 말');
	await page.getByText('일치하는 메모가 없습니다.').waitFor();
	await page.fill('#vsmm-search', '');
	assert.deepEqual((await visible()).sort(), ['업무', '일기', '회의 준비'].sort());
});

test('[N2-2] 트리에서 끌어 다른 메모 아래와 최상위로 옮긴다', async t => {
	const { page, row, saved } = await openNotes(t, '가', '나');
	await drag(page, row('나'), row('가'));
	await same(saved, [{ 가: ['나'] }]);
	// 서버 저장 후 트리를 다시 그리므로, 하위 메모로 들여쓴 새 행이 나온 뒤에 끈다.
	await until(() => row('나').evaluate(el => el.style.paddingLeft === '20px'));
	await drag(page, row('나'), page.locator('.drop-root-zone').first(), { y: 0.95 });
	await same(saved, ['가', '나']);
});

test('[N2-3] 별표·메뉴로 고정하고 끌거나 메뉴로 순서를 바꾼다', async t => {
	const { page, row, favorite, favorites, menu } = await openNotes(t, '가', '나', '다');
	await row('가').hover();
	await row('가').locator('[title="즐겨찾기에 고정"]').click();
	await favorite('가').waitFor();
	await menu(row('나'), '즐겨찾기에 고정');
	await favorite('나').waitFor();
	await menu(row('다'), '즐겨찾기에 고정');
	await favorite('다').waitFor();
	await same(favorites, ['가', '나', '다']);
	await drag(page, favorite('다'), favorite('가'), { y: 0.2 });
	await same(favorites, ['다', '가', '나']);
	await until(async () => (await page.locator('#vsmm-favorites .tree-name').allTextContents()).join() === '다,가,나');
	await drag(page, favorite('다'), favorite('나'), { y: 0.8 });
	await same(favorites, ['가', '나', '다']);
	await until(async () => (await page.locator('#vsmm-favorites .tree-name').allTextContents()).join() === '가,나,다');
	await menu(favorite('나'), '즐겨찾기 위로 이동');
	await same(favorites, ['나', '가', '다']);
	await favorite('나').hover();
	await favorite('나').locator('[title="즐겨찾기 해제"]').click();
	await same(favorites, ['가', '다']);
});

test('[N2-4] 메뉴로 분할해 열고 형식을 바꾸고, 정렬·새로고침 버튼이 동작한다', async t => {
	const { page, row, menu, tabs, api, visible, toast, dir } = await openNotes(t, '나', '가');
	await row('가').click();
	await tabs.first().waitFor();
	await menu(row('나'), '오른쪽 분단으로 열기');
	await until(async () => await tabs.count() === 2);
	assert.equal(await page.locator('#vsmm-panes-root .pane-splitter-v, #vsmm-panes-root .pane-splitter').count(), 1);
	await menu(row('나'), 'Markdown 노트(.md)로 변환');
	await toast('형식으로 변환했습니다.');
	assert.equal((await api('GET', '/api/vsmm/tree')).data.notes.find(note => note.name === '나').format, 'markdown');
	await page.locator('.vsmm-blocknote-host .bn-editor', { hasText: '나 본문' }).waitFor();
	await page.selectOption('#vsmm-sort', 'name:desc');
	await until(async () => (await visible()).join() === '나,가');
	await page.selectOption('#vsmm-sort', 'name:asc');
	await until(async () => (await visible()).join() === '가,나');
	await api('POST', '/api/vsmm/notes', { name: '다', format: 'text' });
	assert.equal(await row('다').count(), 0);
	await page.click('#vsmm-reload-all');
	await row('다').waitFor();
	await page.locator('#vsmm-tree').click({ button: 'right', position: { x: 60, y: 200 } });
	await menu(null, '템플릿 변환');
	await page.locator('#vsmm-converter-stage').waitFor();
	assert.ok(existsSync(join(dir, 'blob', 'vsmm')) && readdirSync(join(dir, 'blob', 'vsmm')).length > 3);
});

test('[N4-3] 창을 계단식·바둑판식으로 늘어놓고 모두 최소화한다', async t => {
	const { page, row } = await openNotes(t, '하나', '둘', '셋');
	const windows = page.locator('#vsmm-windows-stage > *');
	for (const [index, name] of ['하나', '둘', '셋'].entries()) {
		await row(name).dblclick();
		await until(async () => await windows.count() === index + 1);
	}
	const boxes = async () => (await Promise.all((await windows.all()).map(item => item.boundingBox()))).sort((a, b) => a.x - b.x || a.y - b.y);
	const overlap = (a, b) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
	await page.click('[title="창 바둑판 정렬"]');
	await until(async () => { const [a, b, c] = await boxes(); return !overlap(a, b) && !overlap(b, c) && !overlap(a, c); }, '창이 겹친다');
	const stage = await page.locator('#vsmm-windows-stage').boundingBox();
	for (const box of await boxes()) assert.ok(box.x >= stage.x - 1 && box.x + box.width <= stage.x + stage.width + 1);
	await page.click('[title="창 계단식 정렬"]');
	await until(async () => { const [a, b, c] = await boxes(); return overlap(a, b) && b.x > a.x && b.y > a.y && c.x > b.x && c.y > b.y; }, '계단 모양이 아니다');
	await page.click('[title="모든 창 최소화"]');
	await until(async () => (await Promise.all((await windows.all()).map(item => item.isVisible()))).every(shown => !shown));
	assert.equal(await page.locator('#vsmm-window-dock').getByText(/하나|둘|셋/).count(), 3);
});
