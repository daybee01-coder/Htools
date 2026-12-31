import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openApp, pull, until } from '../helpers/app.mjs';

const PROFILE = { name: '주문DB', dialect: 'postgres', host: '127.0.0.1', port: 1, database: 'app', user: 'app', password: 'secret', environment: 'development' };
const CATALOG = { defaultSchema: 'public', schemas: [{ name: 'public', tables: [{ schema: 'public', name: 'orders', kind: 'table' }, { schema: 'public', name: 'order_items', kind: 'table' }], views: [], indexes: [], sequences: [], routines: [], others: [] }] };
const COLUMNS = [{ name: 'id', typeName: 'int', isPrimaryKey: true }, { name: 'amount', typeName: 'numeric' }, { name: 'memo', typeName: 'text' }];
const RESULT = {
	kind: 'rows', durationMs: 3, rowCount: 4, truncated: false, messages: [],
	columns: [{ name: 'id' }, { name: 'memo' }],
	rows: [[10, '쉼표, "따옴표"'], [9, '줄\n바꿈'], [100, null], [2, '보통']]
};

/** 실제 서버와 화면에 DB 응답만 넣는다. 실제 DB의 응답은 tests/db에서 확인한다. */
async function openDb(t, { connect = true, profile = {}, reply = () => RESULT, prepare, ...options } = {}) {
	const queries = [];
	const app = await openApp(t, { tab: 'dbconn', ...options, prepare: async app => {
		app.profile = (await app.api('POST', '/api/dbconn/profiles', { ...PROFILE, ...profile })).data;
		await prepare?.(app);
	} });
	const { page, api } = app;
	const answers = {
		catalog: () => CATALOG,
		columns: () => ({ columns: COLUMNS }),
		query: body => reply(body),
		explain: body => ({ text: `계획: ${body.sql}`, sql: body.sql }),
		'objects/drop': body => ({ ok: true, dropped: body.objects.length })
	};
	if (connect) {
		for (const [path, answer] of Object.entries(answers)) {
			await page.route(url => url.pathname === `/api/dbconn/${path}`, async route => {
				const body = route.request().postDataJSON();
				queries.push([path, body]);
				const data = await answer(body);
				await route.fulfill({ status: data.error ? 400 : 200, json: data });
			});
		}
	}
	const row = name => page.locator('#db-profiles .tree-row').filter({ has: page.getByText(name, { exact: true }) });
	const sql = page.locator('#db-sql');
	if (connect) {
		await app.menu(row(PROFILE.name), '연결');
		await row('orders').waitFor();
	}
	return Object.assign(app, {
		queries, row, sql,
		sqlTabs: page.locator('#db-sql-tabs .term-tab'),
		resultTabs: page.locator('#db-result-tabs button'),
		files: async () => (await api('GET', '/api/dbconn/sql-files?includeContent=1')).data,
		ran: path => queries.filter(([name]) => name === path).map(([, body]) => body),
		cells: column => page.locator(`#db-result-wrap tbody td:nth-child(${column + 1})`).allTextContents(),
		execute: async text => { await sql.fill(text); await sql.press('Control+Enter'); }
	});
}

test('[D1-1][D1-3] 연결 URL로 입력 화면을 채우고 저장한다', async t => {
	const { page, modal, api, toast } = await openDb(t, { connect: false });
	const values = () => modal.locator('form').evaluate(form => Object.fromEntries(['dialect', 'host', 'port', 'user', 'password', 'database'].map(name => [name, form.elements[name].value])));
	const parse = async url => {
		await page.click('#db-add-url');
		await modal.locator('[name="url"]').fill(url);
		await modal.locator('[type="submit"]').click();
	};
	for (const [url, expected] of [
		['mysql://kim@db.test/shop', { dialect: 'mysql', host: 'db.test', port: '3306', user: 'kim', password: '', database: 'shop' }],
		['mariadb://db.test:3310', { dialect: 'mariadb', host: 'db.test', port: '3310', user: '', password: '', database: '' }],
		['oracle://scott:tiger@ora.test/XEPDB1', { dialect: 'oracle', host: 'ora.test', port: '1521', user: 'scott', password: 'tiger', database: 'XEPDB1' }],
		['postgresql://app:p%40ss%2Fw%3Ard@pg.test/%EC%A3%BC%EB%AC%B8', { dialect: 'postgres', host: 'pg.test', port: '5432', user: 'app', password: 'p@ss/w:rd', database: '주문' }]
	]) {
		await parse(url);
		await modal.locator('[name="host"]').waitFor();
		assert.deepEqual(await values(), expected);
		if (expected.dialect !== 'postgres') await modal.locator('#m-cancel').click();
	}
	await modal.locator('[name="name"]').fill('URL 등록');
	await modal.locator('[type="submit"]').click();
	await page.locator('#db-profiles', { hasText: 'URL 등록' }).waitFor();
	const saved = (await api('GET', '/api/dbconn/profiles')).data.profiles.find(profile => profile.name === 'URL 등록');
	assert.deepEqual([saved.host, saved.database, saved.hasPassword], ['pg.test', '주문', true]);
	await parse('http://db.test');
	await toast('지원 형식');
});

test('[D1-3] URL에 적은 80번 포트를 그대로 쓴다', { todo: '발견한 버그: 80번 포트를 적으면 기본 포트로 바뀐다' }, async t => {
	const { page, modal } = await openDb(t, { connect: false });
	await page.click('#db-add-url');
	await modal.locator('[name="url"]').fill('mysql://db.test:80/shop');
	await modal.locator('[type="submit"]').click();
	assert.equal(await modal.locator('[name="port"]').inputValue(), '80');
});

test('[D1-1] 암호를 비워 두고 수정하고, DB 종류를 바꾸면 기본 포트를 채운다', async t => {
	const { page, modal, api, menu, row, profile, toast } = await openDb(t, { connect: false });
	await menu(row(PROFILE.name), '편집');
	assert.equal(await modal.locator('[name="password"]').inputValue(), '');
	await modal.locator('[name="name"]').fill('새 이름');
	await modal.locator('[type="submit"]').click();
	await row('새 이름').waitFor();
	assert.equal((await api('POST', `/api/dbconn/profiles/${profile.id}/connect-info`)).data.profile.password, 'secret');
	await page.click('#db-add-profile');
	for (const [dialect, port] of [['postgres', '5432'], ['oracle', '1521'], ['mariadb', '3306']]) {
		await modal.locator('[name="dialect"]').selectOption(dialect);
		assert.equal(await modal.locator('[name="port"]').inputValue(), port);
	}
	await modal.locator('[name="port"]').fill('1');
	await modal.locator('[name="host"]').fill('127.0.0.1');
	await modal.locator('#m-test').click();
	await toast(/연결 실패: .*ECONNREFUSED/);
});

test('[D1-1] 복사해 붙인 연결도 암호를 유지한다', { todo: '발견한 버그: 복사본에 암호가 빠진다' }, async t => {
	const { page, api, menu, row } = await openDb(t, { connect: false });
	await menu(row(PROFILE.name), '복사');
	const box = await page.locator('#db-profiles').boundingBox();
	await page.mouse.click(box.x + 40, box.y + box.height - 10, { button: 'right' });
	await menu(null, '연결 붙여넣기');
	await row(`${PROFILE.name} 복사본`).waitFor();
	const copy = (await api('GET', '/api/dbconn/profiles')).data.profiles.find(profile => profile.name.endsWith('복사본'));
	assert.equal((await api('POST', `/api/dbconn/profiles/${copy.id}/connect-info`)).data.profile.password, 'secret');
});

test('[D1-4] 접속하지 못하면 연결됨으로 바꾸지 않고 이유를 알린다', async t => {
	const { menu, row, toast } = await openDb(t, { connect: false });
	await menu(row(PROFILE.name), '연결');
	await toast('연결 실패');
	await row(PROFILE.name).locator('img[title*="연결 안 됨"]').waitFor();
});

test('[D2-5] 운영 DB에서는 DROP을 입력해야 삭제 버튼이 켜진다', async t => {
	const { menu, row, modal, ran, toast, page } = await openDb(t, { profile: { environment: 'production' } });
	await menu(row('orders'), '삭제 (DROP)');
	const button = modal.locator('#m-drop');
	assert.match(await modal.locator('.db-drop-preview').textContent(), /DROP TABLE .*orders/);
	assert.ok(await button.isDisabled());
	await modal.locator('#db-drop-confirm-input').fill('DRO');
	assert.ok(await button.isDisabled());
	await modal.locator('#db-drop-confirm-input').fill('DROP');
	await button.click();
	await toast('1개 객체를 삭제했습니다.');
	assert.deepEqual(ran('objects/drop')[0].objects.map(object => object.name), ['orders']);
	await page.locator('#db-profiles').waitFor();
});

test('[D3-2] 자동완성 후보를 키보드와 마우스로 고르고 Esc로 닫는다', async t => {
	const { page, sql } = await openDb(t);
	const popup = page.locator('#sql-suggest-popup');
	const items = popup.locator('.sql-suggest-item');
	const active = () => popup.locator('.active .sql-suggest-label').textContent();
	const openAt = async (before, after) => {
		await sql.fill(before + after);
		await sql.evaluate((element, position) => element.setSelectionRange(position, position), before.length);
		await sql.press('Control+Space');
		await popup.waitFor();
	};
	await openAt('SELECT * FROM ord', ' WHERE id = 1');
	const labels = await popup.locator('.sql-suggest-label').allTextContents();
	assert.deepEqual(labels.filter(label => /^order/.test(label)).sort(), ['order_items', 'orders']);
	const first = await active();
	await sql.press('ArrowDown');
	const second = await active();
	assert.notEqual(second, first);
	await sql.press('ArrowUp');
	await sql.press('ArrowDown');
	await sql.press('Enter');
	assert.match(await sql.inputValue(), new RegExp(`^SELECT \\* FROM \\S*${second}\\s* WHERE id = 1$`), '커서 뒤는 그대로다');
	assert.equal(await popup.isVisible(), false);
	await openAt('SELECT mem', ' FROM orders');
	await items.filter({ hasText: 'memo' }).first().click();
	assert.match(await sql.inputValue(), /^SELECT memo\s* FROM orders$/);
	await openAt('SELECT * FROM ord', '');
	await sql.press('Escape');
	assert.equal(await popup.isVisible(), false);
	assert.equal(await sql.inputValue(), 'SELECT * FROM ord');
});

test('[D3-3] 입력을 멈추거나 탭을 바꾸면 저장하고 마지막 탭을 다시 연다', async t => {
	const { page, sql, sqlTabs, files, open } = await openDb(t);
	await sql.fill('SELECT 1');
	await sqlTabs.locator('.tab-dirty').waitFor();
	await until(async () => (await files()).files[0].sql === 'SELECT 1');
	await page.click('#db-new-tab');
	await until(async () => await sqlTabs.count() === 2);
	assert.equal(await sql.inputValue(), '');
	await sql.fill('SELECT 2');
	await sqlTabs.nth(0).click();
	assert.equal(await sql.inputValue(), 'SELECT 1');
	await until(async () => (await files()).files.map(file => file.sql).sort().join() === 'SELECT 1,SELECT 2');
	await sqlTabs.nth(1).click();
	await page.waitForLoadState('networkidle');
	await open();
	assert.equal(await sql.inputValue(), 'SELECT 2');
	assert.equal(await sqlTabs.count(), 2);
});

test('[D3-3] SQL 탭의 이름을 바꾸고 복제하고 확인 뒤에 닫는다', async t => {
	const { page, sql, sqlTabs, files, menu, modal } = await openDb(t);
	await sql.fill('SELECT 1');
	await menu(sqlTabs.nth(0), '이름 바꾸기');
	await modal.locator('input').fill('매출');
	await page.keyboard.press('Enter');
	await sqlTabs.filter({ hasText: '매출' }).waitFor();
	await menu(sqlTabs.nth(0), '복제');
	await sqlTabs.filter({ hasText: '매출 복사본' }).waitFor();
	assert.equal(await sql.inputValue(), 'SELECT 1');
	await sqlTabs.nth(1).locator('.close-x').click();
	await modal.locator('button', { hasText: '취소' }).click();
	assert.equal(await sqlTabs.count(), 2);
	await sqlTabs.nth(1).locator('.close-x').click();
	await modal.locator('button', { hasText: '닫고 삭제' }).click();
	await until(async () => (await files()).files.map(file => file.title).join() === '매출');
	await sqlTabs.nth(0).locator('.close-x').click();
	await modal.locator('button', { hasText: '비우기' }).click();
	await until(async () => (await files()).files[0].sql === '');
	assert.equal(await sqlTabs.count(), 1, '마지막 탭은 비우기만 한다');
});

test('[D4-2] 커서 위치의 문장, 선택 영역, 전체를 골라 실행한다', async t => {
	const { page, sql, ran } = await openDb(t);
	const text = "SELECT 1;\nSELECT ';' AS two;\nSELECT 3";
	await sql.fill(text);
	const last = async () => { await page.locator('#db-result-wrap table').waitFor(); return ran('query').at(-1).sql.replace(/;$/, ''); };
	await sql.evaluate(element => element.setSelectionRange(14, 14));
	await sql.press('Control+Enter');
	await until(() => ran('query').length === 1);
	assert.equal(await last(), "SELECT ';' AS two");
	await sql.evaluate(element => element.setSelectionRange(0, 8));
	await page.click('#db-run-all');
	await until(() => ran('query').length === 2);
	assert.equal(await last(), 'SELECT 1');
	await sql.evaluate(element => element.setSelectionRange(0, 0));
	await sql.press('Control+Shift+Enter');
	await until(() => ran('query').length === 3);
	assert.equal(await last(), text);
});

test('[D4-2][D4-3] 최대 행 수, 잘림, 변경 건수, 오류, 실행 계획을 보여준다', async t => {
	const { page, execute, ran, sql } = await openDb(t, { reply: ({ sql }) => /^UPDATE/.test(sql) ? { kind: 'update', affectedRows: 7, durationMs: 1, messages: ['UPDATE (7)'] } : /^BAD/.test(sql) ? { error: '문법 오류 <b>굵게</b>' } : { ...RESULT, truncated: true } });
	const meta = page.locator('#db-result-meta');
	await page.click('#db-rows-picker-btn');
	await page.locator('#statusbar-picker-menu').getByText('200행', { exact: true }).click();
	await execute('SELECT 1');
	await meta.filter({ hasText: '4행 (제한 도달)' }).waitFor();
	assert.equal(ran('query')[0].maxRows, 200);
	assert.equal(await page.locator('#db-result-wrap .null-cell').textContent(), 'NULL');
	await execute('UPDATE t SET a = 1');
	await meta.filter({ hasText: '영향 행: 7' }).waitFor();
	await execute('BAD');
	assert.equal(await page.locator('#db-result-wrap .form-error').textContent(), '문법 오류 <b>굵게</b>');
	await sql.fill('SELECT 5');
	await page.click('#db-explain-stmt');
	await page.locator('.db-explain-pre', { hasText: '계획: SELECT 5' }).waitFor();
	assert.equal(ran('explain')[0].analyze, false);
});

test('[D5-1] 머리글로 정렬하고 열 너비를 바꾸고 결과 탭을 고정하고 닫는다', async t => {
	const { page, execute, cells, resultTabs, menu } = await openDb(t);
	await execute('SELECT 1');
	const head = page.locator('#db-result-wrap th').nth(1);
	await head.waitFor();
	await head.click({ position: { x: 8, y: 8 } });
	assert.deepEqual(await cells(1), ['2', '9', '10', '100'], '숫자로 정렬한다');
	await head.click({ position: { x: 8, y: 8 } });
	assert.deepEqual(await cells(1), ['100', '10', '9', '2']);
	const width = async () => (await head.boundingBox()).width;
	const before = await width();
	await pull(page, head.locator('.col-resizer'), 90, 0);
	assert.ok(await width() > before + 50, `${before} → ${await width()}`);
	await menu(resultTabs.nth(0), '탭 고정');
	await execute('SELECT 2');
	await until(async () => await resultTabs.count() === 2);
	await execute('SELECT 3');
	await resultTabs.filter({ hasText: 'SELECT 3' }).waitFor();
	assert.equal(await resultTabs.count(), 2, '고정하지 않은 탭은 다시 쓴다');
	await menu(resultTabs.nth(0), '탭 닫기');
	assert.deepEqual(await resultTabs.allTextContents(), ['SELECT 3']);
	await menu(resultTabs.nth(0), '탭 닫기');
	await page.locator('#db-result-meta', { hasText: '쿼리 실행 결과가 여기에 표시됩니다.' }).waitFor();
});

test('[D5-1] 행을 고른 뒤 정렬해도 고른 행이 바뀌지 않는다', { todo: '발견한 버그: 정렬하면 같은 자리의 다른 행이 선택된다' }, async t => {
	const { page, execute } = await openDb(t);
	await execute('SELECT 1');
	const selected = page.locator('#db-result-wrap tr.selected td:nth-child(2)');
	await page.locator('#db-result-wrap tbody td', { hasText: /^10$/ }).click();
	assert.equal(await selected.textContent(), '10');
	await page.locator('#db-result-wrap th').nth(1).click({ position: { x: 8, y: 8 } });
	assert.equal(await selected.textContent(), '10');
});

test('[D5-2] 셀·행·고른 행·전체를 구분자에 맞게 복사한다', async t => {
	const { page, execute, clipboard, menu } = await openDb(t);
	await execute('SELECT 1');
	const cell = text => page.locator('#db-result-wrap tbody td', { hasText: text });
	await menu(cell('보통'), '셀 값 복사');
	await until(async () => await clipboard() === '보통');
	await page.selectOption('#db-copy-delim', '|');
	await menu(cell('보통'), '행 복사');
	await until(async () => await clipboard() === '2|보통');
	await page.selectOption('#db-copy-delim', { index: 0 });
	await page.click('#db-copy-result');
	await until(async () => await clipboard() === 'id\tmemo\n10\t쉼표, "따옴표"\n9\t줄\n바꿈\n100\t\n2\t보통');
	await cell('보통').click();
	await cell(/^100$/).click({ modifiers: ['Control'] });
	await page.click('#db-copy-result');
	await until(async () => await clipboard() === 'id\tmemo\n100\t\n2\t보통');
});

test('[D5-2] CSV와 JSON으로 내보낸 값이 원본과 같다', async t => {
	const { page, execute, menu } = await openDb(t);
	await execute('SELECT 1');
	await page.locator('#db-result-wrap table').waitFor();
	const save = async label => {
		const download = page.waitForEvent('download');
		await page.click('#db-export-result');
		await menu(null, label);
		const file = await download;
		return [file.suggestedFilename(), readFileSync(await file.path(), 'utf8')];
	};
	const [csvName, csv] = await save('CSV 파일로 내보내기 (.csv)');
	assert.match(csvName, /\.csv$/);
	assert.equal(csv, '\ufeffid,memo\r\n10,"쉼표, ""따옴표"""\r\n9,"줄\n바꿈"\r\n100,\r\n2,보통');
	const [jsonName, json] = await save('JSON 파일로 내보내기 (.json)');
	assert.match(jsonName, /\.json$/);
	assert.deepEqual(JSON.parse(json), RESULT.rows.map(([id, memo]) => ({ id, memo })));
});

test('[D5-3] 이력을 편집기에 넣고 새 탭으로 열고 지운다', async t => {
	const { page, execute, sql, sqlTabs, menu, modal } = await openDb(t);
	const history = page.locator('#db-history .tree-row');
	for (const text of ['SELECT 1', 'SELECT 2', 'SELECT 1']) {
		await execute(text);
		await page.locator('#db-result-wrap table').waitFor();
	}
	assert.deepEqual(await history.locator('.tree-name').allTextContents(), ['SELECT 1', 'SELECT 2'], '같은 구문은 한 번만 남긴다');
	await history.nth(1).click();
	assert.equal(await sql.inputValue(), 'SELECT 2');
	await menu(history.nth(0), '새 편집기로 열기');
	await until(async () => await sqlTabs.count() === 2);
	assert.equal(await sql.inputValue(), 'SELECT 1');
	await menu(history.nth(0), '이력에서 삭제');
	assert.deepEqual(await history.locator('.tree-name').allTextContents(), ['SELECT 2']);
	await page.locator('.db-conn-section').hover();
	await page.locator('#db-history-toggle').hover();
	await page.click('#db-clear-history');
	await modal.locator('button', { hasText: '지우기' }).last().click();
	await page.locator('#db-history', { hasText: '실행 이력이 없습니다.' }).waitFor();
});

test('[D5-3][D3-3] 이력에서 편집기에 넣은 SQL은 새로고침해도 남는다', { todo: '발견한 버그: 저장하지 않아 새로고침하면 사라진다' }, async t => {
	const { page, execute, sql, open, files } = await openDb(t);
	const history = page.locator('#db-history .tree-row');
	await execute('SELECT 1');
	await execute('SELECT 2');
	await until(async () => (await files()).files[0].sql === 'SELECT 2');
	await page.waitForTimeout(700);
	await history.nth(1).click();
	await page.waitForTimeout(700);
	await open();
	assert.equal(await sql.inputValue(), 'SELECT 1');
});
