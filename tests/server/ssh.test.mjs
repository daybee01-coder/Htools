import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import ssh2 from 'ssh2';
import { startServer, tempDir } from '../helpers/server.mjs';
import { startSshServer } from '../helpers/ssh-server.mjs';
import { openTerminal, until } from '../helpers/terminal.mjs';

/** 앱 서버와 SSH 서버를 함께 띄우고, SSH 서버를 가리키는 세션을 등록한다. */
async function setup(t, { sshOptions = {}, session = {} } = {}) {
	const root = tempDir('htools-sshd-');
	const ssh = await startSshServer(t, { root, ...sshOptions });
	const app = await startServer(t);
	const { id } = (await app.api('POST', '/api/vssh/sessions', { ...ssh.session, ...session })).data;
	const open = (query = {}) => openTerminal(t, `ws://127.0.0.1:${app.port}/ws/ssh?${new URLSearchParams({ sessionId: id, session: app.token, ...query })}`);
	const live = async () => (await app.api('GET', '/api/vssh/terminals')).data.terminals;
	return { ...app, root, ssh, id, open, live };
}

/** RSA 개인 키를 PuTTY(ppk v2, 암호 없음) 형식으로 만든다. */
function toPpk({ privateKey, publicBlob }) {
	const jwk = privateKey.export({ format: 'jwk' });
	const string = value => { const length = Buffer.alloc(4); length.writeUInt32BE(value.length); return Buffer.concat([length, value]); };
	const mpint = value => { const bytes = Buffer.from(value, 'base64url'); return string(bytes[0] & 0x80 ? Buffer.concat([Buffer.alloc(1), bytes]) : bytes); };
	const secret = Buffer.concat([jwk.d, jwk.p, jwk.q, jwk.qi].map(mpint));
	const mac = createHmac('sha1', createHash('sha1').update('putty-private-key-file-mac-key').digest())
		.update(Buffer.concat(['ssh-rsa', 'none', 'test'].map(text => string(Buffer.from(text))).concat(string(publicBlob), string(secret)))).digest('hex');
	const lines = data => { const rows = data.toString('base64').match(/.{1,64}/g); return [rows.length, ...rows].join('\n'); };
	return `PuTTY-User-Key-File-2: ssh-rsa\nEncryption: none\nComment: test\nPublic-Lines: ${lines(publicBlob)}\nPrivate-Lines: ${lines(secret)}\nPrivate-MAC: ${mac}\n`;
}

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const rsaPem = rsa.privateKey.export({ type: 'pkcs1', format: 'pem' });
const rsaKey = ssh2.utils.parseKey(rsaPem);
const rsaPublic = `ssh-rsa ${rsaKey.getPublicSSH().toString('base64')}`;
const encrypted = ssh2.utils.generateKeyPairSync('ed25519', { cipher: 'aes256-ctr', passphrase: 'key-pass', rounds: 4 });

for (const [name, sshOptions, session] of [
	['암호', {}, {}],
	['대화형', { auth: ['keyboard-interactive'] }, {}],
	['OpenSSH 키', { auth: ['publickey'], publicKey: encrypted.public }, { authMethod: 'openssh-key', privateKey: encrypted.private, passphrase: 'key-pass', password: '' }],
	['PPK 키', { auth: ['publickey'], publicKey: rsaPublic }, { authMethod: 'ppk', privateKey: toPpk({ privateKey: rsa.privateKey, publicBlob: rsaKey.getPublicSSH() }), password: '' }]
]) {
	test(`[T2-1] ${name} 인증으로 접속해 명령 결과를 받는다`, async t => {
		const { open } = await setup(t, { sshOptions, session });
		const terminal = open();
		await terminal.waitStatus('connected');
		await until(() => { terminal.type('echo result-$((40+2))\n'); return terminal.output.includes('result-42'); });
	});
}

test('[T2-1] 암호가 틀리면 오류를 알리고, 연결할 때 입력한 암호를 우선한다', async t => {
	const { open, live, ssh } = await setup(t, { session: { password: 'wrong' } });
	const failed = open();
	assert.match((await failed.waitStatus('error')).message, /SSH 오류/);
	await failed.waitClosed();
	assert.deepEqual(await live(), []);
	await open({ password: ssh.session.password }).waitStatus('connected');
});

test('[T2-1] 한글이 나뉘어 와도 깨지지 않는다', async t => {
	const { open } = await setup(t);
	const terminal = open();
	await terminal.waitStatus('connected');
	await until(() => { terminal.type('echo ready\n'); return terminal.output.includes('ready'); });
	terminal.type("printf 'A\\355'; sleep 0.1; printf '\\225'; sleep 0.1; printf '\\234B\\n'\n");
	await terminal.waitFor('A한B');
	assert.doesNotMatch(terminal.output, /\ufffd/);
});

test('[T2-1] 로그인하지 않으면 터미널을 열지 않고, 창 크기를 원격에 전달한다', async t => {
	const { open, ssh } = await setup(t);
	const denied = open({ session: 'wrong' });
	await until(() => denied.error);
	assert.match(denied.error.message, /401/);
	assert.equal(ssh.sizes.length, 0);
	const terminal = open();
	await terminal.waitStatus('connected');
	await until(() => { terminal.send({ type: 'resize', cols: 132, rows: 43 }); return ssh.sizes.some(([cols, rows]) => cols === 132 && rows === 43); });
});

test('[T2-2] 같은 터미널로 다시 붙으면 같은 셸에서 이전 출력을 보여준다', async t => {
	const { open, live, ssh } = await setup(t);
	const first = open({ terminalId: 'tab-1' });
	await first.waitStatus('connected');
	await until(() => { first.type('MARK=same-shell; echo saved-$MARK\n'); return first.output.includes('saved-same-shell'); });
	first.ws.close();
	await until(async () => (await live())[0]?.attached === false);
	const second = open({ terminalId: 'tab-1' });
	assert.equal((await second.waitStatus('connected')).reattached, true);
	await second.waitFor('saved-same-shell');
	second.type('echo again-$MARK\n');
	await second.waitFor('again-same-shell');
	assert.equal(ssh.shells.size, 1);
	const third = open({ terminalId: 'tab-1', reconnect: '1' });
	await third.waitStatus('connected');
	await second.waitClosed();
	await until(() => { third.type('echo "new-[$MARK]"\n'); return third.output.includes('new-[]'); });
	await until(() => ssh.shells.size === 1, '이전 셸이 남아 있다');
	assert.equal((await live()).length, 1);
});

test('[T2-2] 30분 넘게 떨어져 있던 연결을 끊는다', async t => {
	const { open, live, ssh } = await setup(t);
	const terminal = open({ terminalId: 'idle' });
	await terminal.waitStatus('connected');
	await until(() => ssh.shells.size === 1);
	const { setTimeout: original } = globalThis;
	const waiting = [];
	globalThis.setTimeout = (callback, ms, ...args) => {
		if (ms !== 30 * 60_000) return original(callback, ms, ...args);
		waiting.push(callback);
		return original(() => {}, 0);
	};
	t.after(() => { globalThis.setTimeout = original; });
	terminal.ws.close();
	await until(() => waiting.length === 1);
	assert.equal((await live()).length, 1);
	waiting[0]();
	assert.deepEqual(await live(), []);
	await until(() => ssh.shells.size === 0);
});

test('[T2-2] 이전 출력이 256KB를 넘으면 오래된 것부터 버린다', async t => {
	const { open } = await setup(t);
	const first = open({ terminalId: 'long' });
	await first.waitStatus('connected');
	await until(() => { first.type('echo first-line\n'); return first.output.includes('first-line'); });
	first.type("i=0; while [ $i -lt 6000 ]; do echo \"$i ----------------------------------------------------------------\"; i=$((i+1)); done; echo last-line\n");
	await first.waitFor('last-line');
	const second = open({ terminalId: 'long' });
	await second.waitFor('last-line');
	assert.ok(second.output.length <= 256 * 1024 && second.output.length > 100 * 1024, `${second.output.length}`);
	assert.ok(!second.output.includes('first-line'));
	assert.ok(second.output.includes('5999 ---'));
});

test('[T2-3][C1-2] 하나 또는 전체를 종료하고, 잠그면 모든 터미널을 종료한다', async t => {
	const { open, live, api, ssh, login, as } = await setup(t);
	const terminals = {};
	for (const terminalId of ['a', 'b', 'c']) {
		terminals[terminalId] = open({ terminalId });
		await terminals[terminalId].waitStatus('connected');
	}
	await until(() => ssh.shells.size === 3);
	assert.equal((await api('DELETE', '/api/vssh/terminals/a')).data.closed, true);
	assert.equal((await api('DELETE', '/api/vssh/terminals/a')).data.closed, false);
	await terminals.a.waitClosed();
	assert.deepEqual((await live()).map(item => item.terminalId), ['b', 'c']);
	await api('DELETE', '/api/vssh/terminals');
	await Promise.all([terminals.b.waitClosed(), terminals.c.waitClosed()]);
	assert.deepEqual(await live(), []);
	const last = open({ terminalId: 'd' });
	await last.waitStatus('connected');
	await api('POST', '/api/auth/lock');
	await last.waitClosed();
	assert.deepEqual((await as(await login())('GET', '/api/vssh/terminals')).data.terminals, []);
	await until(() => ssh.shells.size === 0, '원격 셸이 남아 있다');
});

test('[T5-1][T5-2][T5-4] 원격 파일을 보고 만들고 고치고 옮기고 지운다', async t => {
	const { api, id, root } = await setup(t);
	mkdirSync(join(root, '문서'));
	writeFileSync(join(root, '문서', 'b.txt'), '본문');
	writeFileSync(join(root, '.hidden'), '');
	const list = async path => (await api('GET', `/api/vssh/sftp/list?${new URLSearchParams({ sessionId: id, path })}`)).data;
	const act = (action, body) => api('POST', `/api/vssh/sftp/${action}`, { sessionId: id, ...body });
	const home = await list('.');
	assert.deepEqual([home.path, home.entries.map(entry => [entry.name, entry.isDirectory])], ['/', [['문서', true], ['.hidden', false]]]);
	assert.deepEqual((await list('/문서')).entries.map(entry => [entry.path, entry.size]), [['/문서/b.txt', 6]]);
	assert.equal((await act('mkdir', { path: '/문서/하위' })).status, 200);
	assert.ok((await act('mkdir', { path: '/문서/하위' })).status >= 400, '이미 있는 폴더');
	assert.equal((await act('rename', { oldPath: '/문서/b.txt', newPath: '/문서/하위/c.txt' })).status, 200);
	const read = path => api('GET', `/api/vssh/sftp/read-text?${new URLSearchParams({ sessionId: id, path })}`);
	assert.equal((await read('/문서/하위/c.txt')).data.content, '본문');
	assert.equal((await act('write-text', { path: '/문서/하위/c.txt', content: '고친 본문\n' })).status, 200);
	assert.equal(readFileSync(join(root, '문서/하위/c.txt'), 'utf8'), '고친 본문\n');
	assert.ok((await act('write-text', { path: '/없음/c.txt', content: 'x' })).status >= 400);
	assert.ok((await read('/없음')).status >= 400);
	assert.equal((await act('delete', { path: '/문서', isDirectory: true })).status, 200);
	assert.equal((await act('delete', { path: '/.hidden' })).status, 200);
	assert.deepEqual((await list('/')).entries, []);
});

test('[T5-3] 올리고 내려받은 내용이 같고, 크기 제한을 넘으면 알린다', async t => {
	const { base, token, api, id, root } = await setup(t);
	const url = (action, path) => `${base}/api/vssh/sftp/${action}?${new URLSearchParams({ sessionId: id, path })}`;
	const headers = { Authorization: `Bearer ${token}` };
	const data = Buffer.from(Array.from({ length: 300_000 }, (_, index) => (index * 31 + (index >> 8)) % 256));
	const uploaded = await (await fetch(url('upload', '/보고서 1.bin'), { method: 'POST', headers, body: data })).json();
	assert.deepEqual(uploaded, { ok: true, size: data.length });
	const response = await fetch(url('download', '/보고서 1.bin'), { headers });
	assert.ok(Buffer.from(await response.arrayBuffer()).equals(data));
	assert.match(response.headers.get('content-disposition'), new RegExp(encodeURIComponent('보고서 1.bin')));
	writeFileSync(join(root, 'big'), '');
	truncateSync(join(root, 'big'), 2 * 1024 * 1024 + 1);
	const text = await api('GET', url('read-text', '/big').slice(base.length));
	assert.match(text.data.error, /제한\(2MB\)을 초과/);
	truncateSync(join(root, 'big'), 20 * 1024 * 1024 + 1);
	const large = await api('GET', url('download', '/big').slice(base.length));
	assert.deepEqual([large.status >= 400, /제한\(20MB\)을 초과/.test(large.data.error)], [true, true]);
	const tooLarge = await fetch(url('upload', '/huge'), { method: 'POST', headers, body: Buffer.alloc(50 * 1024 * 1024 + 1) }).then(result => result.status, () => 'closed');
	assert.ok(tooLarge === 413 || tooLarge === 'closed', `${tooLarge}`);
	assert.ok(!(await api('GET', url('list', '/').slice(base.length))).data.entries.some(entry => entry.name === 'huge'));
});
