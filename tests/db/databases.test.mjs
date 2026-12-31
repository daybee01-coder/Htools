import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createLocalWslBridge } from '../../src/agent/bridge.ts';
import { databaseSkipReason, startDatabase } from '../helpers/databases.mjs';
import { startServer } from '../helpers/server.mjs';

// 시간대에 따라 달라지는 버그를 찾도록 사용자의 시간대로 고정한다.
process.env.TZ = 'Asia/Seoul';

const SETUP = {
	postgres: `
		CREATE SCHEMA shop;
		CREATE TYPE shop.level AS ENUM ('low', 'high');
		CREATE TABLE shop.customers (id bigint PRIMARY KEY, name varchar(40) NOT NULL DEFAULT '손님', grade shop.level);
		CREATE TABLE shop.orders (id integer PRIMARY KEY, customer_id bigint NOT NULL REFERENCES shop.customers (id) ON DELETE CASCADE, amount numeric(12,2) DEFAULT 0, memo text);
		COMMENT ON TABLE shop.orders IS '주문 내역';
		CREATE INDEX orders_amount ON shop.orders (amount);
		CREATE UNIQUE INDEX customers_name ON shop.customers (lower(name));
		CREATE VIEW shop.big_orders AS SELECT id, amount FROM shop.orders WHERE amount > 100;
		CREATE MATERIALIZED VIEW shop.totals AS SELECT customer_id, sum(amount) AS total FROM shop.orders GROUP BY customer_id;
		CREATE SEQUENCE shop.ticket START WITH 10 INCREMENT BY 5;
		CREATE FUNCTION shop.tax(amount numeric) RETURNS numeric LANGUAGE sql AS $$ SELECT amount * 0.1; $$;
		CREATE FUNCTION shop.tax(amount numeric, rate integer) RETURNS numeric LANGUAGE sql AS $$ SELECT amount * rate; $$;
		CREATE PROCEDURE shop.clear_orders() LANGUAGE sql AS $$ DELETE FROM shop.orders; $$;`,
	mariadb: `
		CREATE DATABASE shop;
		CREATE TABLE shop.customers (id bigint PRIMARY KEY, name varchar(40) NOT NULL DEFAULT '손님');
		CREATE TABLE shop.orders (id integer PRIMARY KEY, customer_id bigint NOT NULL, amount decimal(12,2) DEFAULT 0, memo text,
			CONSTRAINT orders_customer FOREIGN KEY (customer_id) REFERENCES shop.customers (id) ON DELETE CASCADE) COMMENT '주문 내역';
		CREATE INDEX orders_amount ON shop.orders (amount);
		CREATE UNIQUE INDEX customers_name ON shop.customers (name);
		CREATE VIEW shop.big_orders AS SELECT id, amount FROM shop.orders WHERE amount > 100;
		CREATE SEQUENCE shop.ticket START WITH 10 INCREMENT BY 5;
		CREATE FUNCTION shop.tax(amount decimal(12,2)) RETURNS decimal(12,2) DETERMINISTIC RETURN amount * 0.1;
		CREATE PROCEDURE shop.clear_orders() DELETE FROM shop.orders;`
};
const ROWS = "INSERT INTO shop.customers (id, name) VALUES (1, '김'), (2, '이'); INSERT INTO shop.orders VALUES (1, 1, 50, NULL), (2, 1, 150.5, '큰 주문'), (3, 2, 300, '')";
const EXPECTED = {
	tables: ['customers', 'orders'], views: ['big_orders'], indexes: ['customers_name', 'orders_amount'], sequences: ['ticket'], routines: ['clear_orders', 'tax'], others: []
};

for (const dialect of ['postgres', 'mariadb']) {
	const postgres = dialect === 'postgres';
	describe(`실제 ${dialect}`, { skip: await databaseSkipReason(dialect) }, () => {
		let database;
		before(async () => { database = await startDatabase(dialect); });
		after(() => database?.stop());

		/** 새로 만든 shop 스키마와 이 DB를 가리키는 프로필을 준비한다. */
		async function open(t, { rows = true, ...extra } = {}) {
			const server = await startServer(t);
			const add = async more => (await server.api('POST', '/api/dbconn/profiles', { ...database.profile, id: undefined, ...more })).data.id;
			const admin = await add({ name: '준비' });
			const post = async (path, body) => { const { status, data } = await server.api('POST', `/api/dbconn/${path}`, body); return { status, data }; };
			const sql = async (text, maxRows, profileId = admin) => { const { status, data } = await post('query', { profileId, sql: text, maxRows }); assert.equal(status, 200, `${data.error}\n${text}`); return data; };
			const reset = () => sql(postgres ? 'DROP SCHEMA IF EXISTS shop CASCADE' : 'DROP DATABASE IF EXISTS shop');
			await reset();
			await sql(SETUP[dialect]);
			if (rows) await sql(ROWS);
			const id = await add({ name: '대상', ...extra });
			const get = async path => (await server.api('GET', `/api/dbconn/${path}`)).data;
			const catalog = async (profileId = id) => (await get(`catalog?profileId=${profileId}`)).schemas.find(schema => schema.name === 'shop');
			return { ...server, id, add, post, get, sql, reset, catalog };
		}

		test('[D1-4] 접속되면 성공, 암호·포트·DB 이름이 틀리면 이유를 알린다', async t => {
			const { post } = await open(t, { rows: false });
			const { id, ...profile } = database.profile;
			assert.equal((await post('test', profile)).data.ok, true);
			for (const [wrong, reason] of [[{ password: 'wrong' }, /password|denied/i], [{ port: 1 }, /ECONNREFUSED/], [{ database: 'nowhere' }, /nowhere/]]) {
				const { status, data } = await post('test', { ...profile, ...wrong });
				assert.ok(status >= 400, JSON.stringify(wrong));
				assert.match(data.error, reason);
			}
		});

		test('[D2-2] 스키마·테이블·뷰·인덱스·시퀀스·함수와 컬럼·키를 읽는다', async t => {
			const { catalog, get, id } = await open(t);
			const shop = await catalog();
			const names = Object.fromEntries(Object.keys(EXPECTED).map(key => [key, [...new Set(shop[key].map(item => item.name))].sort()]));
			assert.deepEqual(names, postgres ? { ...EXPECTED, views: ['big_orders', 'totals'], others: ['level'] } : { ...EXPECTED, indexes: [...EXPECTED.indexes, 'orders_customer'] });
			assert.equal(shop.tables.find(table => table.name === 'orders').comment, '주문 내역');
			assert.equal(shop.indexes.find(index => index.name === 'customers_name').unique, true);
			const { columns } = await get(`columns?profileId=${id}&schema=shop&table=orders`);
			assert.deepEqual(columns.map(column => [column.name, Boolean(column.isPrimaryKey), Boolean(column.nullable)]), [['id', true, false], ['customer_id', false, false], ['amount', false, true], ['memo', false, true]]);
		});

		test('[D2-2] 일부 권한이 없어도 나머지를 보여준다', async t => {
			const { sql, add, catalog, get } = await open(t);
			await sql(postgres
				? "DROP ROLE IF EXISTS viewer; CREATE ROLE viewer LOGIN PASSWORD 'viewer'; GRANT USAGE ON SCHEMA shop TO viewer; GRANT SELECT ON shop.orders TO viewer"
				: "CREATE OR REPLACE USER viewer IDENTIFIED BY 'viewer'; GRANT SELECT ON shop.orders TO viewer; GRANT SELECT ON app.* TO viewer");
			const viewer = await add({ name: '조회', user: 'viewer', password: 'viewer' });
			assert.ok((await catalog(viewer)).tables.some(table => table.name === 'orders'));
			assert.equal((await get(`columns?profileId=${viewer}&schema=shop&table=orders`)).columns.length, 4);
			if (postgres) await sql('DROP OWNED BY viewer; DROP ROLE viewer');
		});

		test('[D1-4] 접속하지 못하면 빈 목록 대신 이유를 알린다', async t => {
			const { add, api } = await open(t, { rows: false });
			for (const [wrong, reason] of [[{ password: 'wrong' }, /password|denied/i], [{ port: 1 }, /ECONNREFUSED/]]) {
				const { status, data } = await api('GET', `/api/dbconn/catalog?profileId=${await add({ name: '틀림', ...wrong })}`);
				assert.ok(status >= 400, JSON.stringify(wrong));
				assert.match(data.error, reason);
			}
		});

		test('[D2-3] 컬럼·인덱스·외래 키·크기를 보여준다', async t => {
			const { post, id } = await open(t);
			const detail = async name => (await post('objects/detail', { profileId: id, object: { schema: 'shop', name, kind: 'table' }, ref: { schema: 'shop', name, kind: 'table' } })).data;
			const orders = await detail('orders');
			assert.deepEqual(orders.columns.map(column => column.name), ['id', 'customer_id', 'amount', 'memo']);
			assert.ok(orders.indexes.some(index => index.name === 'orders_amount' && index.columns.join() === 'amount'));
			assert.deepEqual(orders.foreignKeys.map(key => [key.columns.join(), key.referencedTable, key.referencedColumns.join(), key.onDelete]), [['customer_id', 'customers', 'id', 'CASCADE']]);
			assert.ok(orders.attributes.some(({ label, value }) => /크기/.test(label) && /\d/.test(value)));
			assert.equal((await detail('customers')).referencedBy.length, 1);
			assert.match(orders.definition, /CREATE TABLE/i);
			assert.deepEqual(orders.notes.filter(note => /못했|실패/.test(note)), []);
		});

		test('[D2-4] 추출한 DDL을 빈 DB에서 실행하면 같은 객체가 만들어진다', async t => {
			const { post, sql, reset, catalog, get, id } = await open(t, { rows: false });
			const describeAll = async () => {
				const shop = await catalog();
				const columns = {};
				for (const table of shop.tables) columns[table.name] = (await get(`columns?profileId=${id}&schema=shop&table=${table.name}`)).columns.map(({ comment, ...column }) => column);
				const plain = Object.fromEntries(Object.entries(shop).map(([key, list]) => [key, Array.isArray(list) ? list.map(({ comment, estimatedRows, ...item }) => item) : list]));
				return { plain, columns };
			};
			const expected = await describeAll();
			const objects = ({ tables, views, indexes, sequences, routines }) => [...tables, ...indexes, ...sequences, ...routines.filter((item, index, list) => list.findIndex(other => other.name === item.name) === index), ...views];
			const ddls = [];
			for (const object of objects(await catalog())) {
				// 테이블 DDL에 든 인덱스는 따로 만들지 않는다.
				if (object.kind === 'index') continue;
				const { status, data } = await post('objects/ddl', { profileId: id, objects: [object] });
				assert.equal(status, 200, data.error);
				ddls.push(data.ddl);
			}
			await reset();
			await sql(postgres ? "CREATE SCHEMA shop; CREATE TYPE shop.level AS ENUM ('low', 'high')" : 'CREATE DATABASE shop');
			for (const ddl of ddls) {
				// SHOW CREATE의 결과에는 스키마 이름이 없으므로 shop에서 실행한다.
				await sql(postgres ? ddl : `USE shop; ${ddl}`);
			}
			assert.deepEqual(await describeAll(), expected);
		});

		test('[D2-5] 고른 객체만 지우고, 같은 이름의 함수는 인자로 구분하며, 읽기 전용이면 거부한다', async t => {
			const { post, catalog, add, id } = await open(t);
			const shop = await catalog();
			const targets = [shop.indexes.find(index => index.name === 'orders_amount'), shop.views.find(view => view.name === 'big_orders'), shop.routines.find(routine => routine.name === 'tax')];
			const readOnly = await add({ name: '읽기', readOnly: true });
			assert.ok((await post('objects/drop', { profileId: readOnly, objects: targets })).status >= 400);
			assert.deepEqual(await catalog(), shop);
			const dropped = await post('objects/drop', { profileId: id, objects: targets });
			assert.deepEqual([dropped.status, dropped.data.dropped], [200, 3], dropped.data.error);
			const left = await catalog();
			assert.deepEqual(left.tables.map(table => table.name).sort(), ['customers', 'orders']);
			assert.equal(left.indexes.length, shop.indexes.length - 1);
			assert.equal(left.views.length, shop.views.length - 1);
			assert.equal(left.routines.length, shop.routines.length - 1);
			const failed = await post('objects/drop', { profileId: id, objects: [{ schema: 'shop', name: 'nothing', kind: 'table' }] });
			assert.ok(failed.status >= 400);
			assert.match(failed.data.error, /nothing/);
		});

		test('[D4-2] 결과와 변경 건수, 잘림, 오류를 알린다', async t => {
			const { sql, post, id } = await open(t);
			const all = await sql('SELECT id, memo FROM shop.orders ORDER BY id');
			assert.deepEqual([all.columns.map(column => column.name), all.rows, all.truncated], [['id', 'memo'], [[1, null], [2, '큰 주문'], [3, '']], false]);
			const cut = await sql('SELECT id FROM shop.orders ORDER BY id', 2);
			assert.deepEqual([cut.rows, cut.rowCount, cut.truncated], [[[1], [2]], 2, true]);
			assert.equal((await sql('SELECT id FROM shop.orders', 3)).truncated, false, '딱 맞으면 잘린 것이 아니다');
			const updated = await sql("UPDATE shop.orders SET memo = '바꿈' WHERE customer_id = 1");
			assert.deepEqual([updated.kind, updated.affectedRows], ['update', 2]);
			const multi = await sql('SELECT 1 AS a; DELETE FROM shop.orders WHERE id = 3; SELECT count(*) AS n FROM shop.orders');
			assert.deepEqual(multi.results.map(result => [result.kind, result.kind === 'rows' ? Number(result.rows[0][0]) : result.affectedRows]), [['rows', 1], ['update', 1], ['rows', 2]]);
			const failed = await post('query', { profileId: id, sql: 'SELECT * FROM shop.nothing' });
			assert.ok(failed.status >= 400);
			assert.match(failed.data.error, /nothing/);
		});

		test('[D4-2] NULL·이진·참거짓·JSON과 소수를 그대로 보여준다', async t => {
			const { sql } = await open(t, { rows: false });
			const { rows: [row] } = await sql(postgres
				? "SELECT NULL, '\\x00ff'::bytea, true, '{\"a\":[1]}'::json, 12345678901234.56::numeric, 9007199254740993::bigint"
				: "SELECT NULL, x'00ff', 1, '{\"a\":[1]}', CAST(12345678901234.56 AS decimal(20,2)), '9007199254740993'");
			assert.deepEqual(row.map((value, index) => index === 2 ? Number(value) : value), [null, '0x00ff', 1, '{"a":[1]}', '12345678901234.56', '9007199254740993']);
		});

		test('[D4-2] 정밀도를 넘는 정수도 정확하게 보여준다', async t => {
			const { sql } = await open(t, { rows: false });
			assert.equal(String((await sql('SELECT CAST(9007199254740993 AS decimal(20,0)) AS d, 9007199254740993 AS n')).rows[0][1]), '9007199254740993');
			if (!postgres) assert.deepEqual((await sql('SELECT 42, CAST(18446744073709551615 AS unsigned), -9007199254740993')).rows[0], [42, '18446744073709551615', '-9007199254740993']);
		});

		test('[D4-2] 날짜와 시각을 DB에 저장된 값 그대로 보여준다', async t => {
			const { sql } = await open(t, { rows: false });
			const { rows: [row] } = await sql(postgres ? "SELECT DATE '2031-02-03', TIMESTAMP '2031-02-03 04:05:06'" : "SELECT CAST('2031-02-03' AS date), CAST('2031-02-03 04:05:06' AS datetime)");
			assert.deepEqual(row, ['2031-02-03', '2031-02-03 04:05:06']);
			if (!postgres) return;
			const { rows: [more] } = await sql("SET TIME ZONE 'Asia/Seoul'; SELECT TIMESTAMPTZ '2031-02-03 04:05:06+09', ARRAY[DATE '2031-02-03'], ARRAY[TIMESTAMP '2031-02-03 04:05:06.123456']");
			assert.deepEqual(more, ['2031-02-03 04:05:06+09', '["2031-02-03"]', '["2031-02-03 04:05:06.123456"]']);
		});

		test('[D4-3] 실행 계획을 보여주고, 측정하지 않으면 구문을 실행하지 않는다', async t => {
			const { post, sql, id } = await open(t);
			const explain = body => post('explain', { profileId: id, ...body });
			const plan = await explain({ sql: 'SELECT * FROM shop.orders WHERE amount > 10' });
			assert.equal(plan.status, 200, plan.data.error);
			assert.match(JSON.stringify(plan.data), /orders/);
			assert.equal((await explain({ sql: 'DELETE FROM shop.orders' })).status, 200);
			assert.equal(Number((await sql('SELECT count(*) FROM shop.orders')).rows[0][0]), 3);
		});

		test('[D4-3] 실행 계획을 측정한다', { todo: !postgres && '발견한 버그: MariaDB는 EXPLAIN ANALYZE를 지원하지 않는다' }, async t => {
			const { post, id } = await open(t);
			const { status, data } = await post('explain', { profileId: id, sql: 'SELECT * FROM shop.orders', analyze: true });
			assert.equal(status, 200, data.error);
			assert.match(JSON.stringify(data), /actual|r_rows/i);
		});

		test('[B4-1] 브리지를 거쳐도 서버 직접 연결과 같은 결과를 낸다', async t => {
			const { post, get, id } = await open(t);
			const agent = createLocalWslBridge({ port: 0 });
			const { url, token } = await agent.start();
			t.after(() => agent.close());
			const viaBridge = async (path, body) => {
				const response = await fetch(`${url}/api/db/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-htools-agent-token': token }, body: JSON.stringify({ profile: database.profile, ...body }) });
				return { status: response.status, data: await response.json() };
			};
			const plain = value => JSON.parse(JSON.stringify(value, (key, item) => key === 'durationMs' ? undefined : item));
			const table = { schema: 'shop', name: 'orders', kind: 'table' };
			assert.equal((await viaBridge('test', {})).data.ok, true);
			assert.deepEqual(plain((await viaBridge('catalog', {})).data), plain(await get(`catalog?profileId=${id}`)));
			assert.deepEqual(plain((await viaBridge('columns', { schema: 'shop', table: 'orders' })).data), plain(await get(`columns?profileId=${id}&schema=shop&table=orders`)));
			for (const [path, body] of [
				['query', { sql: 'SELECT * FROM shop.orders ORDER BY id', maxRows: 2 }],
				['query', { sql: 'SELECT * FROM shop.nothing' }],
				['explain', { sql: 'SELECT * FROM shop.customers' }],
				['objects/detail', { object: table, ref: table }],
				['objects/ddl', { objects: [table] }]
			]) {
				const [direct, bridged] = [await post(path, { profileId: id, ...body }), await viaBridge(path, body)];
				assert.deepEqual(plain(bridged.data), plain(direct.data), path);
				assert.equal(bridged.status >= 400, direct.status >= 400, path);
			}
			assert.equal((await viaBridge('objects/drop', { objects: [{ schema: 'shop', name: 'big_orders', kind: 'view' }] })).data.dropped, 1);
		});
	});
}
