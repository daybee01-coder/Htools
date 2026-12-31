import assert from 'node:assert/strict';
import { after, before } from 'node:test';
import { chromium } from 'playwright-core';
import { createLocalWslBridge } from '../../src/agent/bridge.ts';
import { PASSWORD, startServer, tempDir } from './server.mjs';
import { startSshServer } from './ssh-server.mjs';

export { until } from './terminal.mjs';

let browser;
before(async () => {
	browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
});
after(() => browser?.close());

/**
 * 빌드한 화면을 실제 서버에 붙여 연다. SSH와 로컬 브리지도 실제로 띄운다.
 * prepare에서 서버 자료를 미리 넣고, ssh를 켜면 '서버' 세션을, bridge를 켜면 연결된 로컬 브리지를 준비한다.
 */
export async function openApp(t, { prepare, ssh = false, bridge = false, unlock = true, storage = {}, context: contextOptions = {}, expectErrors = false, tab } = {}) {
	const app = { errors: [] };
	// 정리는 등록한 순서대로 실행된다. 열린 화면이 있으면 서버가 닫히지 않으므로 화면을 먼저 닫는다.
	t.after(async () => {
		await app.context?.close();
		if (!expectErrors) assert.deepEqual(app.errors, [], '화면에서 난 오류');
	});
	const server = await startServer(t);
	Object.assign(app, server);
	if (ssh) {
		app.remote = tempDir('htools-remote-');
		app.ssh = await startSshServer(t, { root: app.remote, ...ssh === true ? {} : ssh });
		app.session = (await server.api('POST', '/api/vssh/sessions', { ...app.ssh.session, sessionName: '서버', useLocalBridge: false })).data;
	}
	if (bridge) {
		const agent = createLocalWslBridge({ port: 0 });
		app.bridge = await agent.start();
		t.after(() => agent.close());
		app.local = tempDir('htools-local-');
		if (bridge !== 'unset') Object.assign(storage, { 'htools.localBridge.url': app.bridge.url, 'htools.localBridge.token': app.bridge.token });
	}
	await prepare?.(app);
	const context = app.context = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block', reducedMotion: 'reduce', ...contextOptions });
	await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.base });
	await context.addInitScript(entries => { for (const [key, value] of Object.entries(entries)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value); }, storage);
	if (unlock) assert.equal((await context.request.post(`${server.base}/api/auth/unlock`, { data: { masterPassword: PASSWORD } })).status(), 200);
	const page = await context.newPage();
	page.setDefaultTimeout(8000);
	page.on('pageerror', error => app.errors.push(error.message));
	Object.assign(app, {
		page,
		open: async (query = '') => {
			await page.goto(`${server.base}/${query}`);
			await page.waitForFunction(() => document.querySelector('#auth-screen').hidden !== document.querySelector('#app-shell').hidden);
			await page.waitForLoadState('networkidle');
		},
		go: name => page.click(`.activitybar [data-tab="${name}"]`),
		menu: async (target, label) => {
			if (target) await (typeof target === 'string' ? page.locator(target).first() : target).click({ button: 'right' });
			await page.locator('#context-menu button').filter({ has: page.locator(`span:text-is("${label}")`) }).click();
		},
		toast: text => page.locator('#toast:not([hidden])', { hasText: text }).waitFor(),
		modal: page.locator('#modal-backdrop .modal-dialog'),
		clipboard: () => page.evaluate(() => navigator.clipboard.readText()),
		setClipboard: text => page.evaluate(value => navigator.clipboard.writeText(value), text)
	});
	if (tab) await context.addInitScript(name => { if (!sessionStorage.getItem('htools.activeTab')) sessionStorage.setItem('htools.activeTab', name); }, tab);
	await app.open();
	return app;
}

/** HTML5 끌어 놓기를 실제 마우스로 한다. to는 대상 안의 비율 위치다. */
export async function drag(page, source, target, { x = 0.5, y = 0.5 } = {}) {
	const from = await source.boundingBox();
	await page.mouse.move(from.x + Math.min(from.width / 2, 40), from.y + from.height / 2);
	await page.mouse.down();
	const to = await target.boundingBox();
	const point = [to.x + to.width * x, to.y + to.height * y];
	await page.mouse.move(from.x + Math.min(from.width / 2, 40) + 8, from.y + from.height / 2 + 4, { steps: 2 });
	await page.mouse.move(...point, { steps: 6 });
	await page.mouse.move(point[0] + 1, point[1]);
	await page.mouse.up();
}

/** 분할선을 dx, dy만큼 끈다. */
export async function pull(page, splitter, dx, dy) {
	const box = await splitter.boundingBox();
	const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + dx, y + dy, { steps: 4 });
	await page.mouse.up();
}

