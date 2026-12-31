import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { bundleClientModule } from './client-module.mjs';

const VSSH_KEY = 'htools.vssh.sessionState';
const DB_KEY = 'htools.db.sessionState';
const PROFILE = { id: 'p1', name: '주문DB', dialect: 'postgres', host: 'p1.test', port: 5432, database: 'app', user: 'tester', environment: 'development' };
const SSH_TAB = { tabId: 'ssh-1', kind: 'ssh', sessionId: 's1', sessionTitle: '서버', title: '서버' };

let browser;
let bundle;
let html;
let xterm;
before(async () => {
	browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
	bundle = await bundleClientModule('../../tests/browser/auth-session.entry.ts');
	xterm = (await Promise.all(['xterm/lib/xterm.js', 'addon-fit/lib/addon-fit.js']
		.map(path => readFile(new URL(`../../node_modules/@xterm/${path}`, import.meta.url), 'utf8')))).join('\n');
	html = (await readFile(new URL('../../public/index.html', import.meta.url), 'utf8'))
		.replace(/<script[\s\S]*?<\/script>|<link[^>]*>/g, '')
		.replace('</head>', '<style>[hidden], .module-view:not(.active) { display: none !important; }</style></head>');
});
after(() => browser?.close());

/** 잠금 해제된 서버를 흉내 내고 앱을 띄운다. saved는 이전 화면이 sessionStorage에 남긴 상태다. */
async function openApp(t, { saved = {}, initialized = true, unlocked = true } = {}) {
	const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, serviceWorkers: 'block' });
	const page = await context.newPage();
	const server = { initialized, unlocked };
	const calls = [];
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	t.after(async () => {
		await context.close();
		assert.deepEqual(errors, []);
	});
	const respond = path => {
		if (path === '/api/auth/status') return { ...server, port: 3080, blobDir: '/tmp/blob' };
		if (path === '/api/auth/unlock' || path === '/api/auth/setup') Object.assign(server, { initialized: true, unlocked: true });
		if (path === '/api/auth/lock') server.unlocked = false;
		if (path === '/api/vsmm/reminders') return { nextNotificationAt: null, serverTime: Date.now() };
		if (path === '/api/vssh/tree') return { folders: [], sessions: [{ id: 's1', sessionName: '서버', host: 's1.test', port: 22, username: 'tester' }] };
		if (path === '/api/dbconn/profiles') return { folders: [], profiles: [PROFILE] };
		if (path === '/api/dbconn/catalog') return { schemas: [] };
		return {};
	};
	await page.route('http://localhost/**', route => {
		const { pathname } = new URL(route.request().url());
		if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
		if (pathname === '/app.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
		if (!pathname.startsWith('/api/')) return route.fulfill({ status: 404 });
		calls.push(`${route.request().method()} ${pathname}`);
		if (!server.unlocked && !pathname.startsWith('/api/auth/')) return route.fulfill({ status: 401, json: { error: '잠겨 있습니다.' } });
		return route.fulfill({ json: respond(pathname) });
	});
	await page.routeWebSocket(/.*/, () => {});
	await page.addInitScript(entries => {
		if (sessionStorage.getItem('test.ready')) return;
		sessionStorage.setItem('test.ready', '1');
		for (const [key, value] of Object.entries(entries)) sessionStorage.setItem(key, JSON.stringify(value));
	}, saved);
	// 화면을 열 때 시작한 요청이 끝나, 새 요청이 잠시 없을 때까지 기다린다.
	const settle = async () => {
		for (let seen = -1; seen !== calls.length;) {
			seen = calls.length;
			await page.waitForTimeout(150);
		}
	};
	const load = async () => {
		await page.goto('http://localhost/');
		await page.addScriptTag({ content: xterm });
		await page.evaluate(async () => { window.app = await import('/app.js'); });
		await page.waitForFunction(() => document.querySelector('#auth-screen').hidden !== document.querySelector('#app-shell').hidden);
		await settle();
	};
	await load();
	return {
		page, server, calls, load, settle,
		dbState: () => page.evaluate(key => {
			const { connectedProfileIds, catalogs, activeProfileId } = window.app.state.dbconn;
			return { connected: [...connectedProfileIds], catalogs: catalogs.size, active: activeProfileId, saved: sessionStorage.getItem(key) !== null };
		}, DB_KEY),
		waitForDb: () => page.waitForFunction(() => window.app.state.dbconn.connectedProfileIds.has('p1')),
		waitForAuthScreen: () => page.waitForFunction(() => !document.querySelector('#auth-screen').hidden),
		authForm: () => page.evaluate(() => ({
			submit: document.querySelector('#auth-submit').textContent,
			confirm: !document.querySelector('#auth-confirm-wrap').hidden
		}))
	};
}

const LOGIN = { submit: '접속 및 복호화', confirm: false };
const CONNECTED = { connected: ['p1'], catalogs: 1, active: 'p1', saved: true };
const SAVED_DB = { connectedIds: ['p1'], expandedIds: [], activeProfileId: 'p1' };

/** 세션이 만료된 뒤 화면을 조작해 401을 받고, 기존 암호로 다시 들어간다. */
async function expireAndLogin(app) {
	app.server.unlocked = false;
	await app.page.click('[data-tab="settings"]');
	await app.waitForAuthScreen();
	assert.deepEqual(await app.authForm(), LOGIN);
	app.calls.length = 0;
	await app.page.fill('#auth-password', 'master');
	await app.page.click('#auth-submit');
	await app.page.waitForFunction(() => !document.querySelector('#app-shell').hidden);
	assert.equal(app.calls[0], 'POST /api/auth/unlock');
}

test('잠금 해제된 채로 연 화면에서 세션이 만료되면 로그인 화면이 나온다', async t => {
	await expireAndLogin(await openApp(t));
});

test('최초 암호를 설정한 화면에서 세션이 만료되어도 로그인 화면이 나온다', async t => {
	const app = await openApp(t, { initialized: false, unlocked: false });
	assert.equal((await app.authForm()).confirm, true);
	await app.page.fill('#auth-password', 'master');
	await app.page.fill('#auth-confirm', 'master');
	await app.page.click('#auth-submit');
	await app.page.waitForFunction(() => !document.querySelector('#app-shell').hidden);
	await app.settle();
	assert.ok(app.calls.includes('POST /api/auth/setup'));
	await expireAndLogin(app);
});

test('마지막 SSH 탭을 닫아도 DB 연결 상태를 유지한다', async t => {
	const app = await openApp(t, { saved: { [VSSH_KEY]: { tabs: [SSH_TAB] }, [DB_KEY]: SAVED_DB } });
	await app.waitForDb();
	await app.page.click('[data-tab="vssh"]');
	await app.page.click('#view-vssh .term-tab .close-x');
	await app.page.waitForFunction(() => !window.app.state.vssh.tabs.length);
	assert.deepEqual(await app.dbState(), CONNECTED);
	await app.load();
	await app.waitForDb();
	assert.deepEqual(await app.dbState(), CONNECTED, '새로고침해도 복원된다');
});

test('SSH 탭을 복원하지 못해도 DB 연결 상태를 유지한다', async t => {
	const app = await openApp(t, { saved: { [VSSH_KEY]: { tabs: [{ ...SSH_TAB, sessionId: 'gone' }] }, [DB_KEY]: SAVED_DB } });
	await app.waitForDb();
	await app.page.waitForFunction(key => sessionStorage.getItem(key) === null, VSSH_KEY);
	assert.deepEqual(await app.dbState(), CONNECTED);
});
