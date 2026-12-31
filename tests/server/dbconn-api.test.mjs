import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatOracleCell } from '../../src/shared/db/execute.ts';
import { explainDbQuery, runDbQuery } from '../../src/shared/db/query.ts';
import { isDestructiveOrWriteSql } from '../../src/shared/db/sql-text.ts';
import { startServer } from '../helpers/server.mjs';

const PROFILE = { name: '주문', dialect: 'postgres', host: '127.0.0.1', port: 5432, database: 'app', user: 'app', password: 'first' };

test('[D1-1] 암호를 비워 수정하면 유지하고, 지우기를 고르면 지운다', async t => {
	const { api } = await startServer(t);
	const { id, password: listed } = (await api('POST', '/api/dbconn/profiles', PROFILE)).data;
	assert.ok(!JSON.stringify((await api('GET', '/api/dbconn/profiles')).data).includes('first'), '목록에 암호가 없다');
	assert.notEqual(listed, 'first');
	const stored = async () => (await api('POST', `/api/dbconn/profiles/${id}/connect-info`)).data.profile;
	assert.equal((await api('PUT', `/api/dbconn/profiles/${id}`, { ...PROFILE, name: '주문 조회', readOnly: true, password: '' })).status, 200);
	assert.deepEqual([(await stored()).password, (await stored()).name, (await stored()).readOnly], ['first', '주문 조회', true]);
	await api('PUT', `/api/dbconn/profiles/${id}`, { ...PROFILE, password: '', clearPassword: true });
	assert.equal((await stored()).password, '');
	for (const wrong of [{ name: '' }, { dialect: 'sqlite' }, { port: 70000 }]) {
		assert.ok((await api('POST', '/api/dbconn/profiles', { ...PROFILE, ...wrong })).status >= 400, JSON.stringify(wrong));
	}
	await api('DELETE', `/api/dbconn/profiles/${id}`);
	assert.deepEqual((await api('GET', '/api/dbconn/profiles')).data.profiles, []);
});

test('[D1-2] 폴더를 지우면 안의 프로필은 최상위로 옮긴다', async t => {
	const { api } = await startServer(t);
	const add = (name, folder) => api('POST', '/api/dbconn/profiles', { ...PROFILE, name, folder });
	await add('안쪽', '사내/개발');
	await add('바깥쪽', '사내');
	await add('이름이 비슷한 폴더', '사내2');
	assert.equal((await api('DELETE', `/api/dbconn/folders?folder=${encodeURIComponent('사내')}`)).status, 200);
	const { folders, profiles } = (await api('GET', '/api/dbconn/profiles')).data;
	assert.deepEqual(folders, ['사내2']);
	assert.deepEqual(Object.fromEntries(profiles.map(profile => [profile.name, profile.folder])), { 안쪽: '', 바깥쪽: '', '이름이 비슷한 폴더': '사내2' });
});

test('[D3-4] 마지막으로 연 탭을 기억하고 한 파일만 지운다', async t => {
	const { api } = await startServer(t);
	const files = [];
	for (const title of ['가', '나', '다']) files.push((await api('POST', '/api/dbconn/sql-files', { title, sql: `select '${title}'` })).data);
	const ids = files.map(file => (file.tab ?? file).id);
	const list = async () => (await api('GET', '/api/dbconn/sql-files?includeContent=1')).data;
	await api('PUT', '/api/dbconn/sql-files/active', { activeTabId: ids[1] });
	assert.equal((await list()).activeTabId, ids[1]);
	await api('PUT', '/api/dbconn/sql-files/active', { activeTabId: '없음' });
	assert.equal((await list()).activeTabId, ids[1]);
	const removed = (await api('DELETE', `/api/dbconn/sql-files/${ids[1]}`)).data;
	assert.deepEqual([removed.deleted, removed.activeTabId], [true, ids[2]], '지운 탭의 다음 탭을 연다');
	assert.equal((await api('DELETE', `/api/dbconn/sql-files/${ids[1]}`)).data.deleted, false);
	assert.deepEqual((await list()).files.map(tab => [tab.id, tab.sql]), [[ids[0], "select '가'"], [ids[2], "select '다'"]]);
});

// 접속할 수 없는 주소라서, 연결을 시도했다면 다른 오류가 난다.
const readOnly = { ...PROFILE, id: 'x', port: 1, readOnly: true, connectTimeoutMs: 500 };

test('[D4-1] 여러 문장 중 하나만 변경 구문이어도 접속하기 전에 전부 거부한다', async () => {
	for (const sql of ['select 1; delete from t', "update t set a = 1", 'select 1;\n-- 주석\ndrop table t; select 2', '/* x */ insert into t values (1)']) {
		await assert.rejects(runDbQuery(readOnly, sql), /읽기 전용 연결/, sql);
	}
	await assert.rejects(runDbQuery(readOnly, "select 'delete from t'; select 2"), error => !/읽기 전용/.test(error.message));
});

test('[D4-2] Oracle의 시간대 없는 날짜·시각은 저장된 값 그대로, 시간대가 있으면 UTC로 적는다', () => {
	// 드라이버는 시간대 없는 값을 서버 시간대의 Date로 만든다.
	const local = (...parts) => new Date(...parts);
	assert.equal(formatOracleCell(local(2031, 1, 3), 'DATE'), '2031-02-03 00:00:00');
	assert.equal(formatOracleCell(local(2031, 1, 3, 4, 5, 6, 78), 'TIMESTAMP'), '2031-02-03 04:05:06.078');
	assert.equal(formatOracleCell(new Date('2031-02-03T04:05:06Z'), 'TIMESTAMP WITH TIME ZONE'), '2031-02-03T04:05:06.000Z');
	assert.equal(formatOracleCell('DATE', 'VARCHAR2'), 'DATE');
});

test('[D4-3] 읽기 전용이면 변경 구문의 EXPLAIN ANALYZE를 접속하기 전에 거부한다', async () => {
	await assert.rejects(explainDbQuery(readOnly, 'delete from t', true), /읽기 전용 연결/);
	await assert.rejects(explainDbQuery(readOnly, 'delete from t', false), error => !/읽기 전용/.test(error.message));
});

test('[D4-1] WITH·EXPLAIN ANALYZE·SELECT INTO 등에 든 변경 구문도 막는다', { todo: '보류한 버그: 첫 단어만 검사한다' }, () => {
	const missed = [
		'with gone as (delete from t returning *) select * from gone', 'with a as (select 1) update t set b = 1',
		'explain analyze delete from t', 'select * into copy from t', 'do $$ begin delete from t; end $$', "copy t from '/tmp/a'"
	].filter(sql => !isDestructiveOrWriteSql(sql));
	assert.deepEqual(missed, []);
});
