import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { bundleClientModule } from './client-module.mjs';

const STAGE = { left: 100, top: 50, width: 800, height: 500 };
const AUTO_SAVE_MS = 600;
const NOTES = [
	{ id: 'plain', uid: 'u-plain', name: '장보기.txt', format: 'text', content: '우유', rev: 'r1', mtimeMs: 1 },
	{ id: 'todo', uid: 'u-todo', name: '할 일.txt', format: 'text', content: '청소', rev: 'r1', mtimeMs: 1 },
	{ id: 'rich', uid: 'u-rich', name: '회의록', format: 'markdown', extension: '.vsmm', content: 'BN:안건', markdown: '# 안건', rev: 'r1', mtimeMs: 1 }
];
const FIRST = [24, 20, 496, 360];
const SECOND = [50, 46, 496, 360];
const FULL = [0, 0, STAGE.width, STAGE.height];

let browser;
let bundle;
let html;
before(async () => {
	browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
	bundle = await bundleClientModule('../../tests/browser/vsmm-floating-windows.entry.ts');
	const css = await bundleClientModule('styles/index.css');
	// 창이 움직이는 영역과 작업 표시줄의 위치를 고정해 좌표를 그대로 비교한다.
	const layout = `
		#vsmm-windows-stage { position: fixed; left: ${STAGE.left}px; top: ${STAGE.top}px; width: ${STAGE.width}px; height: ${STAGE.height}px; }
		#vsmm-window-dock { position: fixed; left: ${STAGE.left}px; top: 600px; width: ${STAGE.width}px; }`;
	html = (await readFile(new URL('../../public/index.html', import.meta.url), 'utf8'))
		.replace(/<script[\s\S]*?<\/script>|<link[^>]*>/g, '')
		.replace('</head>', () => `<style>${css}${layout}</style></head>`);
});
after(() => browser?.close());

/** 모의 API와 모의 BlockNote 편집기가 연결된 새 페이지에 메모 화면을 띄운다. */
async function openApp(t, { richEditor = true } = {}) {
	const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
	const page = await context.newPage();
	const notes = new Map(structuredClone(NOTES).map(note => [note.id, note]));
	const server = { notes, saveError: false, saveGate: null, loadError: false, savedOrder: [] };
	const calls = [];
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	t.after(async () => {
		await context.close();
		assert.deepEqual(errors, []);
	});

	const respond = async (method, path, params, body) => {
		if (path === '/api/vsmm/tree') return { notes: [...notes.values()], favorites: [] };
		if (path === '/api/vsmm/note' && method === 'GET') return server.loadError ? null : notes.get(params.get('id'));
		if (path === '/api/vsmm/note') {
			await server.saveGate;
			if (server.saveError) return null;
			server.savedOrder.push(body.content);
			const note = notes.get(body.id);
			Object.assign(note, { content: body.content ?? note.content, rev: `${note.rev}+`, mtimeMs: note.mtimeMs + 1 });
			return { rev: note.rev, mtimeMs: note.mtimeMs };
		}
		if (path === '/api/vsmm/notes/rename') {
			const note = notes.get(body.id);
			notes.delete(body.id);
			const renamed = { ...note, id: `${body.id}-2`, name: body.newName ?? note.name, format: body.format };
			notes.set(renamed.id, renamed);
			return { id: renamed.id };
		}
		return {};
	};
	await page.route('http://localhost/**', async route => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
		if (url.pathname === '/app.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
		if (!url.pathname.startsWith('/api/')) return route.fulfill({ status: 404 });
		const body = request.postDataJSON();
		calls.push([`${request.method()} ${decodeURIComponent(url.pathname + url.search)}`, ...(body ? [body] : [])]);
		const json = await respond(request.method(), url.pathname, url.searchParams, body);
		return route.fulfill(json ? { json } : { status: 500, json: { error: '저장 실패' } });
	});
	await page.addInitScript(rich => {
		window.pending = 0;
		const { fetch } = window;
		window.fetch = (...args) => {
			window.pending += 1;
			return fetch(...args).finally(() => { window.pending -= 1; });
		};
		window.editorLog = [];
		window.editors = [];
		window.opened = [];
		window.open = (...args) => { window.opened.push(args); };
		if (!rich) return;
		window.HtoolsBlockNote = {
			mount(host, options, light) {
				const input = document.createElement('textarea');
				input.className = 'fake-editor';
				input.addEventListener('input', () => options.onChange());
				host.append(input);
				window.editorLog.push(['mount', light]);
				window.editors.push(options);
				return {
					loadNote(note) { window.editorLog.push(['load', note]); input.value = note.content; },
					getSerializedContent: () => input.value,
					insertLink: (...args) => window.editorLog.push(['link', ...args]),
					setTheme() {},
					destroy: () => window.editorLog.push(['destroy', host.isConnected])
				};
			}
		};
	}, richEditor);
	await page.goto('http://localhost/');
	await page.evaluate(async () => {
		window.app = await import('/app.js');
		document.querySelector('#app-shell').hidden = false;
		window.app.setTabSwitchHandlers({ leaveDbconn() {}, enterVssh() {}, enterSettings() {} });
		window.app.wireVsmmEvents();
		await window.app.loadVsmmTree();
	});
	calls.length = 0;

	// 이어지는 API 호출까지 끝나도록, 요청이 없는 상태가 잠시 유지될 때까지 기다린다.
	const settle = () => page.evaluate(async () => {
		for (let idle = 0; idle < 4; idle = window.pending ? 0 : idle + 1) await new Promise(resolve => setTimeout(resolve, 10));
	});
	const win = name => page.locator('.vsmm-float-win').filter({ has: page.locator('.vsmm-float-title').getByText(name, { exact: true }) });
	const header = name => win(name).locator('.vsmm-float-title-wrap');
	const app = {
		page, server, win, header, settle,
		open: async (id, opts) => {
			await page.evaluate(async args => { await window.app.openVsmmFloatingWindow(...args); }, [id, opts]);
			await settle();
		},
		press: async (name, title) => { await win(name).getByTitle(title, { exact: true }).click(); await settle(); },
		editor: name => win(name).locator('textarea'),
		/** 화면의 창을 만든 순서대로 "제목 {형식} 상태" => [왼쪽, 위, 너비, 높이]로 적는다. 좌표는 창 영역 기준이다. */
		windows: () => page.evaluate(stage => Object.fromEntries([...document.querySelectorAll('.vsmm-float-win')].map(el => {
			const box = el.getBoundingClientRect();
			const shown = selector => el.querySelector(selector).getClientRects().length > 0;
			const flags = ['focused', 'minimized', 'maximized'].filter(name => el.classList.contains(name));
			if (shown('.vsmm-float-dirty')) flags.push('dirty');
			return [
				[el.querySelector('.vsmm-float-title').textContent, `{${el.querySelector('.format-badge').textContent}}`, ...flags].join(' '),
				box.width ? [box.left - stage.left, box.top - stage.top, box.width, box.height] : null
			];
		})), STAGE),
		/** 겹친 창을 아래에서 위 순서로 적는다. */
		stack: () => page.evaluate(() => [...document.querySelectorAll('.vsmm-float-win:not(.minimized)')]
			.sort((a, b) => a.style.zIndex - b.style.zIndex)
			.map(el => el.querySelector('.vsmm-float-title').textContent)),
		dock: () => page.locator('.vsmm-dock-item').evaluateAll(els => els.map(el => [
			...[...el.children].filter(child => child.tagName !== 'BUTTON').map(child => child.textContent),
			...[...el.classList].slice(1)
		].join(' '))),
		tabs: () => page.locator('#vsmm-panes-root .term-tab').allTextContents(),
		rect: async name => { const box = await win(name).boundingBox(); return [box.x - STAGE.left, box.y - STAGE.top, box.width, box.height]; },
		/** 요소 위의 한 점을 눌러 (dx, dy)만큼 끈다. at을 생략하면 가운데를 누른다. */
		drag: async (locator, dx, dy, { at, release = true, button = 'left' } = {}) => {
			const box = await locator.boundingBox();
			const x = box.x + (at?.x ?? box.width / 2);
			const y = box.y + (at?.y ?? box.height / 2);
			await page.mouse.move(x, y);
			await page.mouse.down({ button });
			await page.mouse.move(x + dx, y + dy, { steps: 4 });
			if (release) await page.mouse.up({ button });
		},
		menu: () => page.locator('#context-menu:not([hidden]) > *').evaluateAll(els => els.map(el => (el.tagName === 'HR' ? '-' : el.textContent))),
		choose: async label => { await page.locator('#context-menu button').getByText(label, { exact: true }).click(); await settle(); },
		rightClick: name => header(name).click({ button: 'right' }),
		takeCalls: () => calls.splice(0),
		takeEditorLog: () => page.evaluate(() => window.editorLog.splice(0)),
		wait: ms => page.waitForTimeout(ms),
		toast: () => page.locator('#toast:not([hidden])').allTextContents()
	};
	return app;
}

/** 저장 요청을 붙잡아 두고, 놓아 주는 함수를 돌려준다. */
function holdSaves(server) {
	let release;
	server.saveGate = new Promise(resolve => { release = resolve; });
	return release;
}

const put = (id, content) => ['PUT /api/vsmm/note', { id, content, force: true }];
const get = id => [`GET /api/vsmm/note?id=${id}`];
const loaded = (id, name, content) => ['load', { id, name, extension: '.vsmm', content }];

test('트리에서 메모를 더블클릭하면 제목과 본문이 있는 창이 열린다', async t => {
	const app = await openApp(t);
	assert.equal(await app.page.locator('#vsmm-windows-layer').isVisible(), false);
	await app.page.locator('#vsmm-tree .tree-row').filter({ hasText: '장보기' }).locator('.tree-name').dblclick();
	await app.settle();
	assert.deepEqual(app.takeCalls(), [get('plain')]);
	assert.deepEqual(await app.windows(), { '장보기.txt {TXT} focused': FIRST });
	assert.equal(await app.editor('장보기.txt').inputValue(), '우유');
	assert.equal(await app.editor('장보기.txt').getAttribute('placeholder'), '여기에 내용을 작성하세요…');
	assert.equal(await app.page.getByRole('dialog', { name: '장보기.txt 메모 창' }).count(), 1);
	assert.deepEqual(await app.dock(), ['TXT 장보기.txt active']);

	const buttons = name => app.win(name).locator('button').evaluateAll(els => els
		.filter(el => !el.hidden).map(el => `${el.title}/${el.getAttribute('aria-label')}`));
	const common = ['저장 (Ctrl+S)/저장', '메인 편집기로 전환/메인 편집기로 전환', '최소화/최소화', '최대화/최대화', '닫기/닫기'];
	assert.deepEqual(await buttons('장보기.txt'), common);

	await app.open('rich');
	assert.deepEqual(await buttons('회의록'), ['노트 링크 삽입/노트 링크 삽입', ...common]);
	assert.deepEqual(await app.windows(), { '장보기.txt {TXT}': FIRST, '회의록 {MD} focused': SECOND });
	assert.deepEqual(await app.takeEditorLog(), [['mount', false], loaded('rich', '회의록', 'BN:안건')]);
	assert.equal(await app.editor('회의록').inputValue(), 'BN:안건');
});

test('이미 열린 메모는 새로 만들지 않고 복원해 앞으로 가져온다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	await app.open('todo');
	await app.press('장보기.txt', '최소화');
	app.takeCalls();
	await app.open('plain');
	assert.deepEqual(app.takeCalls(), []);
	assert.deepEqual(await app.windows(), { '장보기.txt {TXT} focused': FIRST, '할 일.txt {TXT}': SECOND });
	assert.deepEqual(await app.stack(), ['할 일.txt', '장보기.txt']);
	await app.page.evaluate(() => window.app.openVsmmNote('todo'));
	assert.deepEqual(await app.stack(), ['장보기.txt', '할 일.txt']);
	assert.deepEqual(await app.tabs(), []);
});

test('탭으로 열린 메모는 저장하고 탭을 닫은 뒤 창으로 옮긴다', async t => {
	const app = await openApp(t);
	await app.page.evaluate(() => window.app.openVsmmNote('plain'));
	await app.page.locator('#vsmm-panes-root textarea').fill('우유, 빵');
	app.takeCalls();
	await app.open('plain');
	assert.deepEqual(app.takeCalls(), [put('plain', '우유, 빵'), get('plain')]);
	assert.deepEqual(await app.tabs(), []);
	assert.equal(await app.editor('장보기.txt').inputValue(), '우유, 빵');
});

test('다른 화면에서 열면 메모 화면으로 전환하고, 지정한 위치와 최대화 상태를 따른다', async t => {
	const app = await openApp(t);
	await app.page.evaluate(() => window.app.switchTab('settings'));
	await app.open('plain', { rect: { left: 700, top: -30, width: 320, height: 240 } });
	assert.equal(await app.page.locator('#view-vsmm').isVisible(), true);
	assert.deepEqual(await app.windows(), { '장보기.txt {TXT} focused': [476, 4, 320, 240] });
	await app.open('todo', { rect: { left: 30, top: 40, width: 300, height: 220 }, maximized: true });
	assert.deepEqual(await app.rect('할 일.txt'), FULL);
	await app.press('할 일.txt', '이전 크기로 복원');
	assert.deepEqual(await app.rect('할 일.txt'), [30, 40, 300, 220]);
	assert.equal(await app.page.evaluate(() => window.app.openVsmmFloatingWindow('')), undefined);
});

test('머리글을 끌면 창 영역 안에서만 움직인다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	const title = app.header('장보기.txt');
	await app.drag(title, 60, 40);
	assert.deepEqual(await app.rect('장보기.txt'), [84, 60, 496, 360]);
	await app.page.mouse.move(500, 500);
	assert.deepEqual(await app.rect('장보기.txt'), [84, 60, 496, 360], '버튼을 놓으면 따라오지 않는다');
	await app.drag(title, 700, 500);
	assert.deepEqual(await app.rect('장보기.txt'), [300, 136, 496, 360]);
	await app.drag(title, -900, -600);
	assert.deepEqual(await app.rect('장보기.txt'), [4, 4, 496, 360]);
	await app.drag(title, 50, 50, { button: 'right' });
	assert.deepEqual(await app.rect('장보기.txt'), [4, 4, 496, 360], '왼쪽 버튼으로만 끈다');
	await app.drag(app.win('장보기.txt').getByTitle('저장 (Ctrl+S)'), 50, 50);
	assert.deepEqual(await app.rect('장보기.txt'), [4, 4, 496, 360], '버튼에서는 끌리지 않는다');
});

test('최대화한 창을 끌면 6px부터 커서 아래에서 원래 크기로 돌아온다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	await app.press('장보기.txt', '최대화');
	const title = app.header('장보기.txt');
	await app.drag(title, 3, 3, { at: { x: 300, y: 10 }, release: false });
	assert.deepEqual(await app.rect('장보기.txt'), FULL);
	// 창 영역 기준 (320, 30): 너비의 절반과 머리글 16px만큼 왼쪽 위로 놓인다.
	await app.page.mouse.move(STAGE.left + 320, STAGE.top + 30);
	assert.deepEqual(await app.windows(), { '장보기.txt {TXT} focused': [72, 14, 496, 360] });
	await app.page.mouse.move(STAGE.left + 340, STAGE.top + 50);
	await app.page.mouse.up();
	assert.deepEqual(await app.rect('장보기.txt'), [92, 34, 496, 360]);
	assert.equal(await app.win('장보기.txt').getByTitle('최대화', { exact: true }).count(), 1);
});

test('여덟 방향 손잡이로 크기를 바꾸고 최소 크기와 경계를 지킨다', async t => {
	const app = await openApp(t);
	const start = { left: 200, top: 100, width: 400, height: 300 };
	await app.open('plain', { rect: start });
	const resize = async (dir, dx, dy) => {
		const handle = app.win('장보기.txt').locator(`[data-dir="${dir}"]`);
		await app.drag(handle, dx, dy);
		const result = await app.rect('장보기.txt');
		await app.page.evaluate(() => window.app.closeAllVsmmFloatingWindows());
		await app.open('plain', { rect: start });
		return result;
	};
	assert.deepEqual(await resize('e', 50, 50), [200, 100, 450, 300]);
	assert.deepEqual(await resize('s', 50, 50), [200, 100, 400, 350]);
	assert.deepEqual(await resize('w', 50, 50), [250, 100, 350, 300]);
	assert.deepEqual(await resize('n', 50, 50), [200, 150, 400, 250]);
	assert.deepEqual(await resize('se', 30, 20), [200, 100, 430, 320]);
	assert.deepEqual(await resize('sw', -30, 20), [170, 100, 430, 320]);
	assert.deepEqual(await resize('ne', 30, -20), [200, 80, 430, 320]);
	assert.deepEqual(await resize('nw', -30, -20), [170, 80, 430, 320]);
	assert.deepEqual(await resize('se', 600, 600), [200, 100, 596, 396]);
	assert.deepEqual(await resize('nw', -600, -600), [4, 4, 596, 396]);
	assert.deepEqual(await resize('se', -600, -600), [200, 100, 280, 200]);
	assert.deepEqual(await resize('nw', 600, 600), [320, 200, 280, 200]);
});

test('창 영역이 줄어들면 창을 안쪽으로 옮긴다', async t => {
	const app = await openApp(t);
	await app.open('plain', { rect: { left: 390, top: 180, width: 400, height: 300 } });
	await app.page.addStyleTag({ content: '#vsmm-windows-stage { width: 500px !important; height: 280px !important; }' });
	await app.page.evaluate(() => window.dispatchEvent(new Event('resize')));
	assert.deepEqual(await app.rect('장보기.txt'), [96, 4, 400, 272]);
});

test('최대화는 버튼과 머리글 더블클릭으로 켜고 끄며 최소화 뒤에도 유지한다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	await app.press('장보기.txt', '최대화');
	assert.deepEqual(await app.windows(), { '장보기.txt {TXT} focused maximized': FULL });
	assert.equal(await app.win('장보기.txt').getByLabel('이전 크기로 복원').count(), 1);
	assert.equal(await app.win('장보기.txt').locator('[data-dir="se"]').isVisible(), false);
	await app.press('장보기.txt', '최소화');
	assert.deepEqual(await app.windows(), { '장보기.txt {TXT} minimized maximized': null });
	assert.deepEqual(await app.dock(), ['TXT 장보기.txt minimized']);
	await app.page.locator('.vsmm-dock-item').click();
	assert.deepEqual(await app.windows(), { '장보기.txt {TXT} focused maximized': FULL });
	await app.header('장보기.txt').dblclick();
	assert.deepEqual(await app.windows(), { '장보기.txt {TXT} focused': FIRST });
	await app.header('장보기.txt').dblclick();
	assert.deepEqual(await app.rect('장보기.txt'), FULL);
	await app.win('장보기.txt').getByTitle('저장 (Ctrl+S)').dblclick();
	assert.deepEqual(await app.rect('장보기.txt'), FULL, '버튼 더블클릭은 크기를 바꾸지 않는다');
});

test('누른 창이 앞으로 오고, 최소화하거나 닫으면 다음 창으로 포커스가 옮겨간다', async t => {
	const app = await openApp(t);
	for (const id of ['plain', 'todo', 'rich']) await app.open(id);
	assert.deepEqual(await app.stack(), ['장보기.txt', '할 일.txt', '회의록']);
	await app.win('장보기.txt').locator('textarea').click({ position: { x: 5, y: 100 } });
	assert.deepEqual(await app.stack(), ['할 일.txt', '회의록', '장보기.txt']);
	assert.deepEqual(await app.dock(), ['TXT 장보기.txt active', 'TXT 할 일.txt', 'MD 회의록']);
	await app.press('장보기.txt', '최소화');
	assert.deepEqual(await app.dock(), ['TXT 장보기.txt minimized', 'TXT 할 일.txt', 'MD 회의록 active']);
	await app.press('회의록', '닫기');
	assert.deepEqual(Object.keys(await app.windows()), ['장보기.txt {TXT} minimized', '할 일.txt {TXT} focused']);
	await app.open('plain');
	await app.drag(app.win('할 일.txt').locator('[data-dir="se"]'), 10, 0);
	assert.deepEqual(await app.stack(), ['장보기.txt', '할 일.txt']);
	for (const name of ['할 일.txt', '장보기.txt']) await app.press(name, '닫기');
	assert.deepEqual(await app.windows(), {});
	assert.deepEqual(await app.dock(), []);
	assert.equal(await app.page.locator('#vsmm-windows-layer').isVisible(), false);
});

test('편집하면 변경 표시가 켜지고 입력이 멈춘 뒤 한 번 조용히 저장한다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	await app.open('rich');
	app.takeCalls();
	await app.editor('회의록').fill('BN:안건 1');
	await app.editor('회의록').fill('BN:안건 2');
	assert.ok(Object.keys(await app.windows()).includes('회의록 {MD} focused dirty'));
	assert.deepEqual(await app.dock(), ['TXT 장보기.txt', 'MD 회의록 ● active']);
	assert.equal(await app.win('회의록').locator('.vsmm-fw-save').evaluate(el => el.classList.contains('dirty')), true);
	assert.deepEqual(app.takeCalls(), []);
	await app.wait(AUTO_SAVE_MS + 100);
	await app.settle();
	assert.deepEqual(app.takeCalls(), [put('rich', 'BN:안건 2')]);
	assert.deepEqual(await app.toast(), []);
	assert.deepEqual(await app.dock(), ['TXT 장보기.txt', 'MD 회의록 active']);
	assert.equal(await app.win('회의록').locator('.vsmm-fw-save').evaluate(el => el.classList.contains('dirty')), false);

	await app.editor('장보기.txt').evaluate(el => { el.value = '두부'; el.dispatchEvent(new Event('input')); });
	assert.deepEqual(await app.dock(), ['TXT 장보기.txt ●', 'MD 회의록 active']);
	await app.wait(AUTO_SAVE_MS + 100);
	await app.settle();
	assert.deepEqual(app.takeCalls(), [put('plain', '두부')]);
});

test('저장 버튼과 단축키는 바로 저장하고 자동 저장을 취소한다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	app.takeCalls();
	await app.editor('장보기.txt').fill('두부');
	await app.press('장보기.txt', '저장 (Ctrl+S)');
	assert.deepEqual(app.takeCalls(), [put('plain', '두부')]);
	assert.deepEqual(await app.toast(), ['“장보기.txt” 저장 완료']);
	// 창에서 처리한 단축키는 브라우저와 앱의 다른 단축키로 이어지지 않는다.
	await app.page.evaluate(() => document.addEventListener('keydown', e => { (window.keys ??= []).push(e.key); }));
	for (const [key, text] of [['Control+s', '콩'], ['Meta+S', '팥']]) {
		await app.editor('장보기.txt').fill(text);
		await app.editor('장보기.txt').press(key);
		await app.settle();
		assert.deepEqual(app.takeCalls(), [put('plain', text)]);
	}
	assert.deepEqual(await app.page.evaluate(() => window.keys), ['Control', 'Meta']);
	await app.wait(AUTO_SAVE_MS + 100);
	assert.deepEqual(app.takeCalls(), []);

	await app.open('rich');
	app.takeCalls();
	await app.page.evaluate(() => window.editors[0].onSave());
	await app.settle();
	assert.deepEqual(app.takeCalls(), [put('rich', 'BN:안건')]);
	assert.deepEqual(await app.toast(), ['“회의록” 저장 완료']);
});

test('저장에 실패하면 변경 표시를 남긴다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	app.server.saveError = true;
	await app.page.evaluate(() => window.addEventListener('unhandledrejection', e => e.preventDefault()));
	await app.editor('장보기.txt').fill('두부');
	await app.editor('장보기.txt').press('Control+s');
	await app.settle();
	assert.deepEqual(await app.dock(), ['TXT 장보기.txt ● active']);
	assert.deepEqual(await app.toast(), []);
});

test('변경이 있는 창을 닫으면 묻지 않고 저장한 뒤 편집기를 정리한다', async t => {
	const app = await openApp(t);
	await app.open('rich');
	app.takeCalls();
	await app.takeEditorLog();
	let release;
	app.server.saveGate = new Promise(resolve => { release = resolve; });
	await app.editor('회의록').fill('BN:수정');
	await app.win('회의록').getByTitle('닫기').click();
	await app.wait(50);
	assert.equal(await app.page.locator('#modal-backdrop').isVisible(), false);
	assert.deepEqual(app.takeCalls(), [put('rich', 'BN:수정')]);
	assert.equal(await app.win('회의록').count(), 1, '저장이 끝날 때까지 창을 남긴다');
	assert.deepEqual(await app.takeEditorLog(), []);
	release();
	await app.settle();
	assert.deepEqual(await app.windows(), {});
	assert.deepEqual(await app.takeEditorLog(), [['destroy', true]]);
	assert.deepEqual(await app.toast(), []);
	await app.page.evaluate(() => window.editors[0].onChange());
	await app.wait(AUTO_SAVE_MS + 100);
	assert.deepEqual(app.takeCalls(), [], '닫은 뒤에는 저장하지 않는다');

	await app.open('plain');
	app.takeCalls();
	await app.press('장보기.txt', '닫기');
	assert.deepEqual(app.takeCalls(), [], '변경이 없으면 저장하지 않는다');
	await app.open('plain');
	await app.editor('장보기.txt').fill('버릴 내용');
	app.takeCalls();
	await app.page.evaluate(() => window.app.closeAllVsmmFloatingWindows());
	await app.wait(AUTO_SAVE_MS + 100);
	assert.deepEqual(app.takeCalls(), [], '로그아웃할 때처럼 모두 닫으면 자동 저장도 취소한다');
	assert.deepEqual(await app.windows(), {});
});

test('이름을 바꾸면 저장한 뒤 제목과 본문을 새 메모로 바꾼다', async t => {
	const app = await openApp(t);
	await app.open('rich');
	await app.editor('회의록').fill('BN:수정');
	app.takeCalls();
	await app.takeEditorLog();
	await app.page.evaluate(() => window.editors[0].onFocusRename());
	const input = app.page.locator('.tree-inline-form input');
	await input.fill('주간 회의');
	await input.press('Enter');
	await app.settle();
	assert.deepEqual(app.takeCalls(), [
		put('rich', 'BN:수정'),
		['POST /api/vsmm/notes/rename', { id: 'rich', newName: '주간 회의', format: 'markdown' }],
		['GET /api/vsmm/tree?by=name&direction=asc'],
		get('rich-2')
	]);
	assert.deepEqual(await app.windows(), { '주간 회의 {MD} focused': FIRST });
	assert.deepEqual(await app.takeEditorLog(), [loaded('rich-2', '주간 회의', 'BN:수정')]);
	assert.deepEqual(await app.dock(), ['MD 주간 회의 active']);
	assert.equal(await app.win('주간 회의').getAttribute('aria-label'), '주간 회의 메모 창');
	await app.press('주간 회의', '저장 (Ctrl+S)');
	assert.deepEqual(app.takeCalls(), [put('rich-2', 'BN:수정')]);
});

test('형식을 바꾸면 같은 자리와 상태로 편집기를 다시 만든다', async t => {
	const app = await openApp(t);
	await app.open('rich', { rect: { left: 40, top: 50, width: 300, height: 220 } });
	await app.press('회의록', '최소화');
	await app.takeEditorLog();
	await app.page.locator('#vsmm-tree .tree-row').filter({ hasText: '회의록' }).click({ button: 'right' });
	await app.choose('텍스트 노트(.txt)로 변환');
	assert.deepEqual(await app.takeEditorLog(), [['destroy', true]]);
	assert.deepEqual(await app.windows(), { '회의록 {TXT} minimized': null });
	await app.page.locator('.vsmm-dock-item').click();
	assert.deepEqual(await app.windows(), { '회의록 {TXT} focused': [40, 50, 300, 220] });
	assert.equal(await app.win('회의록').getByTitle('노트 링크 삽입').isVisible(), false);
});

test('밖에서 저장한 내용은 변경이 없는 창에만 반영한다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	await app.open('rich');
	await app.takeEditorLog();
	const sync = (id, content) => app.page.evaluate(args => window.app.syncVsmmFloatingWindowAfterExternalSave(...args), [id, 'r9', 9, content]);
	await sync('plain', '밖에서 저장');
	await sync('rich', 'BN:밖');
	assert.equal(await app.editor('장보기.txt').inputValue(), '밖에서 저장');
	assert.deepEqual(await app.takeEditorLog(), [loaded('rich', '회의록', 'BN:밖')]);
	await app.editor('장보기.txt').fill('편집 중');
	await sync('plain', '또 저장');
	assert.equal(await app.editor('장보기.txt').inputValue(), '편집 중');

	Object.assign(app.server.notes.get('plain'), { name: '새 이름.txt', content: '서버 내용' });
	await app.page.evaluate(() => window.app.reloadVsmmNote('plain'));
	assert.equal(await app.editor('새 이름.txt').inputValue(), '서버 내용');
	assert.equal(await app.win('새 이름.txt').getAttribute('aria-label'), '새 이름.txt 메모 창');
	assert.deepEqual(Object.keys(await app.windows()), ['새 이름.txt {TXT}', '회의록 {MD} focused']);
});

test('머리글을 우클릭하면 창 메뉴가 열린다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	await app.open('todo');
	const items = max => ['메인 패널로 붙이기', '오른쪽 분단으로 붙이기', '-', '최소화', max, '-', '닫기'];
	await app.rightClick('할 일.txt');
	assert.deepEqual(await app.menu(), items('최대화'));
	await app.choose('최대화');
	assert.deepEqual(await app.rect('할 일.txt'), FULL);
	await app.rightClick('할 일.txt');
	assert.deepEqual(await app.menu(), items('이전 크기로 복원'));
	await app.choose('이전 크기로 복원');
	assert.deepEqual(await app.rect('할 일.txt'), SECOND);
	await app.rightClick('할 일.txt');
	await app.choose('최소화');
	assert.deepEqual(await app.dock(), ['TXT 장보기.txt active', 'TXT 할 일.txt minimized']);
	await app.page.locator('.vsmm-dock-item').last().click();

	await app.editor('할 일.txt').fill('빨래');
	app.takeCalls();
	await app.rightClick('할 일.txt');
	await app.choose('메인 패널로 붙이기');
	assert.deepEqual(app.takeCalls(), [put('todo', '빨래'), get('todo')]);
	assert.equal((await app.tabs()).length, 1);
	await app.rightClick('장보기.txt');
	await app.choose('오른쪽 분단으로 붙이기');
	assert.deepEqual(app.takeCalls(), [get('plain')]);
	assert.equal(await app.page.locator('#vsmm-panes-root .tab-strip').count(), 2);
	assert.deepEqual(await app.windows(), {});
	await app.open('plain');
	await app.rightClick('장보기.txt');
	await app.choose('닫기');
	assert.deepEqual(await app.windows(), {});
});

test('메인 편집기로 전환 버튼은 저장하고 탭으로 연다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	await app.editor('장보기.txt').fill('두부');
	app.takeCalls();
	await app.press('장보기.txt', '메인 편집기로 전환');
	assert.deepEqual(app.takeCalls(), [put('plain', '두부'), get('plain')]);
	assert.deepEqual(await app.windows(), {});
	assert.equal(await app.page.locator('#vsmm-panes-root textarea').inputValue(), '두부');
});

test('편집기의 링크 요청을 처리한다', async t => {
	const app = await openApp(t);
	await app.open('rich');
	await app.takeEditorLog();
	const pick = async () => {
		await app.page.locator('#m-link-list .tree-row').filter({ hasText: '장보기' }).click();
		assert.deepEqual(await app.takeEditorLog(), [['link', '#vsmm-note/u-plain', '장보기.txt']]);
	};
	await app.press('회의록', '노트 링크 삽입');
	await pick();
	await app.page.evaluate(() => window.editors[0].onPickNoteLink());
	await pick();
	await app.page.evaluate(() => window.editors[0].onOpenExternal('https://example.test/'));
	assert.deepEqual(await app.page.evaluate(() => window.opened), [['https://example.test/', '_blank', 'noopener,noreferrer']]);
	await app.page.evaluate(() => window.editors[0].onOpenNoteLink('u-todo'));
	await app.settle();
	assert.deepEqual(await app.stack(), ['회의록', '할 일.txt']);
	await app.page.evaluate(() => window.editors[0].onOpenNoteLink('없음'));
	assert.deepEqual(await app.toast(), ['연결된 메모를 찾을 수 없습니다.']);
});

test('편집기에서 미리 알림을 저장하면 바뀐 본문부터 저장한다', async t => {
	const app = await openApp(t);
	await app.open('rich');
	await app.editor('회의록').fill('BN:알림');
	app.takeCalls();
	await app.page.evaluate(() => window.editors[0].reminder.save('n1', 1000));
	await app.settle();
	assert.deepEqual(app.takeCalls().slice(0, 2), [
		put('rich', 'BN:알림'),
		['PUT /api/vsmm/reminders', { uid: 'u-rich', reminderId: 'n1', dueAt: 1000 }]
	]);
});

test('블록 편집기가 없으면 Markdown을 입력란에서 편집한다', async t => {
	const app = await openApp(t, { richEditor: false });
	await app.open('rich');
	assert.equal(await app.editor('회의록').inputValue(), '# 안건');
	app.takeCalls();
	await app.editor('회의록').fill('# 수정');
	await app.editor('회의록').press('Control+s');
	await app.settle();
	assert.deepEqual(app.takeCalls(), [['PUT /api/vsmm/note', { id: 'rich', markdown: '# 수정', force: true }]]);
});

test('저장에 실패하면 창을 닫지 않고 알리며, 다시 저장되면 닫는다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	const notice = ['“장보기.txt” 메모를 저장하지 못해 닫지 않았습니다. 저장 실패'];
	const attempts = {
		'닫기 버튼': () => app.press('장보기.txt', '닫기'),
		'작업 표시줄': async () => { await app.page.locator('.vsmm-dock-close').click(); await app.settle(); },
		'메인 편집기로 전환': () => app.press('장보기.txt', '메인 편집기로 전환'),
		'메인 패널로 붙이기': async () => { await app.rightClick('장보기.txt'); await app.choose('메인 패널로 붙이기'); },
		'오른쪽 분단으로 붙이기': async () => { await app.rightClick('장보기.txt'); await app.choose('오른쪽 분단으로 붙이기'); }
	};
	app.server.saveError = true;
	for (const [name, attempt] of Object.entries(attempts)) {
		await app.editor('장보기.txt').fill(name);
		app.takeCalls();
		await app.page.evaluate(() => { document.querySelector('#toast').hidden = true; });
		await attempt();
		assert.deepEqual(app.takeCalls(), [put('plain', name)], name);
		assert.deepEqual(Object.keys(await app.windows()), ['장보기.txt {TXT} focused dirty'], name);
		assert.equal(await app.editor('장보기.txt').inputValue(), name);
		assert.deepEqual(await app.tabs(), [], name);
		assert.deepEqual(await app.toast(), notice, name);
	}
	app.server.saveError = false;
	await app.press('장보기.txt', '닫기');
	assert.deepEqual(await app.windows(), {});
	assert.equal(app.server.notes.get('plain').content, '오른쪽 분단으로 붙이기');
});

test('저장에 실패한 탭은 창으로 옮기지 않는다', async t => {
	const app = await openApp(t);
	await app.page.evaluate(() => window.app.openVsmmNote('plain'));
	const editor = app.page.locator('#vsmm-panes-root textarea');
	await editor.fill('우유, 빵');
	app.takeCalls();
	app.server.saveError = true;
	await app.open('plain');
	assert.deepEqual(app.takeCalls(), [put('plain', '우유, 빵')]);
	assert.deepEqual(await app.windows(), {});
	assert.equal((await app.tabs()).length, 1);
	assert.equal(await editor.inputValue(), '우유, 빵');
	app.server.saveError = false;
	await app.open('plain');
	assert.deepEqual(await app.tabs(), []);
	assert.equal(await app.editor('장보기.txt').inputValue(), '우유, 빵');
});

test('저장을 기다리는 동안 모두 닫으면 실패를 알리지 않고 바로 닫는다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	const release = holdSaves(app.server);
	app.server.saveError = true;
	await app.editor('장보기.txt').fill('두부');
	await app.win('장보기.txt').getByTitle('메인 편집기로 전환').click();
	await app.wait(50);
	app.takeCalls();
	await app.page.evaluate(() => window.app.closeAllVsmmFloatingWindows());
	assert.deepEqual(await app.windows(), {});
	release();
	await app.settle();
	assert.deepEqual(app.takeCalls(), []);
	assert.deepEqual(await app.tabs(), []);
	assert.deepEqual(await app.toast(), []);
});

for (const [id, name] of [['plain', '장보기.txt'], ['rich', '회의록']]) {
	test(`저장하는 동안 입력한 내용은 변경으로 남고 자동 저장된다: ${name}`, async t => {
		const app = await openApp(t);
		await app.open(id);
		const release = holdSaves(app.server);
		await app.editor(name).fill('처음');
		await app.win(name).getByTitle('저장 (Ctrl+S)').click();
		await app.editor(name).fill('처음, 나중');
		release();
		await app.settle();
		assert.equal(await app.win(name).locator('.vsmm-float-dirty').isVisible(), true);
		assert.equal(await app.editor(name).inputValue(), '처음, 나중');
		await app.wait(AUTO_SAVE_MS + 100);
		await app.settle();
		assert.deepEqual(app.server.savedOrder, ['처음', '처음, 나중']);
		assert.equal(await app.win(name).locator('.vsmm-float-dirty').isVisible(), false);
	});
}

test('저장하는 동안 입력하고 바로 닫아도 마지막 입력까지 저장한다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	let release = holdSaves(app.server);
	await app.editor('장보기.txt').fill('하나');
	await app.win('장보기.txt').getByTitle('저장 (Ctrl+S)').click();
	await app.editor('장보기.txt').fill('둘');
	await app.win('장보기.txt').getByTitle('닫기').click();
	const releaseFirst = release;
	release = holdSaves(app.server);
	releaseFirst();
	await app.wait(50);
	await app.editor('장보기.txt').fill('셋');
	release();
	await app.settle();
	assert.deepEqual(app.server.savedOrder, ['하나', '둘', '셋']);
	assert.deepEqual(await app.windows(), {});
});

test('이름을 바꾸기 전 저장하는 동안 입력한 내용도 저장한다', async t => {
	const app = await openApp(t);
	await app.open('rich');
	await app.editor('회의록').fill('BN:하나');
	const release = holdSaves(app.server);
	await app.page.evaluate(() => window.editors[0].onFocusRename());
	const input = app.page.locator('.tree-inline-form input');
	await input.fill('주간 회의');
	await input.press('Enter');
	await app.wait(50);
	await app.editor('회의록').fill('BN:둘');
	release();
	await app.settle();
	assert.deepEqual(app.server.savedOrder, ['BN:하나', 'BN:둘']);
	assert.equal(await app.editor('주간 회의').inputValue(), 'BN:둘');
});

test('앞선 저장이 늦어도 새 내용을 덮어쓰지 않는다', async t => {
	const app = await openApp(t);
	await app.open('plain');
	const release = holdSaves(app.server);
	await app.editor('장보기.txt').fill('이전');
	await app.editor('장보기.txt').press('Control+s');
	await app.wait(50);
	app.server.saveGate = null;
	await app.editor('장보기.txt').fill('최신');
	await app.editor('장보기.txt').press('Control+s');
	await app.wait(50);
	release();
	await app.settle();
	assert.equal(app.server.notes.get('plain').content, '최신');
	assert.deepEqual(app.server.savedOrder, ['이전', '최신']);
	assert.deepEqual(await app.dock(), ['TXT 장보기.txt active']);
});

test('같은 메모를 동시에 열어도 창은 하나이고, 불러오기에 실패하면 다시 열 수 있다', async t => {
	const app = await openApp(t);
	const openTwice = id => app.page.evaluate(async noteId => {
		const [first, second] = await Promise.allSettled([window.app.openVsmmFloatingWindow(noteId), window.app.openVsmmFloatingWindow(noteId)]);
		return [first.status, second.status, Boolean(first.value) && first.value === second.value];
	}, id);
	app.server.loadError = true;
	assert.deepEqual(await openTwice('plain'), ['rejected', 'rejected', false]);
	assert.deepEqual(await app.windows(), {});
	app.server.loadError = false;
	assert.deepEqual(await openTwice('plain'), ['fulfilled', 'fulfilled', true]);
	assert.deepEqual(await app.windows(), { '장보기.txt {TXT} focused': FIRST });
	await app.press('장보기.txt', '닫기');

	await app.page.evaluate(() => window.app.openVsmmNote('todo'));
	await app.page.locator('#vsmm-panes-root textarea').fill('빨래');
	assert.deepEqual(await openTwice('todo'), ['fulfilled', 'fulfilled', true], '탭에서 옮길 때도 하나만 연다');
	assert.deepEqual(await app.windows(), { '할 일.txt {TXT} focused': FIRST });
	assert.equal(await app.editor('할 일.txt').inputValue(), '빨래');
});
