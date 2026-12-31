import assert from 'node:assert/strict';
import { readdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openApp, pull, until } from '../helpers/app.mjs';
import { PASSWORD } from '../helpers/server.mjs';

const NOTE = { name: '메모', format: 'text', content: '본문' };
const addNote = ({ api }) => api('POST', '/api/vsmm/notes', NOTE);
const width = async locator => Math.round((await locator.boundingBox()).width);
const height = async locator => Math.round((await locator.boundingBox()).height);

test('[C1-1][C1-2] 잠금 버튼을 누르면 로그인 화면이 나오고 암호로 다시 들어온다', async t => {
	const { page } = await openApp(t, { prepare: addNote });
	await page.locator('#vsmm-tree .tree-row', { hasText: '메모' }).waitFor();
	await page.click('#btn-lock');
	await page.locator('#auth-screen').waitFor();
	assert.equal(await page.locator('#app-shell').isVisible(), false);
	await page.fill('#auth-password', 'wrong-pass');
	await page.click('#auth-submit');
	await page.locator('#auth-error').waitFor();
	await page.reload();
	await page.locator('#auth-screen').waitFor();
	await page.fill('#auth-password', PASSWORD);
	await page.click('#auth-submit');
	await page.locator('#vsmm-tree .tree-row', { hasText: '메모' }).waitFor();
});

test('[C2-1] 사이드바와 하단 패널을 버튼과 단축키로 여닫는다', async t => {
	const { page, go } = await openApp(t);
	const sidebar = page.locator('#view-dbconn .sidebar');
	const panel = page.locator('#db-results-panel');
	await go('dbconn');
	assert.ok(await sidebar.isVisible());
	await page.click('.statusbar [data-layout-toggle="sidebar"]');
	await sidebar.waitFor({ state: 'hidden' });
	await page.locator('#db-profiles').evaluate(() => document.activeElement.blur());
	await page.keyboard.press('Control+b');
	await sidebar.waitFor();
	const shown = await panel.isVisible();
	await page.click('.statusbar [data-layout-toggle="panel"]');
	await panel.waitFor({ state: shown ? 'hidden' : 'visible' });
	await page.keyboard.press('Control+j');
	await panel.waitFor({ state: shown ? 'visible' : 'hidden' });
	await page.focus('#db-sql');
	await page.keyboard.press('Control+b');
	assert.ok(await sidebar.isVisible(), '입력 중에는 동작하지 않는다');
	await go('settings');
	assert.ok(await page.locator('.statusbar [data-layout-toggle="panel"]').isDisabled());
});

test('[C2-1] 모바일에서 서랍 메뉴를 여닫는다', async t => {
	const { page } = await openApp(t, { prepare: addNote, context: { viewport: { width: 390, height: 780 }, hasTouch: true } });
	const drawer = page.locator('#view-vsmm .sidebar');
	const opened = () => drawer.evaluate(element => element.classList.contains('drawer-open') && element.getBoundingClientRect().left >= 0);
	assert.equal(await opened(), false);
	await page.tap('#btn-drawer-toggle');
	await until(opened);
	await page.locator('#drawer-backdrop').click({ position: { x: 380, y: 400 } });
	await until(async () => !await opened());
	await page.tap('#btn-drawer-toggle');
	await until(opened);
	await page.locator('#vsmm-tree .tree-row').tap();
	await until(async () => !await opened(), '메모를 열면 닫힌다');
	await page.tap('.mobile-bottom-nav [data-tab="vssh"]');
	assert.equal(await page.textContent('#mobile-title'), 'VSsh');
});

test('[C2-2][C2-5] Esc는 메뉴, 대화상자 순으로 닫고 바깥을 눌러도 대화상자는 닫히지 않는다', async t => {
	const { page, go, modal } = await openApp(t);
	await go('dbconn');
	await page.click('#db-add-folder');
	await modal.waitFor();
	await page.mouse.click(5, 850);
	await page.mouse.click(1270, 400);
	assert.ok(await modal.isVisible());
	// 대화상자가 열린 채로 메뉴도 띄워 순서를 확인한다.
	await page.evaluate(() => { document.querySelector('#context-menu').hidden = false; });
	await page.keyboard.press('Escape');
	assert.deepEqual([await page.locator('#context-menu').isVisible(), await modal.isVisible()], [false, true]);
	await page.keyboard.press('Escape');
	await modal.waitFor({ state: 'hidden' });
});

test('[C2-2] 입력 중인 Delete·F2는 메모를 건드리지 않고, 단축키는 열린 메뉴에만 적용된다', async t => {
	const { page, go, api, modal } = await openApp(t, { prepare: addNote });
	await page.locator('#vsmm-tree .tree-row').click();
	const editor = page.locator('.vsmm-pane-stage textarea');
	await editor.click();
	await page.keyboard.press('Home');
	await page.keyboard.press('Delete');
	await page.keyboard.press('F2');
	assert.equal(await editor.inputValue(), '문');
	assert.deepEqual([await modal.isVisible(), await page.locator('.tree-inline-form').count()], [false, 0]);
	await go('settings');
	await page.keyboard.press('Delete');
	await page.keyboard.press('Control+d');
	await page.waitForTimeout(200);
	assert.equal(await modal.isVisible(), false);
	assert.equal((await api('GET', '/api/vsmm/tree')).data.notes.length, 1);
	await go('vsmm');
	await page.evaluate(() => document.activeElement.blur());
	await page.keyboard.press('Delete');
	await modal.waitFor();
	await page.click('#m-cancel');
	await page.keyboard.press('F2');
	await page.locator('.tree-inline-form input').waitFor();
	await page.keyboard.press('Escape');
	await page.keyboard.press('Control+d');
	await page.locator('#vsmm-tree .tree-row', { hasText: '메모 복사본' }).waitFor();
	await page.keyboard.press('Control+x');
	await page.locator('#vsmm-tree .tree-row.cut').waitFor();
});

test('[C2-3] 분할선을 끌면 크기가 바뀌어 유지되고, 더블클릭하면 돌아온다', async t => {
	const { page, go, open } = await openApp(t);
	await go('dbconn');
	const sidebar = page.locator('#view-dbconn .sidebar');
	const side = page.locator('#view-dbconn [data-sidebar-splitter]');
	const base = await width(sidebar);
	await pull(page, side, 80, 0);
	assert.equal(await width(sidebar), base + 80);
	await pull(page, side, -900, 0);
	assert.equal(await width(sidebar), 160, '최소 너비');
	const panel = page.locator('#db-results-panel');
	const bottom = page.locator('#db-panel-splitter');
	if (!await panel.isVisible()) await page.click('.statusbar [data-layout-toggle="panel"]');
	const before = await height(panel);
	await pull(page, bottom, 0, -70);
	assert.equal(await height(panel), before + 70);
	await open();
	assert.deepEqual([await width(sidebar), await height(panel)], [160, before + 70]);
	await side.dblclick();
	await bottom.dblclick();
	assert.deepEqual([await width(sidebar), await height(panel)], [264, 260]);
});

test('[C2-4][T3-3] 테마를 바꾸면 화면·터미널·메모 편집기에 적용되고 새로고침해도 유지된다', async t => {
	const { page, go, open } = await openApp(t, {
		ssh: true, context: { colorScheme: 'light' },
		prepare: ({ api }) => api('POST', '/api/vsmm/notes', { name: '노트', format: 'markdown', content: '본문' })
	});
	const look = () => page.evaluate(() => ({
		light: document.body.classList.contains('theme-light'),
		page: getComputedStyle(document.body).backgroundColor,
		editor: document.querySelector('.vsmm-blocknote-host .bn-container')?.dataset.colorScheme,
		terminal: getComputedStyle(document.querySelector('.xterm-viewport')).backgroundColor
	}));
	await page.locator('#vsmm-tree .tree-row').click();
	await page.locator('.vsmm-blocknote-host .bn-editor').waitFor();
	await go('vssh');
	await page.locator('#vssh-tree .tree-row', { hasText: '서버' }).dblclick();
	await page.locator('.xterm-viewport').waitFor();
	const light = await look();
	assert.deepEqual([light.light, light.editor], [true, 'light']);
	await page.click('#btn-theme');
	await until(async () => (await look()).editor === 'dark', '편집기 테마가 그대로다');
	const dark = await look();
	assert.equal(dark.light, false);
	assert.notEqual(dark.page, light.page);
	assert.notEqual(dark.terminal, light.terminal);
	await open();
	await page.locator('.xterm-viewport').waitFor();
	const reloaded = await look();
	assert.deepEqual([reloaded.light, reloaded.page, reloaded.terminal], [false, dark.page, dark.terminal]);
});

test('[C2-5] 취소·닫기는 아무것도 바꾸지 않고, 확인은 입력한 이름을 쓴다', async t => {
	const { page, go, api, modal } = await openApp(t);
	await go('dbconn');
	const folders = async () => (await api('GET', '/api/dbconn/profiles')).data.folders;
	for (const close of ['#m-cancel', '#modal-close']) {
		await page.click('#db-add-folder');
		await page.fill('#m-prompt-input', '버릴 이름');
		await page.click(close);
		await modal.waitFor({ state: 'hidden' });
	}
	assert.deepEqual(await folders(), []);
	await page.click('#db-add-folder');
	await page.fill('#m-prompt-input', '  사내  ');
	await page.keyboard.press('Enter');
	await until(async () => (await folders()).length === 1);
	assert.deepEqual(await folders(), ['사내']);
});

test('[C2-5] 대화상자를 머리글로 옮기고 더블클릭하면 가운데로 돌아온다', async t => {
	const { page, go, modal } = await openApp(t);
	await go('dbconn');
	await page.click('#db-add-folder');
	await modal.waitFor();
	await page.waitForTimeout(100);
	const before = await modal.boundingBox();
	await pull(page, page.locator('#modal-title'), 120, 60);
	const moved = await modal.boundingBox();
	assert.ok(Math.abs(moved.x - before.x - 120) <= 1 && Math.abs(moved.y - before.y - 60) <= 1, JSON.stringify([before, moved]));
	await page.locator('#modal-backdrop .modal-header').dblclick();
	assert.deepEqual(await modal.boundingBox(), before);
});

test('[C3-1] 설치할 수 있을 때만 설치 버튼이 보이고, 아니면 접속 환경에 맞는 안내를 보여준다', async t => {
	const { page, modal } = await openApp(t, { context: { viewport: { width: 390, height: 780 } } });
	const top = page.locator('#btn-pwa-install-top');
	assert.equal(await top.isVisible(), false);
	await page.click('.mobile-bottom-nav [data-tab="settings"]');
	assert.equal(await page.textContent('#btn-pwa-install'), 'PWA 앱 설치 방법 보기');
	await page.click('#btn-pwa-install');
	await modal.getByText('PC (Chrome / Edge)').waitFor();
	await page.click('#m-pwa-close');
	await page.evaluate(() => {
		const event = new Event('beforeinstallprompt', { cancelable: true });
		event.prompt = () => { window.prompted = true; };
		event.userChoice = Promise.resolve({ outcome: 'accepted' });
		window.dispatchEvent(event);
	});
	await top.waitFor();
	await top.click();
	await top.waitFor({ state: 'hidden' });
	assert.equal(await page.evaluate(() => window.prompted), true);
});

for (const [name, context, init, status, guide] of [
	['iOS Safari', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' }, () => {}, /홈 화면에 추가/, 'iPhone / iPad'],
	['HTTP 원격 접속', {}, () => Object.defineProperty(window, 'isSecureContext', { value: false }), /HTTP 원격 접속/, 'HTTP 원격 주소']
]) {
	test(`[C3-1] ${name}에 맞는 설치 안내를 보여준다`, async t => {
		const app = await openApp(t, { context });
		await app.context.addInitScript(init);
		await app.open();
		await app.go('settings');
		assert.match(await app.page.textContent('#settings-pwa-status'), status);
		await app.page.click('#btn-pwa-guide');
		await app.modal.getByText(guide).first().waitFor();
	});
}

test('[C4-1] 서버 정보를 보여주고 암호 변경 결과를 알린다', async t => {
	const { page, go, dir, port, toast, login } = await openApp(t);
	await go('settings');
	const info = page.locator('#settings-server-info');
	await info.getByText(join(dir, 'blob', 'vsmm')).waitFor();
	assert.match(await info.textContent(), new RegExp(`서비스 포트\\s*${port}|서비스 포트\\s*0`));
	await page.fill('#pw-current', 'wrong-pass');
	await page.fill('#pw-next', 'next-pass');
	await page.click('#change-pw-form button');
	await toast('암호');
	await login();
	assert.equal(await page.inputValue('#pw-next'), 'next-pass', '실패하면 입력을 남긴다');
	await page.fill('#pw-current', PASSWORD);
	await page.click('#change-pw-form button');
	await toast('마스터 암호를 변경하고');
	assert.equal(await page.inputValue('#pw-next'), '');
	await login('/api/auth/unlock', 'next-pass');
});

test('[C4-1][T2-5] 로컬 브리지 주소와 토큰을 확인한 뒤 저장하고, 토큰이 틀리면 알린다', async t => {
	const { page, go, bridge, toast, open } = await openApp(t, { bridge: 'unset' });
	const saved = () => page.evaluate(() => localStorage.getItem('htools.localBridge.token'));
	await go('settings');
	await page.fill('#settings-bridge-url', bridge.url);
	await page.fill('#settings-bridge-token', 'wrong');
	await page.click('#btn-bridge-save');
	await toast('연결 실패: 유효한 로컬 브리지 토큰이 필요합니다.');
	assert.equal(await saved(), null);
	await page.fill('#settings-bridge-token', bridge.token);
	await page.click('#btn-bridge-save');
	await toast('연결 성공');
	assert.equal(await saved(), bridge.token);
	await open();
	await go('settings');
	assert.match(await page.textContent('#settings-bridge-status'), new RegExp(bridge.url));
});

test('[C4-1] 터미널 마우스 허용을 바꾸면 유지된다', async t => {
	const { page, go, open } = await openApp(t);
	const input = page.locator('#settings-mouse-reporting');
	await go('settings');
	assert.equal(await input.isChecked(), false);
	await input.check();
	await open();
	await go('settings');
	assert.equal(await input.isChecked(), true);
});

test('[C4-2] SQL 파일을 고른 범위만 정리하고, 취소하면 지우지 않는다', async t => {
	const files = { 빈파일: ['', 0], 최근: ['select 1', 0], 열흘전: ['select 10', 10], 두달전: ['select 60', 60], 남길것: ['select 2', 1] };
	const { page, go, modal, api } = await openApp(t, {
		prepare: async ({ api }) => {
			for (const [title, [sql, days]] of Object.entries(files)) {
				await api('POST', '/api/dbconn/sql-files', { title, sql });
				const { files: saved, sqlDir } = (await api('GET', '/api/dbconn/sql-files')).data;
				const time = Date.now() / 1000 - days * 86_400;
				utimesSync(join(sqlDir, saved.find(file => file.title === title).fileName), time, time);
			}
		}
	});
	const titles = async () => (await api('GET', '/api/dbconn/sql-files')).data.files.map(file => file.title).sort();
	const clean = async (button, confirm = true) => {
		await page.click(button);
		await modal.waitFor();
		await page.click(confirm ? '#m-ok' : '#m-cancel');
		await modal.waitFor({ state: 'hidden' });
	};
	await go('settings');
	await page.locator('.sql-manage-row').nth(4).waitFor();
	const all = Object.keys(files).sort();
	await clean('#btn-sql-clean-all', false);
	assert.deepEqual(await titles(), all);
	const expectGone = async gone => { await until(async () => (await titles()).length === all.length - gone.length); assert.deepEqual(await titles(), all.filter(title => !gone.includes(title))); };
	await clean('#btn-sql-clean-empty');
	await expectGone(['빈파일']);
	await clean('#btn-sql-clean-30d');
	await expectGone(['빈파일', '두달전']);
	await clean('#btn-sql-clean-7d');
	await expectGone(['빈파일', '두달전', '열흘전']);
	assert.ok(await page.locator('#btn-sql-clean-selected').isDisabled());
	await page.locator('.sql-manage-row', { hasText: '최근' }).locator('input').check();
	await clean('#btn-sql-clean-selected');
	await expectGone(['빈파일', '두달전', '열흘전', '최근']);
	// 정리 응답을 받은 DBConn이 빈 SQL-1 탭을 만들기 전에 삭제 결과를 기록한다.
	const cleanupUrl = '**/api/dbconn/sql-files/cleanup';
	let remaining;
	await page.route(cleanupUrl, async route => {
		const response = await route.fetch();
		const { files, sqlDir } = (await api('GET', '/api/dbconn/sql-files')).data;
		remaining = { files, disk: readdirSync(sqlDir).filter(name => name.endsWith('.sql')) };
		await route.fulfill({ response });
	}, { times: 1 });
	const [response] = await Promise.all([page.waitForResponse(cleanupUrl), clean('#btn-sql-clean-all')]);
	assert.ok(response.ok());
	assert.deepEqual(remaining, { files: [], disk: [] });
});
