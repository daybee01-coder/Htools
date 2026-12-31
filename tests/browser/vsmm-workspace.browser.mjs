import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { bundleClientModule } from './client-module.mjs';

// 칸 나누기 좌표를 그대로 비교하도록 작업 영역의 위치와 크기를 고정한다.
const ROOT = { left: 100, top: 50, width: 800, height: 500 };
const NOTES = [
	{ id: 'plain', uid: 'u-plain', name: '장보기.txt', format: 'text', content: '우유', rev: 'r1', mtimeMs: 1 },
	{ id: 'todo', uid: 'u-todo', name: '할 일.txt', format: 'text', content: '청소', rev: 'r1', mtimeMs: 1 },
	{ id: 'rich', uid: 'u-rich', name: '회의록', format: 'markdown', extension: '.vsmm', content: 'BN:안건', markdown: '# 안건', rev: 'r1', mtimeMs: 1 }
];

let browser;
let bundle;
let html;
before(async () => {
	browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
	bundle = await bundleClientModule('../../tests/browser/vsmm-workspace.entry.ts');
	const css = await bundleClientModule('styles/index.css');
	const layout = `#vsmm-panes-root { position: fixed; left: ${ROOT.left}px; top: ${ROOT.top}px; width: ${ROOT.width}px; height: ${ROOT.height}px; }`;
	html = (await readFile(new URL('../../public/index.html', import.meta.url), 'utf8'))
		.replace(/<script[\s\S]*?<\/script>|<link[^>]*>/g, '')
		.replace('</head>', () => `<style>${css}${layout}</style></head>`);
});
after(() => browser?.close());

/** 모의 API와 모의 BlockNote 편집기가 연결된 새 페이지에 메모 화면을 띄우고 opens의 메모를 차례로 연다. */
async function openApp(t, ...opens) {
	const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
	const page = await context.newPage();
	page.setDefaultTimeout(5000);
	const notes = new Map(structuredClone(NOTES).map(note => [note.id, note]));
	const server = { saveError: false, saveGate: null, savedOrder: [] };
	const calls = [];
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	t.after(async () => {
		await context.close();
		assert.deepEqual(errors, []);
	});

	const respond = async (method, path, params, body) => {
		if (path === '/api/vsmm/tree') return { notes: [...notes.values()], favorites: [] };
		if (path !== '/api/vsmm/note') return {};
		if (method === 'GET') return notes.get(params.get('id'));
		await server.saveGate;
		if (server.saveError) return null;
		server.savedOrder.push(body.content);
		const note = notes.get(body.id);
		Object.assign(note, { content: body.content, rev: `${note.rev}+`, mtimeMs: note.mtimeMs + 1 });
		return { rev: note.rev, mtimeMs: note.mtimeMs };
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
	await page.addInitScript(() => {
		window.pending = 0;
		const { fetch } = window;
		window.fetch = (...args) => {
			window.pending += 1;
			return fetch(...args).finally(() => { window.pending -= 1; });
		};
		window.editorLog = [];
		window.HtoolsBlockNote = {
			mount(host, options) {
				const input = document.createElement('textarea');
				input.addEventListener('input', () => options.onChange());
				host.append(input);
				window.editorLog.push('mount');
				return {
					loadNote(note) { window.editorLog.push('load'); input.value = note.content; },
					getSerializedContent: () => input.value,
					insertLink: (...args) => window.editorLog.push(['link', ...args]),
					setTheme() {},
					destroy: () => window.editorLog.push('destroy')
				};
			}
		};
	});
	await page.goto('http://localhost/');
	await page.evaluate(async () => {
		window.app = await import('/app.js');
		document.querySelector('#app-shell').hidden = false;
		window.app.setTabSwitchHandlers({ leaveDbconn() {}, enterVssh() {}, enterSettings() {} });
		window.app.wireVsmmEvents();
		await window.app.loadVsmmTree();
	});

	// 이어지는 API 호출까지 끝나도록, 요청이 없는 상태가 잠시 유지될 때까지 기다린다.
	const settle = () => page.evaluate(async () => {
		for (let idle = 0; idle < 4; idle = window.pending ? 0 : idle + 1) await new Promise(resolve => setTimeout(resolve, 10));
	});
	const pointIn = async (locator, { x = 0.5, y = 0.5 } = {}) => {
		const box = await locator.boundingBox();
		return [box.x + box.width * x, box.y + box.height * y];
	};
	const root = page.locator('#vsmm-panes-root');
	const tab = name => root.locator('.term-tab').filter({ hasText: name });
	const pane = name => root.locator('.vssh-pane').filter({ has: page.locator('.term-tab').filter({ hasText: name }) });
	const app = {
		page, server, root, tab, pane, settle,
		body: name => pane(name).locator('.vssh-pane-body'),
		strip: name => pane(name).locator('.tab-strip'),
		splitter: () => root.locator('.pane-splitter-v, .pane-splitter-h'),
		open: async (id, splitPosition) => {
			await page.evaluate(args => window.app.openVsmmNote(...args), [id, { splitPosition }]);
			await settle();
		},
		/**
		 * 분할은 [방향, 첫 칸 비율, 앞, 뒤], 칸은 "탭 | 탭 > 편집기 내용"으로 적는다.
		 * 탭 앞의 *는 활성, 뒤의 ●는 변경됨, 맨 앞의 #은 포커스된 칸이다.
		 */
		layout: () => root.evaluate(rootEl => {
			const describe = el => {
				if (el.classList.contains('vssh-split-container')) {
					const [first, , second] = el.children;
					return [el.classList[1], Number(first.style.flexGrow), describe(first.firstElementChild), describe(second.firstElementChild)];
				}
				const tabs = [...el.querySelectorAll('.term-tab')].map(tabEl => {
					const [, title, dirty] = tabEl.children;
					return `${tabEl.classList.contains('active') ? '*' : ''}${title.textContent}${dirty.checkVisibility() ? '●' : ''}`;
				});
				return `${el.classList.contains('focused') ? '#' : ''}${tabs.join(' | ')} > ${el.querySelector('textarea')?.value}`;
			};
			return rootEl.firstElementChild && describe(rootEl.firstElementChild);
		}),
		/** 탭을 끌어 target 안의 비율 좌표에 놓는다. release가 false이면 누른 채로 둔다. */
		dragTab: async (name, target, at, { release = true } = {}) => {
			await page.mouse.move(...await pointIn(tab(name), { x: 0.4 }));
			await page.mouse.down();
			await app.moveTo(target, at);
			if (release) await app.drop();
		},
		// 새 요소에 들어간 직후의 이동에는 dragover가 오지 않으므로 그 안에서 한 번 더 움직인다.
		moveTo: async (target, at) => {
			const [x, y] = await pointIn(target, at);
			await page.mouse.move(x - 2, y, { steps: 3 });
			await page.mouse.move(x, y);
		},
		drop: async () => { await page.mouse.up(); await settle(); },
		/** 끌고 있는 동안 화면에 남는 표시를 모두 적는다. */
		dragMarks: () => root.evaluate(rootEl => [
			...(rootEl.classList.contains('tab-dragging') ? ['root'] : []),
			...[...rootEl.querySelectorAll('.dragging, .drop-before, .drop-after')].map(el => `${el.children[1].textContent}: ${[...el.classList].filter(name => /drag|drop/.test(name)).join(' ')}`),
			...[...rootEl.querySelectorAll('.drop-end')].map(() => 'strip end'),
			...[...rootEl.querySelectorAll('.vssh-drop-preview')].map(el => `${el.dataset.zone}: ${el.textContent}`)
		]),
		menu: () => page.locator('#context-menu:not([hidden]) > *').evaluateAll(els => els.map(el => (el.tagName === 'BUTTON' ? `${el.disabled ? '(X) ' : ''}${el.textContent}` : '-'))),
		choose: async (name, label) => {
			await tab(name).click({ button: 'right' });
			await page.locator('#context-menu button').filter({ hasText: label }).click();
			await settle();
		},
		windows: () => page.locator('.vsmm-float-title').allTextContents(),
		toast: () => page.locator('#toast:not([hidden])').allTextContents(),
		takeCalls: () => calls.splice(0),
		takeEditorLog: () => page.evaluate(() => window.editorLog.splice(0))
	};
	for (const args of opens) await app.open(...[args].flat());
	app.takeCalls();
	await app.takeEditorLog();
	return app;
}

const put = (id, content) => ['PUT /api/vsmm/note', { id, content, force: true }];
const get = id => [`GET /api/vsmm/note?id=${id}`];
const tree = ['GET /api/vsmm/tree?by=name&direction=asc'];
const PLAIN = '장보기.txt';
const TODO = '할 일.txt';
const RICH = '회의록';

/** 요소를 "태그.클래스 {속성}" 줄로 적는다. 아이콘은 svg 한 줄로 줄이고 임의로 만든 ID는 뺀다. */
const outline = locator => locator.evaluate(rootEl => {
	const lines = [];
	const walk = (el, depth) => {
		const attrs = [...el.attributes].filter(({ name }) => name !== 'class')
			.map(({ name, value }) => (/^data-(tab|pane)-id$/.test(name) ? name : `${name}=${value}`));
		const text = el.children.length ? '' : el.textContent;
		lines.push(`${'  '.repeat(depth)}${[el.localName, ...el.classList].join('.')}${attrs.length && el.localName !== 'svg' ? ` {${attrs.join(', ')}}` : ''}${text ? ` "${text}"` : ''}`);
		if (el.localName !== 'svg') for (const child of el.children) walk(child, depth + 1);
	};
	for (const child of rootEl.children) walk(child, 0);
	return lines.join('\n');
});

const tabOutline = (name, format, { active = false, dirty = false } = {}) => `\
      div.term-tab${active ? '.active' : ''} {draggable=true, data-tab-id, title=${name} — 드래그로 이동·분할 / 더블클릭으로 창모드 분리}
        span.format-badge "${format}"
        span "${name}"
        span.tab-dirty${dirty ? '' : ' {hidden=}'} "●"
        button.close-x {type=button, title=닫기} "×"`;
const buttonOutline = (title, className = '') => `\
      button.icon-btn${className} {type=button, title=${title}}
        svg`;
const LINK = buttonOutline('노트 링크 삽입 (Ctrl+Shift+L)');
const SPLIT = buttonOutline('오른쪽으로 화면 분할');
const COMMON = [buttonOutline('창모드로 분리 (메인 패널에서 분리)'), buttonOutline('새로 읽어오기')];
const paneOutline = ({ focused, tabs, buttons, dirty }) => [
	`div.vssh-pane${focused ? '.focused' : ''} {data-pane-id}`,
	'  div.vssh-pane-tabs-bar',
	'    div.tab-strip',
	...tabs,
	'    div.editor-tab-actions',
	...buttons,
	buttonOutline('저장 (Ctrl+S)', `.vsmm-save-icon${dirty ? '.dirty' : ''}`),
	'  div.vssh-pane-body',
	'    div.vsmm-pane-stage'
].join('\n');
const TEXT_EDITOR = '      textarea.code-textarea {spellcheck=false, placeholder=여기에 내용을 작성하세요…}';
const RICH_EDITOR = '      div.vsmm-blocknote-host\n        textarea';
const DROP_LAYER = '    div.vssh-drop-layer';

test('열린 메모가 없으면 안내를 보이고, 열면 감추고, 마지막 탭을 닫으면 다시 보인다', async t => {
	const app = await openApp(t);
	const shown = () => app.page.evaluate(() => ['#vsmm-empty', '#vsmm-empty-tabs-bar', '#vsmm-panes-root'].map(id => !document.querySelector(id).hidden));
	assert.deepEqual(await shown(), [true, true, false]);
	await app.open('plain');
	assert.deepEqual(await shown(), [false, false, true]);
	assert.equal(await app.layout(), `#*${PLAIN} > 우유`);
	await app.tab(PLAIN).getByTitle('닫기').click();
	await app.settle();
	assert.deepEqual(await shown(), [true, true, false]);
	assert.equal(await app.root.evaluate(el => el.childNodes.length), 0);
	assert.match(await app.page.locator('#vsmm-empty').innerText(), /좌측 목록에서 메모를 선택하거나 새 노트를 작성하세요\./);
});

test('칸 하나의 DOM은 탭 표시줄, 메모 형식에 맞는 버튼, 편집기, 놓기 영역으로 이루어진다', async t => {
	const app = await openApp(t, 'plain');
	assert.equal(await outline(app.root), [
		paneOutline({ focused: true, tabs: [tabOutline(PLAIN, 'TXT', { active: true })], buttons: COMMON }), TEXT_EDITOR, DROP_LAYER
	].join('\n'));
	await app.open('rich');
	assert.equal(await outline(app.root), [
		paneOutline({ focused: true, tabs: [tabOutline(PLAIN, 'TXT'), tabOutline(RICH, 'MD', { active: true })], buttons: [LINK, SPLIT, ...COMMON] }), RICH_EDITOR, DROP_LAYER
	].join('\n'));
});

test('가로·세로·중첩 분할은 칸, 분할선, 칸 순서로 그린다', async t => {
	const app = await openApp(t, 'plain', ['todo', 'right'], ['rich', 'bottom']);
	assert.deepEqual(await app.layout(), ['horizontal', 50, `*${PLAIN} > 우유`, ['vertical', 50, `*${TODO} > 청소`, `#*${RICH} > BN:안건`]]);
	const indent = (depth, ...parts) => parts.join('\n').replace(/^/gm, '  '.repeat(depth));
	const slot = 'div.vssh-split-slot {style=flex: 50 1 0px;}';
	const hint = 'title=드래그해 분할 영역 크기 조절 (더블클릭 50:50 초기화)';
	assert.equal(await outline(app.root), [
		'div.vssh-split-container.horizontal',
		indent(1, slot),
		indent(2, paneOutline({ tabs: [tabOutline(PLAIN, 'TXT', { active: true })], buttons: COMMON }), TEXT_EDITOR, DROP_LAYER),
		indent(1, `div.pane-splitter-v {${hint}}`, slot),
		indent(2, 'div.vssh-split-container.vertical'),
		indent(3, slot),
		indent(4, paneOutline({ tabs: [tabOutline(TODO, 'TXT', { active: true })], buttons: COMMON }), TEXT_EDITOR, DROP_LAYER),
		indent(3, `div.pane-splitter-h {${hint}}`, slot),
		indent(4, paneOutline({ focused: true, tabs: [tabOutline(RICH, 'MD', { active: true })], buttons: [LINK, ...COMMON] }), RICH_EDITOR, DROP_LAYER)
	].join('\n'));
});

for (const { name, position, move, cross } of [
	{ name: '가로', position: 'right', move: d => [d, 0], cross: [0, 60] },
	{ name: '세로', position: 'bottom', move: d => [0, d], cross: [60, 0] }
]) {
	test(`${name} 분할선을 끌면 15~85%에서 비율이 바뀌고 더블클릭하면 반으로 돌아온다`, async t => {
		const app = await openApp(t, 'plain', ['todo', position]);
		const size = position === 'right' ? ROOT.width : ROOT.height;
		const sizes = () => app.root.locator('.vssh-split-slot').evaluateAll(els => els.map(el => Math.round(el.style.flexGrow * 100) / 100));
		const press = async (options) => {
			const box = await app.splitter().boundingBox();
			const at = [box.x + box.width / 2, box.y + box.height / 2];
			await app.page.mouse.move(...at);
			await app.page.mouse.down(options);
			return (dx, dy) => app.page.mouse.move(at[0] + dx, at[1] + dy, { steps: 2 });
		};
		const dragging = () => app.splitter().evaluate(el => el.classList.contains('dragging'));

		let drag = await press();
		assert.equal(await dragging(), true);
		await drag(...cross);
		assert.deepEqual(await sizes(), [50, 50], '분할 방향으로 움직인 만큼만 따른다');
		await drag(...move(size / 10));
		assert.deepEqual(await sizes(), [60, 40]);
		await drag(...move(-size / 5));
		assert.deepEqual(await sizes(), [30, 70], '누른 위치를 기준으로 계산한다');
		await app.page.mouse.up();
		assert.equal(await dragging(), false);
		await drag(...move(0));
		assert.deepEqual(await sizes(), [30, 70], '버튼을 놓으면 따라오지 않는다');

		await app.tab(PLAIN).click();
		assert.deepEqual(await sizes(), [30, 70], '다시 그려도 비율을 유지한다');
		drag = await press();
		await drag(...move(-size / 5));
		assert.deepEqual(await sizes(), [15, 85]);
		await app.page.mouse.up();
		drag = await press();
		await drag(...move(size * 0.8));
		assert.deepEqual(await sizes(), [85, 15]);
		await app.splitter().dispatchEvent('pointercancel', { pointerId: 1 });
		assert.equal(await dragging(), false);
		await app.page.mouse.up();
		drag = await press({ button: 'right' });
		await drag(...move(-size / 5));
		await app.page.mouse.up({ button: 'right' });
		assert.deepEqual(await sizes(), [85, 15], '왼쪽 버튼으로만 끈다');
		await app.splitter().dblclick();
		assert.deepEqual(await sizes(), [50, 50]);
	});
}

test('중첩된 분할선은 자기 분할의 비율만 바꾼다', async t => {
	const app = await openApp(t, 'plain', ['todo', 'right'], ['rich', 'bottom']);
	const box = await app.root.locator('.pane-splitter-h').boundingBox();
	await app.page.mouse.move(box.x + 20, box.y + 2);
	await app.page.mouse.down();
	await app.page.mouse.move(box.x + 20, box.y + 2 + ROOT.height / 4);
	await app.page.mouse.up();
	assert.deepEqual(await app.layout(), ['horizontal', 50, `*${PLAIN} > 우유`, ['vertical', 75, `*${TODO} > 청소`, `#*${RICH} > BN:안건`]]);
});

test('내용을 바꾸면 탭과 저장 버튼에 표시하고, 저장하면 지운다', async t => {
	const app = await openApp(t, 'plain', 'todo');
	const saveDirty = () => app.root.getByTitle('저장 (Ctrl+S)').evaluate(el => el.classList.contains('dirty'));
	await app.root.locator('textarea').fill('청소, 빨래');
	assert.equal(await app.layout(), `#${PLAIN} | *${TODO}● > 청소, 빨래`);
	assert.equal(await saveDirty(), true);
	await app.tab(PLAIN).click();
	assert.equal(await app.layout(), `#*${PLAIN} | ${TODO}● > 우유`, '다시 그려도 표시를 유지한다');
	assert.equal(await saveDirty(), false);
	await app.tab(TODO).click();
	assert.equal(await saveDirty(), true);
	await app.root.getByTitle('저장 (Ctrl+S)').click();
	await app.settle();
	assert.deepEqual(app.takeCalls(), [put('todo', '청소, 빨래')]);
	assert.equal(await app.layout(), `#${PLAIN} | *${TODO} > 청소, 빨래`);
	assert.equal(await saveDirty(), false);
	assert.deepEqual(await app.toast(), ['서버 Blob에 저장했습니다.']);
});

test('탭을 클릭하면 활성 탭과 트리 선택이 바뀌고, 편집기 DOM은 그대로 옮겨 쓴다', async t => {
	const app = await openApp(t, 'plain', 'rich', 'todo');
	await app.tab(RICH).click();
	const editor = await app.root.locator('textarea').elementHandle();
	await editor.evaluate(el => { el.value = '쓰던 내용'; });
	await app.tab(PLAIN).click();
	assert.equal(await app.layout(), `#*${PLAIN} | ${RICH} | ${TODO} > 우유`);
	assert.deepEqual(await app.page.locator('#vsmm-tree .tree-row.active .tree-name').allTextContents(), [PLAIN]);
	assert.equal(await editor.evaluate(el => el.isConnected), false);
	await app.tab(RICH).click();
	assert.equal(await app.layout(), `#${PLAIN} | *${RICH} | ${TODO} > 쓰던 내용`);
	await app.root.getByTitle('오른쪽으로 화면 분할').click();
	assert.deepEqual(await app.layout(), ['horizontal', 50, `${PLAIN} | *${TODO} > 청소`, `#*${RICH} > 쓰던 내용`]);
	assert.equal(await app.pane(RICH).locator('textarea').evaluate((el, same) => el === same, editor), true);
	assert.deepEqual(app.takeCalls(), []);
	assert.deepEqual(await app.takeEditorLog(), []);
});

test('× 버튼은 변경을 저장한 뒤 닫고 옆 탭을 활성화하며, 가운데 클릭은 아무 일도 하지 않는다', async t => {
	const app = await openApp(t, 'plain', 'rich', 'todo');
	await app.tab(PLAIN).click({ button: 'middle' });
	await app.settle();
	assert.equal(await app.layout(), `#${PLAIN} | ${RICH} | *${TODO} > 청소`);
	await app.tab(PLAIN).getByTitle('닫기').click();
	await app.settle();
	assert.equal(await app.layout(), `#${RICH} | *${TODO} > 청소`);
	assert.deepEqual(app.takeCalls(), []);
	await app.root.locator('textarea').fill('빨래');
	await app.tab(TODO).getByTitle('닫기').click();
	await app.settle();
	assert.deepEqual(app.takeCalls(), [put('todo', '빨래')]);
	assert.equal(await app.layout(), `#*${RICH} > BN:안건`);
	await app.tab(RICH).getByTitle('닫기').click();
	await app.settle();
	assert.deepEqual(await app.takeEditorLog(), ['destroy']);
});

test('칸의 마지막 탭을 닫으면 분할이 합쳐진다', async t => {
	const app = await openApp(t, 'plain', ['todo', 'right'], ['rich', 'bottom']);
	await app.tab(RICH).getByTitle('닫기').click();
	await app.settle();
	assert.deepEqual(await app.layout(), ['horizontal', 50, `#*${PLAIN} > 우유`, `*${TODO} > 청소`]);
});

test('활성 탭을 더블클릭하거나 버튼을 누르면 창으로 분리한다', async t => {
	const app = await openApp(t, 'plain', 'todo', 'rich');
	await app.tab(RICH).dblclick();
	await app.settle();
	assert.deepEqual(await app.windows(), [RICH]);
	assert.equal(await app.layout(), `#${PLAIN} | *${TODO} > 청소`);
	assert.deepEqual(app.takeCalls(), [get('rich')]);
	await app.root.getByTitle('창모드로 분리 (메인 패널에서 분리)').click();
	await app.settle();
	assert.deepEqual(await app.windows(), [RICH, TODO]);
	assert.equal(await app.layout(), `#*${PLAIN} > 우유`);
});

test('새로 읽어오기와 노트 링크 버튼은 활성 메모에 적용된다', async t => {
	const app = await openApp(t, 'plain', 'rich');
	await app.root.locator('textarea').evaluate(el => { el.value = '버릴 내용'; });
	await app.root.getByTitle('새로 읽어오기').click();
	await app.settle();
	assert.deepEqual(app.takeCalls(), [tree, get('rich')]);
	assert.equal(await app.layout(), `#${PLAIN} | *${RICH} > BN:안건`);
	assert.deepEqual(await app.toast(), ['서버에서 최신 메모를 새로 읽어왔습니다.']);
	await app.root.getByTitle('노트 링크 삽입 (Ctrl+Shift+L)').click();
	await app.page.locator('#m-link-list .tree-row').filter({ hasText: '할 일' }).click();
	assert.deepEqual(await app.takeEditorLog(), ['load', ['link', '#vsmm-note/u-todo', TODO]]);
});

test('탭을 끄는 동안 끌린 탭과 놓일 위치를 표시하고, 밖에 놓으면 표시를 지운다', async t => {
	const app = await openApp(t, 'plain', 'rich', 'todo');
	await app.page.evaluate(() => document.addEventListener('dragstart', e => {
		window.dragData = [e.dataTransfer.effectAllowed, e.dataTransfer.getData('text/plain'), e.dataTransfer.getData('text/x-htools-vsmm-tab') === e.target.dataset.tabId];
	}));
	await app.dragTab(PLAIN, app.tab(RICH), { x: 0.2 }, { release: false });
	assert.deepEqual(await app.page.evaluate(() => window.dragData), ['move', PLAIN, true]);
	assert.deepEqual(await app.dragMarks(), ['root', `${PLAIN}: dragging`, `${RICH}: drop-before`]);
	await app.moveTo(app.tab(RICH), { x: 0.8 });
	assert.deepEqual(await app.dragMarks(), ['root', `${PLAIN}: dragging`, `${RICH}: drop-after`]);
	await app.moveTo(app.strip(PLAIN), { x: 0.95 });
	assert.deepEqual(await app.dragMarks(), ['root', `${PLAIN}: dragging`, 'strip end']);
	await app.moveTo(app.body(PLAIN));
	assert.deepEqual(await app.dragMarks(), ['root', `${PLAIN}: dragging`, 'center: 이 영역으로 이동']);
	await app.page.mouse.move(500, 650, { steps: 2 });
	assert.deepEqual(await app.dragMarks(), ['root', `${PLAIN}: dragging`]);
	await app.drop();
	assert.deepEqual(await app.dragMarks(), []);
	assert.equal(await app.layout(), `#${PLAIN} | ${RICH} | *${TODO} > 청소`);
});

test('탭의 왼쪽 절반에 놓으면 앞, 오른쪽 절반은 뒤, 표시줄의 빈 곳은 맨 끝으로 옮긴다', async t => {
	const app = await openApp(t, 'plain', 'rich', 'todo');
	await app.dragTab(TODO, app.tab(PLAIN), { x: 0.2 });
	assert.equal(await app.layout(), `#*${TODO} | ${PLAIN} | ${RICH} > 청소`);
	await app.dragTab(PLAIN, app.tab(RICH), { x: 0.8 });
	assert.equal(await app.layout(), `#${TODO} | ${RICH} | *${PLAIN} > 우유`);
	await app.dragTab(TODO, app.strip(TODO), { x: 0.95 });
	assert.equal(await app.layout(), `#${RICH} | ${PLAIN} | *${TODO} > 청소`);
	await app.dragTab(RICH, app.tab(PLAIN), { x: 0.2 });
	assert.equal(await app.layout(), `#${RICH} | ${PLAIN} | *${TODO} > 청소`, '제자리이면 활성 탭도 바꾸지 않는다');
	await app.dragTab(RICH, app.tab(RICH), { x: 0.6 });
	assert.equal(await app.layout(), `#${RICH} | ${PLAIN} | *${TODO} > 청소`, '자기 자신 위에 놓으면 그대로 둔다');
	assert.deepEqual(await app.dragMarks(), []);
	assert.deepEqual(app.takeCalls(), []);
});

test('다른 칸의 탭, 표시줄, 본문 가운데에 놓으면 그 칸으로 옮기고 빈 칸은 없앤다', async t => {
	const app = await openApp(t, 'plain', 'rich', ['todo', 'right']);
	const start = ['horizontal', 50, `${PLAIN} | *${RICH} > BN:안건`, `#*${TODO} > 청소`];
	assert.deepEqual(await app.layout(), start);
	await app.dragTab(TODO, app.tab(PLAIN), { x: 0.8 });
	assert.equal(await app.layout(), `#${PLAIN} | *${TODO} | ${RICH} > 청소`);
	assert.deepEqual(await app.page.locator('#vsmm-tree .tree-row.active .tree-name').allTextContents(), [TODO]);
	await app.root.getByTitle('오른쪽으로 화면 분할').click();
	await app.dragTab(TODO, app.strip(PLAIN), { x: 0.95 });
	assert.equal(await app.layout(), `#${PLAIN} | ${RICH} | *${TODO} > 청소`);
	await app.root.getByTitle('오른쪽으로 화면 분할').click();
	await app.dragTab(TODO, app.body(PLAIN));
	assert.equal(await app.layout(), `#${PLAIN} | ${RICH} | *${TODO} > 청소`);
});

test('본문의 가장자리에 놓으면 그쪽에 새 칸을 만든다', async t => {
	const rest = `${PLAIN} | *${RICH} > BN:안건`;
	const moved = `#*${TODO} > 청소`;
	for (const [at, mark, expected] of [
		[{ x: 0.1 }, 'left: 왼쪽으로 분할', ['horizontal', 50, moved, rest]],
		[{ x: 0.9 }, 'right: 오른쪽으로 분할', ['horizontal', 50, rest, moved]],
		[{ y: 0.1 }, 'top: 위로 분할', ['vertical', 50, moved, rest]],
		[{ y: 0.9 }, 'bottom: 아래로 분할', ['vertical', 50, rest, moved]]
	]) {
		const app = await openApp(t, 'plain', 'todo', 'rich');
		await app.dragTab(TODO, app.body(TODO), { x: 0.5, y: 0.5 }, { release: false });
		await app.moveTo(app.body(TODO), at);
		assert.deepEqual(await app.dragMarks(), ['root', `${TODO}: dragging`, mark]);
		await app.drop();
		assert.deepEqual(await app.layout(), expected);
		assert.deepEqual(await app.dragMarks(), []);
	}
});

test('탭이 하나뿐인 칸의 가장자리는 이동으로만 표시하고, 다른 칸의 가장자리는 분할한다', async t => {
	const app = await openApp(t, 'plain', ['todo', 'right']);
	await app.dragTab(TODO, app.body(TODO), { x: 0.05 }, { release: false });
	assert.deepEqual(await app.dragMarks(), ['root', `${TODO}: dragging`, 'center: 이 영역으로 이동']);
	await app.drop();
	assert.deepEqual(await app.layout(), ['horizontal', 50, `*${PLAIN} > 우유`, `#*${TODO} > 청소`]);
	await app.dragTab(TODO, app.body(PLAIN), { y: 0.05 });
	assert.deepEqual(await app.layout(), ['vertical', 50, `#*${TODO} > 청소`, `*${PLAIN} > 우유`]);
});

test('끌던 탭을 기억하지 못해도 드래그 데이터로 탭과 표시줄에 놓을 수 있다', async t => {
	const app = await openApp(t, 'plain', 'rich', 'todo');
	const drop = (selector, name) => app.root.evaluate((rootEl, args) => {
		const data = new DataTransfer();
		const source = [...rootEl.querySelectorAll('.term-tab')].find(el => el.children[1].textContent === args.name);
		if (source) data.setData('text/x-htools-vsmm-tab', source.dataset.tabId);
		const event = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data });
		rootEl.querySelector(args.selector).dispatchEvent(event);
		return event.defaultPrevented;
	}, { selector, name });
	assert.equal(await drop('.term-tab', TODO), true);
	assert.equal(await app.layout(), `#*${TODO} | ${PLAIN} | ${RICH} > 청소`);
	assert.equal(await drop('.tab-strip', TODO), true);
	assert.equal(await app.layout(), `#${PLAIN} | ${RICH} | *${TODO} > 청소`);
	assert.equal(await drop('.tab-strip', '없는 탭'), false);
	assert.equal(await drop('.vssh-drop-layer', PLAIN), false, '위치를 표시한 적이 없으면 무시한다');
	assert.equal(await app.layout(), `#${PLAIN} | ${RICH} | *${TODO} > 청소`);
});

test('우클릭 메뉴는 탭 수에 따라 분할과 다른 탭 닫기를 막는다', async t => {
	const app = await openApp(t, 'plain');
	const items = off => ['창모드로 분리', '-', `${off}오른쪽으로 분할`, `${off}아래로 분할`, '-', '저장Ctrl+S', '새로 읽어오기', '-', '닫기', `${off}다른 탭 모두 닫기`];
	await app.tab(PLAIN).click({ button: 'right' });
	assert.deepEqual(await app.menu(), items('(X) '));
	await app.page.keyboard.press('Escape');
	await app.open('todo');
	await app.tab(PLAIN).click({ button: 'right' });
	assert.deepEqual(await app.menu(), items(''));
	assert.equal(await app.layout(), `#${PLAIN} | *${TODO} > 청소`, '우클릭은 활성 탭을 바꾸지 않는다');
});

test('우클릭 메뉴는 누른 탭에 적용된다', async t => {
	const app = await openApp(t, 'plain', 'todo', 'rich');
	await app.choose(PLAIN, '저장');
	assert.deepEqual(app.takeCalls(), [put('plain', '우유')]);
	await app.choose(PLAIN, '새로 읽어오기');
	assert.deepEqual(app.takeCalls(), [tree, get('plain')]);
	await app.choose(PLAIN, '오른쪽으로 분할');
	assert.deepEqual(await app.layout(), ['horizontal', 50, `${TODO} | *${RICH} > BN:안건`, `#*${PLAIN} > 우유`]);
	await app.choose(TODO, '아래로 분할');
	assert.deepEqual(await app.layout(), ['horizontal', 50, ['vertical', 50, `*${RICH} > BN:안건`, `#*${TODO} > 청소`], `*${PLAIN} > 우유`]);
	await app.choose(TODO, /^닫기/);
	assert.deepEqual(await app.layout(), ['horizontal', 50, `#*${RICH} > BN:안건`, `*${PLAIN} > 우유`]);
	await app.choose(PLAIN, '창모드로 분리');
	assert.deepEqual(await app.windows(), [PLAIN]);
	await app.open('todo');
	await app.choose(TODO, '다른 탭 모두 닫기');
	assert.equal(await app.layout(), `#*${TODO} > 청소`);
});

test('포커스가 없는 칸의 탭, 버튼, ×도 한 번 눌러 동작한다', async t => {
	const app = await openApp(t, 'plain', 'rich', ['todo', 'right']);
	await app.tab(PLAIN).click();
	assert.deepEqual(await app.layout(), ['horizontal', 50, `#*${PLAIN} | ${RICH} > 우유`, `*${TODO} > 청소`]);
	await app.pane(TODO).getByTitle('저장 (Ctrl+S)').click();
	await app.settle();
	assert.deepEqual(app.takeCalls(), [put('todo', '청소')]);
	assert.deepEqual(await app.layout(), ['horizontal', 50, `*${PLAIN} | ${RICH} > 우유`, `#*${TODO} > 청소`]);
	await app.tab(RICH).getByTitle('닫기').click();
	await app.settle();
	assert.deepEqual(await app.layout(), ['horizontal', 50, `#*${PLAIN} > 우유`, `*${TODO} > 청소`]);
	await app.tab(TODO).getByTitle('닫기').click();
	await app.settle();
	assert.equal(await app.layout(), `#*${PLAIN} > 우유`);
});

test('칸을 누르면 그 칸의 메모가 활성 메모가 된다', async t => {
	const app = await openApp(t, 'plain', 'rich', ['todo', 'right']);
	const active = () => app.page.evaluate(() => {
		const { activeNote, activeTabId, tabs, selectedId } = window.app.state.vsmm;
		return [activeNote.id, tabs.find(tab => tab.tabId === activeTabId).note.id, selectedId];
	});
	assert.deepEqual(await active(), ['todo', 'todo', 'todo']);
	await app.body(RICH).click();
	assert.deepEqual(await active(), ['rich', 'rich', 'rich']);
	assert.deepEqual(await app.layout(), ['horizontal', 50, `#${PLAIN} | *${RICH} > BN:안건`, `*${TODO} > 청소`]);
});

test('포커스가 없는 칸에서도 편집기 클릭, 탭 더블클릭, 탭 드래그는 한 번에 동작한다', async t => {
	const app = await openApp(t, 'plain', 'rich', ['todo', 'right']);
	await app.pane(RICH).locator('textarea').click();
	assert.deepEqual(await app.layout(), ['horizontal', 50, `#${PLAIN} | *${RICH} > BN:안건`, `*${TODO} > 청소`]);
	assert.equal(await app.page.evaluate(() => document.activeElement.value), 'BN:안건');
	await app.tab(TODO).click();
	await app.dragTab(RICH, app.strip(TODO), { x: 0.95 });
	assert.deepEqual(await app.layout(), ['horizontal', 50, `*${PLAIN} > 우유`, `#${TODO} | *${RICH} > BN:안건`]);
	await app.tab(PLAIN).dblclick();
	await app.settle();
	assert.deepEqual(await app.windows(), [PLAIN]);
	assert.equal(await app.layout(), `#${TODO} | *${RICH} > BN:안건`);
});

test('저장에 실패한 탭은 닫지 않고 알리며, 다시 저장되면 닫는다', async t => {
	const app = await openApp(t, 'plain', 'todo');
	await app.root.locator('textarea').fill('빨래');
	app.server.saveError = true;
	const notice = [`“${TODO}” 메모를 저장하지 못해 닫지 않았습니다. 저장 실패`];
	await app.tab(TODO).getByTitle('닫기').click();
	await app.settle();
	assert.equal(await app.layout(), `#${PLAIN} | *${TODO}● > 빨래`);
	assert.deepEqual(await app.toast(), notice);
	await app.choose(PLAIN, '다른 탭 모두 닫기');
	assert.equal(await app.layout(), `#${PLAIN} | *${TODO}● > 빨래`);
	await app.root.getByTitle('창모드로 분리 (메인 패널에서 분리)').click();
	await app.settle();
	assert.deepEqual(await app.windows(), []);
	assert.deepEqual(app.takeCalls(), Array(3).fill(put('todo', '빨래')));
	app.server.saveError = false;
	await app.tab(TODO).getByTitle('닫기').click();
	await app.settle();
	assert.equal(await app.layout(), `#*${PLAIN} > 우유`);
	assert.deepEqual(app.server.savedOrder, ['빨래']);
});

test('탭을 저장하는 동안 입력한 내용은 변경으로 남고, 자동 저장하거나 닫을 때 저장한다', async t => {
	const app = await openApp(t, 'plain', 'rich');
	const editor = app.root.locator('textarea');
	const saveWhileTyping = async (first, second) => {
		let release;
		app.server.saveGate = new Promise(resolve => { release = resolve; });
		await editor.fill(first);
		await app.root.getByTitle('저장 (Ctrl+S)').click();
		await editor.fill(second);
		return release;
	};
	(await saveWhileTyping('BN:하나', 'BN:둘'))();
	await app.settle();
	assert.equal(await app.layout(), `#${PLAIN} | *${RICH}● > BN:둘`);
	await app.page.waitForTimeout(700);
	await app.settle();
	assert.deepEqual(app.server.savedOrder.splice(0), ['BN:하나', 'BN:둘']);
	assert.equal(await app.layout(), `#${PLAIN} | *${RICH} > BN:둘`);

	const release = await saveWhileTyping('BN:셋', 'BN:넷');
	await app.tab(RICH).getByTitle('닫기').click();
	release();
	await app.settle();
	assert.deepEqual(app.server.savedOrder, ['BN:셋', 'BN:넷']);
	assert.equal(await app.layout(), `#*${PLAIN} > 우유`);
});

test('탭의 앞선 저장이 늦어도 새 내용을 덮어쓰지 않는다', async t => {
	const app = await openApp(t, 'plain');
	const editor = app.root.locator('textarea');
	let release;
	app.server.saveGate = new Promise(resolve => { release = resolve; });
	await editor.fill('이전');
	await editor.press('Control+s');
	await app.page.waitForTimeout(50);
	app.server.saveGate = null;
	await editor.fill('최신');
	await editor.press('Control+s');
	await app.page.waitForTimeout(50);
	release();
	await app.settle();
	assert.deepEqual(app.server.savedOrder, ['이전', '최신']);
	assert.equal(await app.layout(), `#*${PLAIN} > 최신`);
});
