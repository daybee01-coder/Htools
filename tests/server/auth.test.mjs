import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { CryptoVault } from '../../src/server/auth/crypto-vault.ts';
import { SessionManager } from '../../src/server/auth/session-manager.ts';
import { PASSWORD, request, startServer, tempDir } from '../helpers/server.mjs';

const SSH = { sessionName: '사내', hostName: '10.0.0.5', portNumber: 22, userName: 'dev', password: 'ssh-secret' };
const DB = { name: '주문', dialect: 'postgres', host: 'db', port: 5432, user: 'app', password: 'db-secret' };

test('[C1-1] 잠근 뒤 올바른 암호로 다시 열고, 틀린 암호로는 세션을 만들지 않는다', async t => {
	const server = await startServer(t);
	assert.equal((await server.api('POST', '/api/auth/lock')).status, 200);
	assert.equal((await server.api('GET', '/api/vssh/tree')).status, 401);
	const wrong = await request(server.base, 'POST', '/api/auth/unlock', { masterPassword: 'wrong-pass' });
	assert.ok(wrong.status >= 400, `틀린 암호의 응답: ${wrong.status}`);
	assert.equal(wrong.data.sessionToken, undefined);
	assert.equal(wrong.headers.get('set-cookie'), null);
	const token = await server.login();
	assert.equal((await server.as(token)('GET', '/api/vssh/tree')).status, 200);
});

test('[C1-3] 암호를 바꾸면 새 암호로만 열리고 접속 정보와 다른 세션이 유지된다', async t => {
	const server = await startServer(t);
	const ssh = (await server.api('POST', '/api/vssh/sessions', SSH)).data;
	const db = (await server.api('POST', '/api/dbconn/profiles', DB)).data;
	const other = server.as(await server.login());
	const changed = await server.api('POST', '/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'new-pass' });
	assert.equal(changed.status, 200);
	assert.ok((await request(server.base, 'POST', '/api/auth/unlock', { masterPassword: PASSWORD })).status >= 400);
	const fresh = server.as(await server.login('/api/auth/unlock', 'new-pass'));
	for (const [name, api] of Object.entries({ '바꾼 세션': server.api, '다른 세션': other, '새 세션': fresh })) {
		assert.equal((await api('POST', `/api/vssh/sessions/${ssh.id}/connect-info`)).data.session?.password, 'ssh-secret', name);
		assert.equal((await api('POST', `/api/dbconn/profiles/${db.id}/connect-info`)).data.profile?.password, 'db-secret', name);
	}
});

test('[C1-3] 현재 암호가 틀리거나 새 암호가 짧으면 아무것도 바뀌지 않는다', async t => {
	const server = await startServer(t);
	const { id } = (await server.api('POST', '/api/vssh/sessions', SSH)).data;
	const vaultDir = join(server.dir, 'blob', '_vault');
	const files = ['vault-meta.json', 'vssh-sessions.enc'];
	const before = files.map(file => readFileSync(join(vaultDir, file), 'utf8'));
	for (const body of [{ currentPassword: 'wrong', newPassword: 'new-pass' }, { currentPassword: PASSWORD, newPassword: 'abc' }]) {
		assert.ok((await server.api('POST', '/api/auth/change-password', body)).status >= 400);
	}
	assert.deepEqual(files.map(file => readFileSync(join(vaultDir, file), 'utf8')), before);
	const api = server.as(await server.login());
	assert.equal((await api('POST', `/api/vssh/sessions/${id}/connect-info`)).data.session.password, 'ssh-secret');
});

test('[C1-4] 저장에 실패해도 이전 내용을 읽고, 본 파일이 깨지면 백업을 읽는다', t => {
	const dir = join(tempDir(), 'vault');
	const vault = new CryptoVault(dir);
	const { key } = vault.initialize(PASSWORD);
	vault.writeEncrypted('store', { version: 1 }, key);
	chmodSync(dir, 0o500);
	try {
		assert.throws(() => vault.writeEncrypted('store', { version: 2 }, key));
	} finally {
		chmodSync(dir, 0o700);
	}
	assert.deepEqual(vault.readEncrypted('store', key, () => null), { version: 1 });
	vault.writeEncrypted('store', { version: 2 }, key);
	assert.ok(existsSync(join(dir, 'store.enc.bak')));
	writeFileSync(join(dir, 'store.enc'), '깨진 파일');
	assert.deepEqual(vault.readEncrypted('store', key, () => null), { version: 1 });
});

test('[C1-5] 만료된 토큰은 정리되고 다시 쓸 수 없다', t => {
	t.mock.timers.enable({ apis: ['Date'], now: 0 });
	const sessions = new SessionManager(1);
	const used = sessions.create(Buffer.alloc(32));
	const idle = sessions.create(Buffer.alloc(32));
	t.mock.timers.setTime(59 * 60_000);
	assert.ok(sessions.get(used), '쓰는 동안 만료 시각이 미뤄진다');
	t.mock.timers.setTime(61 * 60_000);
	assert.ok(sessions.get(used));
	assert.equal(sessions.get(idle), null);
	t.mock.timers.setTime(300 * 60_000);
	sessions.create(Buffer.alloc(32));
	assert.equal(sessions.sessions.has(used), false, '새 세션을 만들 때 만료된 세션을 지운다');
});

test('[C1-6] Access 토큰이 없거나 깨졌으면 암호를 요구한다', async t => {
	const server = await startServer(t, { config: { cfAccessBypass: true, cfAccessAllowedEmails: ['owner@example.com'] } });
	const status = async headers => (await request(server.base, 'GET', '/api/auth/status', undefined, headers)).data.unlocked;
	const jwt = payload => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
	assert.equal(await status({}), false);
	for (const token of ['garbage', 'a.b', 'a.%%%.c']) assert.equal(await status({ 'Cf-Access-Jwt-Assertion': token }), false, token);
	assert.equal(await status({ 'Cf-Access-Authenticated-User-Email': 'owner@example.com', 'Cf-Access-Jwt-Assertion': 'a.b' }), false);
	assert.equal(await status({ 'Cf-Access-Jwt-Assertion': jwt({ email: 'owner@example.com', exp: Date.now() / 1000 + 60 }) }), true);
});

test('[C5-1] 공개 폴더(dist/public) 밖의 파일을 내주지 않는다', async t => {
	const server = await startServer(t);
	const raw = path => new Promise((done, fail) => {
		let text = '';
		const socket = connect(server.port, '127.0.0.1', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`));
		socket.on('data', data => { text += data; }).on('end', () => done(text)).on('error', fail);
	});
	for (const path of ['/../../package.json', '/%2e%2e/%2e%2e/package.json', '/..%2f..%2fpackage.json', '/icons/../../server/index.js', '/..\\..\\package.json']) {
		const text = await raw(path);
		assert.doesNotMatch(text, /"dependencies"|createHtoolsServer/, path);
		assert.match(text, /^HTTP\/1\.1 (200[\s\S]*<!doctype html>|4\d\d)/i, path);
	}
});

test('[C5-2] 잘못된 JSON과 크기 제한을 넘은 요청을 거부한다', async t => {
	const server = await startServer(t);
	const broken = await server.api('POST', '/api/vssh/folders', '{"name":');
	assert.deepEqual([broken.status, broken.data.error], [400, '유효하지 않은 JSON 본문입니다.']);
	const large = await server.api('PUT', '/api/vsmm/reminders', { uid: 'x'.repeat(2000) });
	assert.deepEqual([large.status, large.data.error], [413, '요청 본문이 너무 큽니다.']);
	assert.equal((await server.api('GET', '/api/health')).status, 200);
});
