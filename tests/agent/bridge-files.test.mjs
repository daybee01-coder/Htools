import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLocalWslBridge } from '../../src/agent/bridge.ts';
import { startServer, tempDir } from '../helpers/server.mjs';
import { readTree, startSshServer } from '../helpers/ssh-server.mjs';
import { openTerminal, until } from '../helpers/terminal.mjs';

async function startBridge(t) {
	const bridge = createLocalWslBridge({ port: 0 });
	const { url, port, token } = await bridge.start();
	t.after(() => bridge.close());
	const headers = { 'X-Htools-Agent-Token': token };
	const call = (path, body) => fetch(url + path, body === undefined
		? { headers }
		: { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: Buffer.isBuffer(body) ? body : JSON.stringify(body) });
	const api = async (path, body) => { const response = await call(path, body); return { status: response.status, data: await response.json() }; };
	const open = (path, query = {}) => openTerminal(t, `ws://127.0.0.1:${port}${path}?${new URLSearchParams({ token, ...query })}`);
	return { url, port, token, call, api, open };
}

function sampleTree(dir, name) {
	mkdirSync(join(dir, name, '하위', '빈 폴더'), { recursive: true });
	writeFileSync(join(dir, name, 'a.txt'), '가나다');
	writeFileSync(join(dir, name, '하위', 'b.bin'), randomBytes(100_000));
	return readTree(join(dir, name));
}

test('[B1-1] WebSocket도 토큰이 없거나 틀리면 거부한다', async t => {
	const { open } = await startBridge(t);
	for (const path of ['/ws/wsl', '/ws/ssh']) {
		for (const token of ['', 'wrong']) {
			const denied = open(path, { token, target: 'local' });
			await until(() => denied.error);
			assert.match(denied.error.message, /401/, `${path} ${token}`);
		}
	}
});

test('[B1-3] 나뉘어 온 프레임, 붙어 온 프레임과 64KB가 넘는 메시지를 처리한다', async t => {
	const { port, token } = await startBridge(t);
	const socket = await new Promise((done, fail) => {
		httpRequest({ port, host: '127.0.0.1', path: `/ws/wsl?target=local&token=${token}`, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': randomBytes(16).toString('base64'), 'Sec-WebSocket-Version': '13' } })
			.on('upgrade', (_response, upgraded) => done(upgraded)).on('error', fail).end();
	});
	t.after(() => socket.destroy());
	let received = Buffer.alloc(0);
	socket.on('data', data => { received = Buffer.concat([received, data]); });
	const frame = (payload, opcode = 1) => {
		const data = Buffer.from(payload);
		const mask = randomBytes(4);
		const header = data.length < 126 ? Buffer.from([0x80 | opcode, 0x80 | data.length]) : Buffer.alloc(data.length < 65536 ? 4 : 10);
		if (data.length >= 126) {
			header[0] = 0x80 | opcode;
			header[1] = 0x80 | (data.length < 65536 ? 126 : 127);
			if (data.length < 65536) header.writeUInt16BE(data.length, 2);
			else header.writeBigUInt64BE(BigInt(data.length), 2);
		}
		return Buffer.concat([header, mask, data.map((byte, index) => byte ^ mask[index & 3])]);
	};
	const input = data => frame(JSON.stringify({ type: 'input', data }));
	const file = join(tempDir(), 'size');
	for (const byte of input('echo spl"it"-한글\n')) {
		socket.write(Buffer.from([byte]));
		await new Promise(done => setImmediate(done));
	}
	await until(() => received.includes('split-한글'));
	// 한 줄은 터미널의 입력 한도(4096자)를 넘지 않게 나누고, 메시지 하나로 보낸다.
	const lines = Array.from({ length: 40 }, () => `${'x'.repeat(1999)}\n`).join('');
	socket.write(Buffer.concat([input(`stty -echo; cat > '${file}'\n`), input(`${lines}\x04`), input('echo do"ne"\n'), frame('ping!', 9)]));
	await until(() => received.includes('done'));
	assert.equal(readFileSync(file, 'utf8').length, 80_000);
	await until(() => received.includes(Buffer.concat([Buffer.from([0x8a, 5]), Buffer.from('ping!')])), 'ping에 답하지 않았다');
	socket.write(frame('', 8));
	await until(() => received.subarray(-2).equals(Buffer.from([0x88, 0])), '닫기에 답하지 않았다');
});

test('[B2-1] 탭을 닫으면 셸이 종료된다', async t => {
	const { api, open } = await startBridge(t);
	const pidOf = async terminal => {
		await terminal.waitStatus('connected');
		await until(() => { terminal.type('echo "pid=$$;"\n'); return /pid=(\d+);/.test(terminal.output); });
		return Number(/pid=(\d+);/.exec(terminal.output)[1]);
	};
	const gone = pid => until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, `셸 ${pid}이 남아 있다`);
	const byMessage = open('/ws/wsl', { target: 'local', terminalId: 'a' });
	const byApi = open('/ws/wsl', { target: 'local', terminalId: 'b' });
	const [first, second] = [await pidOf(byMessage), await pidOf(byApi)];
	byMessage.send({ type: 'close' });
	await byMessage.waitClosed();
	await gone(first);
	process.kill(second, 0);
	assert.equal((await api('/api/wsl/close', { terminalId: 'b' })).data.closed, true);
	await byApi.waitClosed();
	await gone(second);
	assert.equal((await api('/api/wsl/close', { terminalId: 'b' })).data.closed, false);
});

test('[B3-1][B3-2] WSL과 로컬 PC에 파일을 올리고 내려받는다', async t => {
	const { api, call } = await startBridge(t);
	const dir = tempDir();
	const data = randomBytes(200_000);
	for (const [name, prefix] of [['WSL', '/api/fs'], ['로컬', '/api/local-fs']]) {
		const path = join(dir, `${name} 파일.bin`);
		const query = new URLSearchParams({ target: 'local', path });
		const uploaded = await api(`${prefix}/upload?${query}`, data);
		assert.deepEqual([uploaded.status, uploaded.data.size], [200, data.length], name);
		assert.ok(readFileSync(path).equals(data), name);
		const response = await call(`${prefix}/download?${query}`);
		assert.ok(Buffer.from(await response.arrayBuffer()).equals(data), name);
		assert.match(response.headers.get('content-disposition'), new RegExp(encodeURIComponent(`${name} 파일.bin`)));
		assert.equal((await api(`${prefix}/download?${new URLSearchParams({ target: 'local', path: join(dir, '없음') })}`)).status, 400);
	}
});

test('[B3-3] 로컬과 WSL 사이에 폴더째 복사한다', async t => {
	const { api } = await startBridge(t);
	const dir = tempDir();
	for (const name of ['wsl', 'back']) mkdirSync(join(dir, name));
	const expected = sampleTree(dir, '자료');
	const sent = await api('/api/local-fs/transfer-to-wsl', { localPath: join(dir, '자료'), wslTarget: 'local', remoteDir: join(dir, 'wsl') });
	assert.equal(sent.data.destPath, join(dir, 'wsl', '자료'));
	assert.deepEqual(readTree(join(dir, 'wsl', '자료')), expected);
	const returned = await api('/api/local-fs/transfer-from-wsl', { localDir: join(dir, 'back'), wslTarget: 'local', remotePath: join(dir, 'wsl', '자료') });
	assert.equal(returned.data.destPath, join(dir, 'back', '자료'));
	assert.deepEqual(readTree(join(dir, 'back', '자료')), expected);
});

test('[B3-4] 로컬과 SSH 서버 사이에 폴더째 주고받는다', async t => {
	const { api } = await startBridge(t);
	const [dir, root] = [tempDir(), tempDir()];
	const { session } = await startSshServer(t, { root });
	for (const path of [join(root, '받은 곳'), join(dir, 'back')]) mkdirSync(path);
	const expected = sampleTree(dir, '자료');
	const sent = await api('/api/local-fs/transfer-to-ssh', { session, localPath: join(dir, '자료'), remoteDir: '/받은 곳' });
	assert.deepEqual([sent.status, sent.data.ok], [200, true]);
	assert.deepEqual(readTree(join(root, '받은 곳', '자료')), expected);
	const returned = await api('/api/local-fs/transfer-from-ssh', { session, localDir: join(dir, 'back'), remotePath: '/받은 곳/자료' });
	assert.equal(returned.status, 200);
	assert.deepEqual(readTree(join(dir, 'back', '자료')), expected);
	assert.equal((await api('/api/local-fs/transfer-to-ssh', { localPath: dir, remoteDir: '/' })).status, 400, '세션 정보가 없다');
});

test('[B2-2] SSH에 접속해 입출력하고 다시 붙으며, 준비 티켓은 한 번만 쓴다', async t => {
	const { api, open } = await startBridge(t);
	const { session, shells } = await startSshServer(t, { root: tempDir() });
	const { ticketId } = (await api('/api/ssh/prepare', { session: { ...session, id: 's1' } })).data;
	const first = open('/ws/ssh', { ticketId, terminalId: 'tab' });
	await first.waitStatus('connected');
	await until(() => { first.type('MARK=bridge; echo hello-$MARK\n'); return first.output.includes('hello-bridge'); });
	const reused = open('/ws/ssh', { ticketId, terminalId: 'other' });
	assert.match((await reused.waitStatus('error')).message, /티켓/);
	await reused.waitClosed();
	first.ws.close();
	const second = open('/ws/ssh', { terminalId: 'tab' });
	assert.equal((await second.waitStatus('connected')).reattached, true);
	await second.waitFor('hello-bridge');
	second.type('echo again-$MARK\n');
	await second.waitFor('again-bridge');
	assert.equal(shells.size, 1);
	assert.equal((await api('/api/ssh/close', { terminalId: 'tab' })).data.closed, true);
	await second.waitClosed();
	await until(() => shells.size === 0);
	assert.equal((await api('/api/ssh/prepare', { session: {} })).status, 400);
});

test('[B3-5] SFTP가 서버 직접 연결과 같은 결과를 낸다', async t => {
	const bridge = await startBridge(t);
	const app = await startServer(t);
	const run = async direct => {
		const root = tempDir();
		const { session } = await startSshServer(t, { root });
		writeFileSync(join(root, 'a.txt'), '본문');
		const { id } = direct ? (await app.api('POST', '/api/vssh/sessions', session)).data : { id: 's' };
		const results = [];
		const step = async (action, values, method = 'POST') => {
			const response = !direct
				? await bridge.api(`/api/ssh/sftp/${action}`, { session: { ...session, id }, ...values })
				: method === 'GET'
					? await app.api('GET', `/api/vssh/sftp/${action}?${new URLSearchParams({ sessionId: id, ...values })}`)
					: await app.api('POST', `/api/vssh/sftp/${action}`, { sessionId: id, ...values });
			results.push([action, response.status, JSON.parse(JSON.stringify(response.data, (key, value) => key === 'mtime' ? undefined : value))]);
		};
		await step('mkdir', { path: '/폴더' });
		await step('mkdir', { path: '/폴더' });
		await step('rename', { oldPath: '/a.txt', newPath: '/폴더/b.txt' });
		await step('write-text', { path: '/폴더/c.txt', content: '새 글' });
		await step('read-text', { path: '/폴더/b.txt' }, 'GET');
		await step('read-text', { path: '/없음' }, 'GET');
		await step('list', { path: '/폴더' }, 'GET');
		const data = randomBytes(1000);
		const query = new URLSearchParams({ sessionId: id, path: '/폴더/올림.bin' });
		const uploaded = direct
			? await fetch(`${app.base}/api/vssh/sftp/upload?${query}`, { method: 'POST', body: data, headers: { Authorization: `Bearer ${app.token}` } })
			: await bridge.call(`/api/ssh/sftp/upload?${query}`, data);
		results.push(await uploaded.json());
		const downloaded = direct
			? await fetch(`${app.base}/api/vssh/sftp/download?${query}`, { headers: { Authorization: `Bearer ${app.token}` } })
			: await bridge.call('/api/ssh/sftp/download', { sessionId: id, path: '/폴더/올림.bin' });
		assert.ok(Buffer.from(await downloaded.arrayBuffer()).equals(data));
		await step('delete', { path: '/폴더', isDirectory: true });
		await step('list', { path: '/' }, 'GET');
		return results;
	};
	const direct = await run(true);
	assert.deepEqual(await run(false), direct);
	assert.deepEqual(direct.at(-1)[2], { path: '/', entries: [] });
});
