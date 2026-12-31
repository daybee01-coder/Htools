import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { drag, until } from '../helpers/app.mjs';
import { readTree } from '../helpers/ssh-server.mjs';
import { openVssh } from '../helpers/vssh.mjs';

const REMOTE = '#sftp-list';
const LOCAL = '#local-fs-list';

/** 원격에 docs/, a.txt, b10.log, b2.log, .hidden을 만들고 SFTP 패널을 연다. */
async function openSftp(t, { bridge = false, viaBridge = false, ...options } = {}) {
	const app = await openVssh(t, {
		...options, bridge,
		prepare: async app => {
			mkdirSync(`${app.remote}/docs`);
			writeFileSync(`${app.remote}/docs/in.txt`, '안쪽');
			for (const [name, size, time] of [['a.txt', 30, 3], ['b10.log', 10, 1], ['b2.log', 20, 2], ['.hidden', 1, 1]]) {
				writeFileSync(`${app.remote}/${name}`, 'x'.repeat(size));
				utimesSync(`${app.remote}/${name}`, time * 1e6, time * 1e6);
			}
			if (viaBridge) await app.api('PUT', `/api/vssh/sessions/${app.session.id}`, { ...app.session, useLocalBridge: true });
			await options.prepare?.(app);
		}
	});
	const { page, names } = app;
	await app.connect();
	await page.locator(`${REMOTE} .sftp-row`, { hasText: 'docs' }).waitFor();
	if (bridge) {
		await page.locator(LOCAL).waitFor();
		await page.fill('#local-fs-path', app.local);
		await page.press('#local-fs-path', 'Enter');
		await until(async () => await page.locator(`${LOCAL} .sftp-row`).count() <= 5 && await page.inputValue('#local-fs-path') === app.local, '로컬 폴더로 옮기지 못했다');
	}
	const entry = (list, name) => page.locator(`${list} .sftp-row`, { has: page.locator(`.sftp-name-text:text-is("${name}")`) });
	return Object.assign(app, {
		entry,
		waitNames: async (list, expected) => { await until(async () => (await names(list)).join() === expected).catch(async () => assert.equal((await names(list)).join(), expected)); }
	});
}

const rename = async (page, name) => {
	const input = page.locator('.sftp-inline-input');
	await input.fill(name);
	await input.press('Enter');
	await input.waitFor({ state: 'detached' });
};

test('[T5-1] 폴더를 먼저 보여주고 하위·상위로 옮기고 숨김 파일을 켜고 끈다', async t => {
	const { page, entry, waitNames } = await openSftp(t);
	await waitNames(REMOTE, 'docs,a.txt,b2.log,b10.log');
	await page.click('#sftp-toggle-hidden');
	await waitNames(REMOTE, 'docs,.hidden,a.txt,b2.log,b10.log');
	await page.click('#sftp-toggle-hidden');
	await entry(REMOTE, 'docs').dblclick();
	await waitNames(REMOTE, 'in.txt');
	assert.equal(await page.inputValue('#sftp-path'), '/docs');
	await page.click('#sftp-up');
	await waitNames(REMOTE, 'docs,a.txt,b2.log,b10.log');
	await page.fill('#sftp-path', '/없는 폴더');
	await page.press('#sftp-path', 'Enter');
	await page.locator(`${REMOTE} .form-error`).waitFor();
});

test('[T5-1] 이름·크기·수정 시간으로 정렬하고 다시 누르면 뒤집는다', async t => {
	const { page, waitNames } = await openSftp(t);
	for (const [column, ascending, descending] of [
		['size', 'docs,b10.log,b2.log,a.txt', 'docs,a.txt,b2.log,b10.log'],
		['mtime', 'docs,b10.log,b2.log,a.txt', 'docs,a.txt,b2.log,b10.log'],
		['name', 'docs,a.txt,b2.log,b10.log', 'docs,b10.log,b2.log,a.txt']
	]) {
		const head = page.locator(`#sftp-cols [data-sftp-sort="${column}"]`);
		await head.click({ position: { x: 10, y: 8 } });
		await waitNames(REMOTE, ascending);
		await head.click({ position: { x: 10, y: 8 } });
		await waitNames(REMOTE, descending);
	}
});

for (const viaBridge of [false, true]) {
	const path = viaBridge ? '브리지 경유' : '서버 직접 연결';

	test(`[T5-2] ${path}: 폴더를 만들고 이름을 바꾸고 끌어 옮기고, 확인 뒤에 폴더째 지운다`, async t => {
		const { page, entry, menu, modal, toast, files, remote } = await openSftp(t, { bridge: viaBridge, viaBridge });
		await page.click('#sftp-mkdir');
		await rename(page, '새것');
		await entry(REMOTE, '새것').waitFor();
		await menu(entry(REMOTE, 'a.txt'), '이름 바꾸기');
		await rename(page, 'b 한글.txt');
		await entry(REMOTE, 'b 한글.txt').waitFor();
		await entry(REMOTE, 'b2.log').click();
		await entry(REMOTE, 'b10.log').click({ modifiers: ['Control'] });
		await drag(page, entry(REMOTE, 'b2.log'), entry(REMOTE, '새것'));
		await toast('2개 항목을 이동했습니다.');
		assert.deepEqual(Object.keys(files()).sort(), ['/.hidden', '/b 한글.txt', '/docs/in.txt', '/새것/b10.log', '/새것/b2.log'].sort());
		await menu(entry(REMOTE, '새것'), '삭제');
		assert.match(await modal.innerText(), /“새것” 항목을 삭제할까요/);
		await page.keyboard.press('Escape');
		assert.ok(files()['/새것/b2.log']);
		await menu(entry(REMOTE, '새것'), '삭제');
		await modal.locator('button', { hasText: '삭제' }).last().click();
		await entry(REMOTE, '새것').waitFor({ state: 'detached' });
		assert.deepEqual(Object.keys(readTree(remote, '')).sort(), ['/.hidden', '/b 한글.txt', '/docs/in.txt'].sort());
	});

	test(`[T5-3] ${path}: 올리고 내려받은 파일의 내용이 같다`, async t => {
		const { page, entry, menu, toast, remote } = await openSftp(t, { bridge: viaBridge, viaBridge });
		const data = Buffer.from(Array.from({ length: 300_000 }, (_, index) => index * 7 % 256));
		await page.setInputFiles('#sftp-upload-input', [{ name: '자료 1.bin', mimeType: 'application/octet-stream', buffer: data }, { name: '빈.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) }]);
		await toast('2개 파일 업로드를 완료했습니다.');
		assert.ok(readFileSync(`${remote}/자료 1.bin`).equals(data));
		assert.equal(readFileSync(`${remote}/빈.txt`).length, 0);
		const download = page.waitForEvent('download');
		await menu(entry(REMOTE, '자료 1.bin'), '다운로드');
		const file = await download;
		assert.equal(file.suggestedFilename(), '자료 1.bin');
		assert.ok(readFileSync(await file.path()).equals(data));
	});

	test(`[T5-4] ${path}: 파일을 열어 고치고 저장한다`, async t => {
		const { page, entry, toast, tabs, remote } = await openSftp(t, { bridge: viaBridge, viaBridge });
		await entry(REMOTE, 'docs').dblclick();
		await entry(REMOTE, 'in.txt').dblclick();
		const editor = page.locator('.vssh-file-stage textarea');
		assert.equal(await editor.inputValue(), '안쪽');
		await editor.fill('고친 글\n둘째 줄\n');
		await tabs.locator('.tab-dirty').waitFor();
		await editor.press('Control+s');
		await toast('저장했습니다: in.txt');
		assert.equal(readFileSync(`${remote}/docs/in.txt`, 'utf8'), '고친 글\n둘째 줄\n');
		assert.equal(await tabs.locator('.tab-dirty').count(), 0);
	});

	test(`[T5-3][T5-5] ${path}: 로컬과 원격 사이로 끌면 그 방향으로 폴더째 보낸다`, async t => {
		const { page, entry, toast, remote, local } = await openSftp(t, { bridge: true, viaBridge, prepare: async app => {
			mkdirSync(`${app.local}/보낼 폴더/속`, { recursive: true });
			writeFileSync(`${app.local}/보낼 폴더/속/l.txt`, '로컬 글');
			writeFileSync(`${app.local}/보낼 폴더/m.bin`, Buffer.from([0, 255, 1]));
		} });
		await drag(page, entry(LOCAL, '보낼 폴더'), page.locator(REMOTE), { y: 0.95 });
		await toast('원격(/)에 업로드했습니다.');
		assert.deepEqual(readTree(`${remote}/보낼 폴더`), readTree(`${local}/보낼 폴더`));
		await drag(page, entry(REMOTE, 'docs'), page.locator(LOCAL), { y: 0.95 });
		await toast(`로컬(${local})에 다운로드했습니다.`);
		assert.deepEqual(readTree(`${local}/docs`), readTree(`${remote}/docs`));
		assert.ok(readTree(remote, '')['/docs/in.txt'], '원본은 남는다');
	});
}

test('[T5-3] 크기 제한을 넘으면 오류를 알린다', async t => {
	const { page, toast } = await openSftp(t);
	await page.route('**/api/vssh/sftp/upload?**', route => route.fulfill({ status: 413, json: { error: '파일이 너무 큽니다.' } }));
	await page.setInputFiles('#sftp-upload-input', { name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
	await toast('파일이 너무 큽니다.');
});

test('[T5-4][C2-5] 저장에 실패하면 변경 표시를 남기고, 닫을 때 저장·버리기·취소를 고른다', async t => {
	const { page, entry, toast, tabs, modal, remote } = await openSftp(t);
	await entry(REMOTE, 'a.txt').dblclick();
	const editor = page.locator('.vssh-file-stage textarea');
	const tab = tabs.filter({ hasText: 'a.txt' });
	await editor.fill('새 내용');
	chmodSync(`${remote}/a.txt`, 0o400);
	await editor.press('Control+s');
	await toast('파일 저장 실패');
	assert.equal(await tab.locator('.tab-dirty').count(), 1);
	await tab.locator('.close-x').click();
	await modal.locator('button', { hasText: '취소' }).click();
	assert.equal(await editor.inputValue(), '새 내용');
	await tab.locator('.close-x').click();
	// 첫 저장의 실패 알림이 남아 있어도 두 번째 요청이 끝난 뒤에만 권한을 복구한다.
	const [retry] = await Promise.all([
		page.waitForResponse('**/api/vssh/sftp/write-text'),
		modal.locator('button', { hasText: '저장 후 닫기' }).click()
	]);
	assert.equal(retry.ok(), false);
	await toast('파일 저장 실패');
	assert.equal(await tab.count(), 1, '저장하지 못하면 닫지 않는다');
	chmodSync(`${remote}/a.txt`, 0o600);
	await tab.locator('.close-x').click();
	await modal.locator('button', { hasText: '저장 후 닫기' }).click();
	await tab.waitFor({ state: 'detached' });
	assert.equal(readFileSync(`${remote}/a.txt`, 'utf8'), '새 내용');
	await entry(REMOTE, 'a.txt').dblclick();
	await editor.fill('버릴 내용');
	await tab.locator('.close-x').click();
	await modal.locator('button', { hasText: '저장 안 함' }).click();
	await tab.waitFor({ state: 'detached' });
	assert.equal(readFileSync(`${remote}/a.txt`, 'utf8'), '새 내용');
});

test('[T5-5] 로컬 폴더를 옮기고 만들기·이름 변경·편집·삭제를 한다', async t => {
	const { page, entry, menu, modal, toast, waitNames, local, remote } = await openSftp(t, { bridge: true, prepare: async app => {
		mkdirSync(`${app.local}/속`);
		writeFileSync(`${app.local}/속/z.txt`, 'z');
		writeFileSync(`${app.local}/a.txt`, '로컬 글');
	} });
	await waitNames(LOCAL, '속,a.txt');
	await entry(LOCAL, '속').dblclick();
	await waitNames(LOCAL, 'z.txt');
	await page.click('#local-fs-up');
	await waitNames(LOCAL, '속,a.txt');
	await page.click('#local-fs-mkdir');
	await rename(page, '만든 폴더');
	await waitNames(LOCAL, '만든 폴더,속,a.txt');
	await menu(entry(LOCAL, 'a.txt'), '이름 바꾸기');
	await rename(page, 'b.txt');
	await waitNames(LOCAL, '만든 폴더,속,b.txt');
	await entry(LOCAL, 'b.txt').dblclick();
	await page.locator('.vssh-file-stage textarea').fill('로컬에서 고침');
	await page.keyboard.press('Control+s');
	await toast('저장했습니다: b.txt');
	assert.equal(readFileSync(`${local}/b.txt`, 'utf8'), '로컬에서 고침');
	await menu(entry(LOCAL, '속'), '삭제');
	assert.match(await modal.innerText(), /내 PC의 “속” 항목을 삭제할까요/);
	await modal.locator('button', { hasText: '삭제' }).last().click();
	await waitNames(LOCAL, '만든 폴더,b.txt');
	assert.deepEqual(Object.keys(readTree(local, '')), ['/b.txt']);
	assert.ok(readTree(remote, '')['/a.txt'], '원격 파일은 그대로다');
});

test('[T5-4] WSL·로컬 셸 탭의 파일은 브리지로 열고 저장한다', async t => {
	const { page, toast, tabs, local, sockets } = await openVssh(t, { bridge: true, prepare: async app => writeFileSync(`${app.local}/셸.txt`, '처음') });
	await page.locator('#vssh-tree .tree-row', { hasText: 'Local (' }).dblclick();
	await until(() => sockets[0]?.state === 'connected');
	await until(async () => await page.inputValue('#sftp-path') !== '');
	await page.fill('#sftp-path', local);
	await page.press('#sftp-path', 'Enter');
	await page.locator(`${REMOTE} .sftp-row`, { hasText: '셸.txt' }).dblclick();
	const editor = page.locator('.vssh-file-stage textarea');
	assert.equal(await editor.inputValue(), '처음');
	await editor.fill('고침');
	await editor.press('Control+s');
	await toast('저장했습니다: 셸.txt');
	assert.equal(readFileSync(`${local}/셸.txt`, 'utf8'), '고침');
	assert.equal(await tabs.count(), 2);
});

test('[T5-3] WSL·로컬 셸 탭의 파일을 브라우저로 내려받는다', async t => {
	const { page, menu, local, sockets } = await openVssh(t, { bridge: true, prepare: async app => writeFileSync(`${app.local}/셸.txt`, '내용') });
	await page.locator('#vssh-tree .tree-row', { hasText: 'Local (' }).dblclick();
	await until(() => sockets[0]?.state === 'connected');
	await until(async () => await page.inputValue('#sftp-path') !== '');
	await page.fill('#sftp-path', local);
	await page.press('#sftp-path', 'Enter');
	const download = page.waitForEvent('download');
	await menu(page.locator(`${REMOTE} .sftp-row`, { hasText: '셸.txt' }), '다운로드');
	const file = await download;
	assert.equal(file.suggestedFilename(), '셸.txt');
	assert.equal(readFileSync(await file.path(), 'utf8'), '내용');
});
