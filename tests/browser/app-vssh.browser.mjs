import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drag, until } from '../helpers/app.mjs';
import { openVssh } from '../helpers/vssh.mjs';
import { SSH_PASSWORD, SSH_USER } from '../helpers/ssh-server.mjs';

const tree = async ({ api }) => (await api('GET', '/api/vssh/tree')).data;

test('[T1-1] 연결 종류와 인증 방식에 맞는 칸만 보이고, 저장한 세션으로 접속한다', async t => {
	const app = await openVssh(t);
	const { page, modal, toast, ssh, connect, run } = app;
	await page.click('#vssh-add-session');
	const visible = () => modal.locator('form :is(input, select, textarea)').evaluateAll(list => list.filter(input => input.offsetParent).map(input => input.name).join());
	assert.equal(await visible(), 'sessionName,sessionType,hostName,portNumber,userName,authMethod,password,useLocalBridge');
	await modal.locator('[name="authMethod"]').selectOption('openssh-key');
	assert.equal(await visible(), 'sessionName,sessionType,hostName,portNumber,userName,authMethod,privateKey,passphrase,useLocalBridge');
	await modal.locator('[name="sessionType"]').selectOption('wsl');
	assert.equal(await visible(), 'sessionName,sessionType,wslTarget');
	await modal.locator('[name="sessionType"]').selectOption('ssh');
	await modal.locator('[name="authMethod"]').selectOption('password');
	for (const [name, value] of Object.entries({ sessionName: '화면 등록', hostName: '127.0.0.1', portNumber: String(ssh.port), userName: SSH_USER, password: SSH_PASSWORD })) {
		await modal.locator(`[name="${name}"]`).fill(value);
	}
	await modal.locator('[type="submit"]').click();
	await toast('세션을 암호화 파일에 저장했습니다.');
	await connect('화면 등록');
	await run('echo ok-$((40+2))', 'ok-42');
});

test('[T1-1] 암호를 비워 두고 수정해도 접속되고, 확인 뒤에 삭제한다', async t => {
	const app = await openVssh(t);
	const { page, menu, modal, row, toast, connect } = app;
	await menu(row('서버'), '세션 편집');
	assert.equal(await modal.locator('[name="password"]').inputValue(), '');
	await modal.locator('[name="sessionName"]').fill('새 이름');
	await modal.locator('[type="submit"]').click();
	await toast('저장');
	await connect('새 이름');
	await menu(row('새 이름'), '세션 삭제');
	await modal.locator('button', { hasText: '취소' }).click();
	assert.equal((await tree(app)).sessions.length, 1);
	await menu(row('새 이름'), '세션 삭제');
	await modal.locator('button', { hasText: '삭제' }).last().click();
	await until(async () => (await tree(app)).sessions.length === 0);
	await page.locator('#vssh-tree', { hasText: '등록된 SSH 세션이 없습니다.' }).waitFor();
});

test('[T1-2] 폴더를 만들고 이름을 바꾸고, 확인 뒤에 안의 세션과 함께 지운다', async t => {
	const app = await openVssh(t);
	const { page, menu, modal, row } = app;
	await page.click('#vssh-add-folder');
	await modal.locator('input').fill('운영');
	await page.keyboard.press('Enter');
	await menu(row('운영'), '폴더 이름 변경');
	await modal.locator('input').fill('개발');
	await page.keyboard.press('Enter');
	await row('개발').waitFor();
	await drag(page, row('서버'), row('개발'));
	await until(async () => { const { folders, sessions } = await tree(app); return sessions[0].parentId === folders[0].id; });
	await menu(row('개발'), '폴더 삭제');
	assert.match(await modal.innerText(), /“개발” 폴더와 하위 세션을 삭제할까요/);
	await page.keyboard.press('Escape');
	assert.equal((await tree(app)).folders.length, 1);
	await menu(row('개발'), '폴더 삭제');
	await modal.locator('button', { hasText: '삭제' }).last().click();
	await until(async () => { const { folders, sessions } = await tree(app); return !folders.length && !sessions.length; });
	await page.locator('#vssh-tree', { hasText: '등록된 SSH 세션이 없습니다.' }).waitFor();
});

test('[T1-3] 이름과 호스트로 검색하고 접힌 폴더 안도 찾는다', async t => {
	const { page, row } = await openVssh(t, {
		prepare: async ({ api }) => {
			const folder = (await api('POST', '/api/vssh/folders', { name: '폴더' })).data;
			await api('POST', '/api/vssh/sessions', { sessionName: '배치', hostName: 'batch.example', userName: 'u', parentId: folder.id });
		}
	});
	const names = () => page.locator('#vssh-tree [data-vssh-session-id] .tree-name').allTextContents();
	await row('폴더').click();
	assert.deepEqual(await names(), ['서버']);
	await page.fill('#vssh-search', 'BATCH.ex');
	assert.deepEqual(await names(), ['배치']);
	await page.fill('#vssh-search', '서');
	assert.deepEqual(await names(), ['서버']);
});

test('[T1-3] 세션을 복사하고 잘라내 붙인다', async t => {
	const app = await openVssh(t, { prepare: ({ api }) => api('POST', '/api/vssh/folders', { name: '폴더' }) });
	const { menu, row, connect } = app;
	await menu(row('서버'), '세션 잘라내기');
	await menu(row('폴더'), '세션 붙여넣기');
	await until(async () => { const { folders, sessions } = await tree(app); return sessions.length === 1 && sessions[0].parentId === folders[0].id; });
	await connect();
	await menu(row('서버'), '세션 복사');
	await menu(row('폴더'), '세션 붙여넣기');
	await row('서버 복사본').waitFor();
	assert.equal((await tree(app)).sessions.length, 2);
});

test('[T1-3] 복사해 붙인 세션도 저장된 암호로 접속한다', { todo: '발견한 버그: 복사본에 암호와 키가 빠져 접속되지 않는다' }, async t => {
	const { menu, row, connect } = await openVssh(t, { prepare: ({ api }) => api('POST', '/api/vssh/folders', { name: '폴더' }) });
	await menu(row('서버'), '세션 복사');
	await menu(row('폴더'), '세션 붙여넣기');
	await row('서버 복사본').waitFor();
	await connect('서버 복사본');
});

test('[T1-3] 고른 세션을 Enter로 연결한다', async t => {
	const { page, row, sockets, tabs } = await openVssh(t);
	await row('서버').click();
	await page.keyboard.press('Enter');
	await until(() => sockets[0]?.state === 'connected');
	assert.equal(await tabs.count(), 1);
});

test('[T2-1] 암호가 틀리면 상태 줄에 이유를 보여준다', { todo: '발견한 버그: 이유가 바로 "연결 종료됨"으로 덮인다' }, async t => {
	const { page, row } = await openVssh(t, { prepare: ({ api, session }) => api('PUT', `/api/vssh/sessions/${session.id}`, { ...session, password: 'wrong' }) });
	await row('서버').dblclick();
	await page.locator('.vssh-terminal-stage .status-strip:visible', { hasText: /오류|실패|authentication/i }).waitFor();
});

test('[T2-2] 새로고침하면 같은 셸에 다시 붙고, 다시 연결은 새 셸을 연다', async t => {
	const app = await openVssh(t);
	const { page, connect, run, sockets, ssh, menu, tabs } = app;
	await connect();
	await run('NAME=kept; echo first-$NAME', 'first-kept');
	await page.reload();
	await until(() => sockets.length === 2 && sockets[1].output.includes('first-kept'), '이전 출력이 없다');
	await page.locator('.xterm-host').click();
	await run('echo again-$NAME', 'again-kept');
	assert.equal(ssh.shells.size, 1, '새 셸을 띄우지 않는다');
	await menu(tabs, '다시 연결');
	await until(() => sockets.length === 3 && sockets[2].state === 'connected');
	await page.locator('.xterm-host').click();
	await run('echo "new[$NAME]"', 'new[]');
	await until(() => ssh.shells.size === 1, '이전 셸이 남았다');
});

test('[T2-4][T2-5] 브리지로 로컬 셸을 열고, 브리지가 없으면 연결 안내를 보여준다', async t => {
	const app = await openVssh(t, { bridge: 'unset', prepare: ({ api }) => api('POST', '/api/vssh/sessions', { sessionType: 'wsl', wslTarget: 'local', sessionName: '로컬 셸' }) });
	const { page, modal, row, bridge, sockets } = app;
	await row('로컬 셸').dblclick();
	await modal.locator('#m-bridge-url').fill(bridge.url);
	await modal.locator('#m-bridge-token').fill('wrong-token');
	await modal.locator('[type="submit"]').click();
	await modal.locator('#m-bridge-err:visible', { hasText: /토큰/ }).waitFor();
	await modal.locator('#m-bridge-token').fill(bridge.token);
	await modal.locator('[type="submit"]').click();
	await until(() => sockets[0]?.state === 'connected');
	assert.match(sockets[0].url, /\/ws\/wsl\?target=local/);
	await page.locator('.xterm-host').click();
	await app.run('echo shell-$((1+1))', 'shell-2');
});

test('[T2-4] 찾은 배포판을 목록에 한 번만 더하고, 지운 것은 다시 넣지 않는다', async t => {
	const { page, modal, menu, row, bridge } = await openVssh(t, {
		bridge: true,
	});
	const names = () => page.locator('#vssh-tree [data-vssh-session-id] .tree-name').allTextContents();
	await page.locator('#vssh-tree .tree-row', { hasText: 'Local (' }).waitFor();
	await page.route(`${bridge.url}/api/wsl/distros`, route => route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { targets: [{ id: 'Ubuntu', name: 'WSL: Ubuntu' }, { id: 'Debian', name: 'WSL: Debian' }] } }));
	await page.click('#vssh-refresh-tree');
	await row('WSL: Debian').waitFor();
	const before = await names();
	await menu(row('WSL: Ubuntu'), '세션 삭제');
	await modal.locator('button', { hasText: '삭제' }).last().click();
	await row('WSL: Ubuntu').waitFor({ state: 'detached' });
	await page.click('#vssh-refresh-tree');
	await page.waitForLoadState('networkidle');
	assert.deepEqual(await names(), before.filter(name => name !== 'WSL: Ubuntu'));
});

test('[T2-5] 세션의 브리지 사용 여부에 따라 서버와 내 PC로 연결 경로가 갈린다', async t => {
	const { connect, run, bridge, base, menu, row, modal, toast, page } = await openVssh(t, { bridge: true });
	const direct = await connect();
	assert.equal(new URL(direct.url).host, new URL(base).host);
	await menu(row('서버'), '세션 편집');
	await modal.locator('[name="useLocalBridge"]').check();
	await modal.locator('[type="submit"]').click();
	await toast('저장');
	const viaBridge = await connect();
	assert.equal(new URL(viaBridge.url).host, new URL(bridge.url).host);
	await run('echo via-$((3*3))', 'via-9');
	await page.locator('#sftp-list').waitFor();
});

test('[T3-1] 탭을 전환해도 출력이 남고, 닫으면 그 탭만 닫힌다', async t => {
	const { page, connect, run, tabs, sockets } = await openVssh(t);
	const first = await connect();
	await run('echo one-$((1+0))', 'one-1');
	const second = await connect();
	await run('echo two-$((1+1))', 'two-2');
	await tabs.nth(0).click();
	await page.locator('.xterm-rows', { hasText: 'one-1' }).waitFor();
	assert.equal(await page.locator('.xterm-rows', { hasText: 'two-2' }).count(), 0);
	await tabs.nth(1).click();
	await page.locator('.xterm-rows', { hasText: 'two-2' }).waitFor();
	await tabs.nth(0).locator('.close-x').click();
	assert.equal(await tabs.count(), 1);
	await until(() => first.closed);
	assert.equal(second.closed, false);
	await page.locator('.xterm-host').click();
	await run('echo still-$((2+1))', 'still-3', second);
	assert.equal(sockets.length, 2);
});

test('[T3-1][T3-2] 메뉴와 끌기로 나누면 터미널 크기를 다시 맞추고 원격에도 알린다', async t => {
	const { page, connect, menu, tabs, ssh } = await openVssh(t);
	await connect();
	await connect();
	const cols = () => ssh.state.sizes.at(-1)[0];
	await page.click('#sftp-close-panel');
	const panes = page.locator('.vssh-pane');
	const wide = cols();
	await menu(tabs.nth(1), '오른쪽으로 분할');
	await until(async () => await panes.count() === 2);
	await until(() => cols() < wide * 0.7, `좁아지지 않았다 ${wide}→${cols()}`);
	await drag(page, tabs.nth(1), panes.nth(0).locator('.vssh-pane-body'), { x: 0.5, y: 0.5 });
	await until(async () => await panes.count() === 1);
	await until(() => cols() > wide * 0.9, `다시 넓어지지 않았다 ${cols()}`);
	const rows = ssh.state.sizes.at(-1)[1];
	await drag(page, tabs.nth(1), panes.nth(0).locator('.vssh-pane-body'), { x: 0.5, y: 0.95 });
	await until(async () => await panes.count() === 2);
	assert.equal(await page.locator('.vssh-split-container.vertical').count(), 1);
	await until(() => ssh.state.sizes.at(-1)[1] < rows);
});

test('[T4-3] 동시 입력을 켠 탭에만 입력하고, 끊긴 탭에는 보내지 않는다', async t => {
	const { page, connect, tabs, run, menu, toast } = await openVssh(t);
	const [one, two, three] = [await connect(), await connect(), await connect()];
	await tabs.nth(2).click();
	await tabs.nth(0).click({ modifiers: ['Shift'] });
	assert.equal(await page.locator('.broadcast-badge').innerText(), '동시 입력 2');
	await run('echo both-$((5+5))', 'both-10', one);
	await until(() => three.output.includes('both-10'));
	assert.equal(two.input, '');
	await tabs.nth(1).click();
	await page.locator('.xterm-host').click();
	await run('echo alone-$((5+6))', 'alone-11', two);
	assert.doesNotMatch(one.input + three.input, /alone/);
	await menu(tabs.nth(1), '전체 활성화');
	await toast('전체 SSH 탭(3개) 동시 입력을 활성화했습니다.');
	await tabs.nth(0).locator('.close-x').click();
	await tabs.nth(0).click();
	await page.locator('.xterm-host').click();
	await run('echo rest-$((6+6))', 'rest-12', two);
	await until(() => three.output.includes('rest-12'));
	assert.doesNotMatch(one.input, /rest/);
	await page.locator('.broadcast-badge').click();
	assert.equal(await page.locator('.broadcast-active').count(), 0);
});

test('[T4-4] Ctrl+V·우클릭으로 여러 줄을 붙이고 선택하면 복사한다', async t => {
	const { page, connect, setClipboard, clipboard, sockets } = await openVssh(t);
	const socket = await connect();
	for (const [name, paste] of [['key', () => page.keyboard.press('Control+v')], ['menu', () => page.locator('.xterm-host').click({ button: 'right' })]]) {
		await setClipboard(`echo ${name}-$((1+1))\necho ${name}-한글\n`);
		await page.locator('.xterm-host').click();
		await paste();
		await until(() => socket.output.includes(`${name}-2`) && socket.output.includes(`${name}-한글`), `${name} 붙여넣기`);
		assert.equal(socket.input.split(`echo ${name}-한글`).length, 2, '한 번만 붙인다');
	}
	await page.locator('.xterm-rows', { hasText: 'menu-2' }).waitFor();
	const line = page.locator('.xterm-rows > div', { hasText: 'menu-2' });
	const box = await line.boundingBox();
	await page.mouse.move(box.x + 1, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
	await page.mouse.up();
	await until(async () => (await clipboard()).trim() === 'menu-2');
	assert.equal(sockets.length, 1);
});

test('[T4-4] 휴대폰 크기에서는 붙여넣기 버튼과 특수 키를 쓴다', async t => {
	const { page, sockets, setClipboard } = await openVssh(t, {
		context: { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }
	});
	await page.evaluate(() => document.querySelector('#vssh-tree [data-vssh-session-id]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
	await until(() => sockets[0]?.state === 'connected');
	await setClipboard('echo button-$((4+4))\n');
	await page.click('#vssh-paste-btn');
	await until(() => sockets[0].output.includes('button-8'));
	await page.locator('#vssh-mobile-keys button', { hasText: 'Ctrl+C' }).click();
	await until(() => sockets[0].input.endsWith('\x03'));
});

for (const [name, hasTmp] of [['/tmp에 올린다', true], ['/tmp에 못 올리면 현재 SFTP 폴더에 올린다', false]]) {
	test(`[T4-5] 이미지를 붙여넣으면 경로를 입력하고 ${name}`, async t => {
		const { page, connect, toast, files } = await openVssh(t, { prepare: async ({ remote }) => {
			const { mkdirSync } = await import('node:fs');
			mkdirSync(`${remote}/${hasTmp ? 'tmp' : 'work'}`);
		} });
		const socket = await connect();
		if (!hasTmp) {
			await page.locator('#sftp-list .sftp-row', { hasText: 'work' }).dblclick();
			await until(async () => await page.inputValue('#sftp-path') === '/work');
		}
		await page.locator('.xterm-host').evaluate(host => {
			const transfer = new DataTransfer();
			transfer.items.add(new File(['이미지 바이트'], 'image.png', { type: 'image/png' }));
			host.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
		});
		await toast('이미지를 붙여넣었습니다');
		const [[path, content]] = Object.entries(files());
		assert.match(path, hasTmp ? /^\/tmp\/.+\.png$/ : /^\/work\/.+\.png$/);
		assert.equal(Buffer.from(content, 'hex').toString(), '이미지 바이트');
		assert.ok(socket.input.includes(path));
	});
}

test('[T4-5] 파일을 터미널에 끌어 놓으면 올리고 경로를 입력한다', async t => {
	const { page, connect, toast, files } = await openVssh(t, { prepare: async ({ remote }) => (await import('node:fs')).mkdirSync(`${remote}/tmp`) });
	const socket = await connect();
	await page.locator('.vssh-pane-body').evaluate(body => {
		const transfer = new DataTransfer();
		transfer.items.add(new File(['하나'], 'a.txt'));
		transfer.items.add(new File(['둘'], 'b c.txt'));
		body.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
	});
	await toast('2개 파일을 업로드하고');
	const paths = Object.keys(files());
	assert.equal(paths.length, 2);
	for (const path of paths) assert.ok(socket.input.includes(path), path);
});

test('[C2-7][T4-4] 클립보드 읽기가 막혀도 오류 없이 아무것도 붙이지 않는다', async t => {
	const { page, connect, run } = await openVssh(t);
	const socket = await connect();
	await page.evaluate(() => {
		for (const name of ['read', 'readText']) navigator.clipboard[name] = () => Promise.reject(new DOMException('막힘', 'NotAllowedError'));
	});
	await page.locator('.xterm-host').click({ button: 'right' });
	await page.waitForTimeout(200);
	assert.equal(socket.input, '');
	await run('echo ok-$((1+1))', 'ok-2');
});
