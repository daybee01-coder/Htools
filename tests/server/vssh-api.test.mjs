import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startServer } from '../helpers/server.mjs';

const nodesOf = async api => { const { folders, sessions } = (await api('GET', '/api/vssh/tree')).data; return [...folders, ...sessions]; };
const SESSION = { sessionName: '개발 서버', hostName: '10.0.0.5', portNumber: 22, userName: 'dev', password: 'first' };

test('[T1-1] 암호를 비워 수정하면 유지하고, 지우기를 고르면 지우고, 세션을 삭제한다', async t => {
	const { api } = await startServer(t);
	const { id } = (await api('POST', '/api/vssh/sessions', SESSION)).data;
	const password = async () => (await api('POST', `/api/vssh/sessions/${id}/connect-info`)).data.session.password;
	const edited = await api('PUT', `/api/vssh/sessions/${id}`, { ...SESSION, sessionName: '새 이름', portNumber: 2222, password: '' });
	assert.deepEqual([edited.status, edited.data.sessionName, edited.data.portNumber], [200, '새 이름', 2222]);
	assert.equal(await password(), 'first');
	await api('PUT', `/api/vssh/sessions/${id}`, { ...SESSION, password: 'second' });
	assert.equal(await password(), 'second');
	await api('PUT', `/api/vssh/sessions/${id}`, { ...SESSION, password: '', clearPassword: true });
	assert.equal(await password(), '');
	const other = (await api('POST', '/api/vssh/sessions', { ...SESSION, sessionName: '남는 세션' })).data;
	assert.equal((await api('DELETE', `/api/vssh/sessions/${id}`)).status, 200);
	assert.deepEqual((await nodesOf(api)).map(node => node.id), [other.id]);
	assert.ok((await api('POST', `/api/vssh/sessions/${id}/connect-info`)).status >= 400);
});

test('[T1-1] 이름·호스트·사용자·포트가 잘못된 세션을 저장하지 않는다', async t => {
	const { api } = await startServer(t);
	for (const wrong of [{ sessionName: ' ' }, { hostName: '' }, { userName: '' }, { portNumber: 0 }, { portNumber: 70000 }, { sessionType: 'wsl', hostName: '' }]) {
		assert.ok((await api('POST', '/api/vssh/sessions', { ...SESSION, ...wrong })).status >= 400, JSON.stringify(wrong));
	}
	assert.deepEqual((await nodesOf(api)), []);
});

test('[T1-2] 폴더 이름을 바꾸고, 지우면 안의 폴더와 세션만 함께 지운다', async t => {
	const { api } = await startServer(t);
	const folder = async (name, parentId) => (await api('POST', '/api/vssh/folders', { name, parentId })).data;
	const session = async (sessionName, parentId) => (await api('POST', '/api/vssh/sessions', { ...SESSION, sessionName, parentId })).data;
	const outer = await folder('사내');
	const inner = await folder('개발', outer.id);
	const kept = await folder('외부');
	await session('안쪽', inner.id);
	await session('바깥쪽', outer.id);
	const outside = await session('다른 폴더', kept.id);
	assert.equal((await api('PUT', `/api/vssh/folders/${outer.id}`, { name: '본사' })).status, 200);
	const nodes = (await nodesOf(api));
	assert.equal(nodes.find(node => node.id === outer.id).name, '본사');
	assert.equal(nodes.length, 6);
	assert.ok((await api('PUT', `/api/vssh/folders/${outer.id}`, { name: ' ' })).status >= 400);
	assert.equal((await api('DELETE', `/api/vssh/folders/${outer.id}`)).status, 200);
	assert.deepEqual((await nodesOf(api)).map(node => node.id).sort(), [kept.id, outside.id].sort());
});
