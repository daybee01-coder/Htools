import { readTree } from './ssh-server.mjs';
import { openApp, until } from './app.mjs';

/** 실제 SSH 서버에 붙은 VSsh 화면을 연다. 터미널 입출력은 WebSocket에서 읽는다. */
export async function openVssh(t, options = {}) {
	const app = await openApp(t, { ssh: true, tab: 'vssh', ...options });
	const { page } = app;
	const sockets = [];
	page.on('websocket', ws => {
		const socket = { url: ws.url(), output: '', input: '', state: '', closed: false };
		sockets.push(socket);
		ws.on('framereceived', ({ payload }) => {
			const message = JSON.parse(payload);
			if (message.type === 'output') socket.output += message.data;
			if (message.type === 'status') socket.state = message.state;
		});
		ws.on('framesent', ({ payload }) => {
			const message = JSON.parse(payload);
			if (message.type === 'input') socket.input += message.data;
		});
		ws.on('close', () => { socket.closed = true; });
	});
	const row = name => page.locator('#vssh-tree .tree-row', { has: page.locator(`.tree-name:text-is("${name}")`) });
	const tabs = page.locator('#vssh-panes-root .term-tab');
	return Object.assign(app, {
		sockets, row, tabs,
		connect: async (name = '서버') => {
			const count = sockets.length;
			await row(name).dblclick();
			await until(() => sockets[count]?.state === 'connected', '연결되지 않았다');
			await page.waitForTimeout(150);
			return sockets[count];
		},
		/** 켜진 터미널에 명령을 치고 출력을 기다린다. */
		run: async (command, expected, socket = sockets.at(-1)) => {
			await page.keyboard.type(`${command}\n`);
			if (expected) await until(() => expected instanceof RegExp ? expected.test(socket.output) : socket.output.includes(expected), `출력이 없다: ${expected}`);
		},
		files: () => readTree(app.remote, ''),
		names: list => page.locator(`${list} .sftp-row .sftp-name-text`).allTextContents()
	});
}
