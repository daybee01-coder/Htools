import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { bundleClientModule } from './client-module.mjs';

const profile = (id, name, rest) => ({ id, name, dialect: 'postgres', host: `${id}.test`, port: 5432, database: 'app', user: 'tester', environment: 'development', ...rest });
const PROFILES = [
	profile('p1', '주문DB', { folder: '운영', environment: 'production', readOnly: true }),
	profile('p2', '개발DB', { dialect: 'mysql', port: 3306 }),
	profile('p3', '통계DB', { dialect: 'oracle', port: 1521, environment: 'staging', useLocalBridge: true })
];
const CATALOGS = {
	p1: { schemas: [
		{
			name: 'public',
			tables: [
				{ name: 'orders', kind: 'table', comment: '주문 내역', estimatedRows: 1200 },
				{ name: 'users', kind: 'table' }
			],
			views: [{ name: 'v_orders', kind: 'view' }, { name: 'mv_daily', kind: 'materialized-view' }],
			indexes: [{ name: 'idx_users', kind: 'index', table: 'users', detail: 'users.email' }],
			sequences: [],
			routines: [{ name: 'fn_total', kind: 'function', comment: '합계', dropArguments: 'integer' }]
		},
		{ name: 'audit', tables: [{ name: 'log', kind: 'table' }], others: [{ name: 'trg_log', kind: 'trigger' }] }
	] },
	p2: { schemas: [{ name: 'shop', tables: [{ name: 'items', kind: 'table' }] }] }
};
const COLUMNS = [
	{ name: 'id', typeName: 'bigint', isPrimaryKey: true, nullable: false },
	{ name: 'memo', typeName: 'text', nullable: true, comment: '비고' }
];
const PUBLIC_REF = { profileId: 'p1', schema: 'public' };
const ORDERS = { ...PUBLIC_REF, name: 'orders', kind: 'table' };
const USERS = { ...PUBLIC_REF, name: 'users', kind: 'table' };
const INDEX = { ...PUBLIC_REF, name: 'idx_users', kind: 'index', table: 'users' };

let browser;
let bundle;
let html;
before(async () => {
	browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
	bundle = await bundleClientModule('../../tests/browser/dbconn-tree.entry.ts');
	html = (await readFile(new URL('../../public/index.html', import.meta.url), 'utf8'))
		.replace(/<script[\s\S]*?<\/script>|<link[^>]*>/g, '')
		.replace('</head>', '<style>[hidden], .module-view:not(#view-dbconn) { display: none !important; }</style></head>');
});
after(() => browser?.close());

/** 모의 API가 연결된 새 페이지에 DB 연결 트리를 띄운다. */
async function openTree(t, { folders = ['운영', '운영/야간', '빈폴더'], profiles = PROFILES, deleteFolderError = '' } = {}) {
	const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
	const page = await context.newPage();
	const server = structuredClone({ folders, profiles });
	const calls = [];
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	t.after(async () => {
		await context.close();
		assert.deepEqual(errors, []);
	});

	const respond = (method, path, params, body) => {
		if (path === '/api/dbconn/profiles') return server;
		if (path === '/api/dbconn/catalog') return CATALOGS[params.get('profileId')];
		if (path === '/api/dbconn/columns') return { columns: COLUMNS };
		if (path === '/api/dbconn/query') return { kind: 'rows', columns: ['id'], rows: [[1]], rowCount: 1, durationMs: 1 };
		if (path === '/api/dbconn/test') return { durationMs: 7 };
		if (path === '/api/dbconn/objects/ddl') return { ddl: 'CREATE TABLE x ();' };
		if (path === '/api/dbconn/objects/detail') return { columns: COLUMNS };
		if (path === '/api/dbconn/sql-files' && method === 'POST') return { id: `sql-${calls.length}`, ...body };
		const moved = /^\/api\/dbconn\/profiles\/(\w+)\/move$/.exec(path);
		if (moved) server.profiles.find(p => p.id === moved[1]).folder = body.folder;
		return {};
	};
	await page.route('http://localhost/**', route => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
		if (url.pathname === '/tree.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
		if (!url.pathname.startsWith('/api/')) return route.fulfill({ status: 404 });
		const body = request.postDataJSON();
		calls.push([`${request.method()} ${decodeURIComponent(url.pathname + url.search)}`, ...(body ? [body] : [])]);
		if (deleteFolderError && request.method() === 'DELETE' && url.pathname === '/api/dbconn/folders') {
			return route.fulfill({ status: 500, json: { error: deleteFolderError } });
		}
		return route.fulfill({ json: respond(request.method(), url.pathname, url.searchParams, body) });
	});
	await page.addInitScript(() => {
		window.copied = [];
		window.pending = 0;
		const { fetch } = window;
		window.fetch = (...args) => {
			window.pending += 1;
			return fetch(...args).finally(() => { window.pending -= 1; });
		};
		Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied.push(text); } } });
	});
	await page.goto('http://localhost/');
	await page.evaluate(async () => {
		window.app = await import('/tree.js');
		document.querySelector('#app-shell').hidden = false;
		window.app.wireDbconnEvents();
		await window.app.loadDbProfiles();
	});
	calls.length = 0;

	const row = name => page.locator('#db-profiles .tree-row').filter({ has: page.getByText(name, { exact: true }) });
	// 이어지는 API 호출까지 끝나도록, 요청이 없는 상태가 잠시 유지될 때까지 기다린다.
	const settle = () => page.evaluate(async () => {
		for (let idle = 0; idle < 4; idle = window.pending ? 0 : idle + 1) await new Promise(resolve => setTimeout(resolve, 10));
	});
	const click = async (name, options) => { await row(name).locator('.tree-name').click(options); await settle(); };
	return {
		page, row, settle, click,
		rightClick: name => click(name, { button: 'right' }),
		dblclick: async name => { await row(name).locator('.tree-name').dblclick(); await settle(); },
		search: text => page.fill('#db-search', text),
		/** 화면의 행을 위에서부터 "들여쓰기 | 내용 | 클래스 | title"로 적는다. 아이콘은 SVG_ICONS의 이름으로 바꾼다. */
		rows: () => page.evaluate(() => {
			const icon = svg => {
				const holder = document.createElement('div');
				return Object.keys(window.app.SVG_ICONS).find(name => {
					holder.innerHTML = window.app.SVG_ICONS[name];
					return holder.innerHTML === svg.outerHTML;
				});
			};
			const describe = el => {
				if (el.tagName === 'IMG') return `<${el.getAttribute('src').split('/').pop()} ${el.alt} "${el.title}">`;
				const svg = el.querySelector('svg');
				if (svg) return el.tagName === 'BUTTON' ? `[${icon(svg)}]` : `<${icon(svg)}>`;
				if (el.classList.contains('tree-sub')) return `(${el.textContent})`;
				return el.classList.contains('format-badge') ? `{${el.textContent}: ${el.title}}` : el.textContent;
			};
			return [...document.querySelector('#db-profiles').children].map(el => [
				parseInt(el.style.paddingLeft, 10) || 0,
				el.children.length ? [...el.children].map(describe).join(' ') : el.textContent,
				el.className.replace(/^tree-row ?/, ''),
				el.title
			].join(' | '));
		}),
		names: () => page.locator('#db-profiles > *').evaluateAll(els => els.map(el => (el.querySelector('.tree-name') || el).textContent)),
		selected: () => page.locator('#db-profiles .selected .tree-name').allTextContents(),
		visibleOrder: () => page.evaluate(() => JSON.parse(JSON.stringify(window.app.state.dbconn.visibleObjectOrder))),
		menu: () => page.locator('#context-menu:not([hidden]) > *').evaluateAll(els => els.map(el => el.tagName === 'HR'
			? '-'
			: [...el.children].map(child => child.textContent).join(' / ') + (el.classList.contains('danger') ? ' !' : ''))),
		choose: async label => { await page.locator('#context-menu button').filter({ has: page.getByText(label, { exact: true }) }).click(); await settle(); },
		takeCalls: () => calls.splice(0),
		takeCopied: () => page.evaluate(() => window.copied.splice(0)),
		modal: () => page.evaluate(() => (document.querySelector('#modal-backdrop').hidden ? null : document.querySelector('#modal-title').textContent)),
		closeModal: () => page.evaluate(() => { document.querySelector('#modal-backdrop').hidden = true; }),
		collapsedFolders: () => page.evaluate(() => JSON.parse(localStorage.getItem('htools.db.collapsedFolders'))),
		toast: () => page.locator('#toast').textContent()
	};
}

const OTHER_FOLDERS = ['6 | <chevronOpen> <folder> 운영/야간 () |  | ', '6 | <chevronOpen> <folder> 빈폴더 () |  | '];
const ROOT_PROFILES = [
	'6 | <chevronClosed> <mysql-off.svg mysql "MYSQL · 개발 · 연결 안 됨"> 개발DB [more] |  | ',
	'6 | <chevronClosed> <oracle-off-staging.svg oracle "ORACLE · 스테이징 · 연결 안 됨"> 통계DB {로컬: 내 PC 로컬 브리지(127.0.0.1)에서 직접 연결} [more] |  | '
];
const CONNECTED_P1 = '20 | <chevronOpen> <postgres-on-production.svg postgres "POSTGRES · 운영 · 연결됨"> 주문DB {RO: 읽기 전용} [more] | active | ';

/** 주문DB에 연결하고 public의 분류를 모두 펼친다. */
async function openConnectedTree(t, options) {
	const tree = await openTree(t, options);
	for (const name of ['주문DB', '뷰', '인덱스', '시퀀스', '함수 · 프로시저']) await tree.click(name);
	tree.takeCalls();
	return tree;
}

test('등록된 연결이 없으면 안내 문구만 보인다', async t => {
	const tree = await openTree(t, { folders: [], profiles: [] });
	assert.deepEqual(await tree.rows(), ['0 | 등록된 데이터베이스 연결이 없습니다. | muted pad-sm | ']);
});

test('폴더·프로필·스키마·분류·객체·컬럼을 순서대로 그린다', async t => {
	const tree = await openTree(t);
	assert.deepEqual(await tree.rows(), [
		'6 | <chevronOpen> <folder> 운영 (1) |  | ',
		'20 | <chevronClosed> <postgres-off-production.svg postgres "POSTGRES · 운영 · 연결 안 됨"> 주문DB {RO: 읽기 전용} [more] |  | ',
		...OTHER_FOLDERS,
		...ROOT_PROFILES
	]);

	await tree.click('주문DB');
	assert.deepEqual(tree.takeCalls(), [['GET /api/dbconn/catalog?profileId=p1']]);
	for (const name of ['뷰', '인덱스', '시퀀스', '함수 · 프로시저', 'audit', '기타 객체', 'orders']) await tree.click(name);
	assert.deepEqual(tree.takeCalls(), [['GET /api/dbconn/columns?profileId=p1&schema=public&table=orders']]);
	assert.deepEqual(await tree.rows(), [
		'6 | <chevronOpen> <folder> 운영 (1) |  | ',
		CONNECTED_P1,
		'34 | <chevronOpen> <folder> public (6) |  | ',
		'48 | <chevronOpen> <folder> 테이블 (2) |  | ',
		'62 | <chevronOpen> <table> orders (~1,200행) | selected | orders — 주문 내역',
		'76 | <key> id (bigint NN) |  | id (bigint)',
		'76 | <column> memo (text) |  | memo (text) — 비고',
		'62 | <chevronClosed> <table> users |  | public.users',
		'48 | <chevronOpen> <folder> 뷰 (2) |  | ',
		'62 | <chevronClosed> <view> v_orders |  | public.v_orders',
		'62 | <chevronClosed> <view> mv_daily (MVIEW) |  | public.mv_daily',
		'48 | <chevronOpen> <folder> 인덱스 (1) |  | ',
		'74 | <index> idx_users (users.email) |  | idx_users (users.email)',
		'48 | <chevronOpen> <folder> 시퀀스 (0) |  | ',
		'74 | 항목 없음 | muted | ',
		'48 | <chevronOpen> <folder> 함수 · 프로시저 (1) |  | ',
		'74 | <routine> fn_total |  | fn_total — 합계',
		'34 | <chevronOpen> <folder> audit (2) |  | ',
		'48 | <chevronOpen> <folder> 테이블 (1) |  | ',
		'62 | <chevronClosed> <table> log |  | audit.log',
		'48 | <chevronClosed> <folder> 뷰 (0) |  | ',
		'48 | <chevronClosed> <folder> 인덱스 (0) |  | ',
		'48 | <chevronClosed> <folder> 시퀀스 (0) |  | ',
		'48 | <chevronClosed> <folder> 함수 · 프로시저 (0) |  | ',
		'48 | <chevronOpen> <folder> 기타 객체 (1) |  | ',
		'74 | <object> trg_log |  | trg_log',
		...OTHER_FOLDERS,
		...ROOT_PROFILES
	]);
});

test('접기와 펼치기', async t => {
	const tree = await openTree(t);
	const collapsed = ['운영', '운영/야간', '빈폴더', '개발DB', '통계DB'];
	await tree.click('운영');
	assert.deepEqual([await tree.names(), await tree.collapsedFolders()], [collapsed, ['운영']]);
	assert.equal((await tree.rows())[0], '6 | <chevronClosed> <folder> 운영 (1) | active | ');
	await tree.click('운영');
	assert.deepEqual([(await tree.names())[1], await tree.collapsedFolders()], ['주문DB', []]);

	const under = async () => (await tree.names()).slice(1, -4);
	await tree.click('주문DB');
	const categories = ['뷰', '인덱스', '시퀀스', '함수 · 프로시저'];
	assert.deepEqual(await under(), ['주문DB', 'public', '테이블', 'orders', 'users', ...categories, 'audit']);
	await tree.click('테이블');
	assert.deepEqual(await under(), ['주문DB', 'public', '테이블', ...categories, 'audit']);
	await tree.click('public');
	assert.deepEqual(await under(), ['주문DB', 'public', 'audit']);
	await tree.click('public');
	assert.deepEqual(await under(), ['주문DB', 'public', '테이블', 'orders', 'users', ...categories, 'audit']);
	await tree.click('orders');
	assert.deepEqual((await under()).slice(3, 7), ['orders', 'id', 'memo', 'users']);
	await tree.click('orders');
	assert.deepEqual((await under()).slice(3, 5), ['orders', 'users']);
	tree.takeCalls();
	await tree.click('orders');
	assert.deepEqual([(await under())[4], tree.takeCalls()], ['id', []], '컬럼은 다시 조회하지 않는다');
	await tree.click('주문DB');
	assert.deepEqual([await under(), tree.takeCalls()], [['주문DB'], []]);
});

test('검색은 이름·주석·연결 정보로 거르고 일치한 가지를 펼친다', async t => {
	const tree = await openTree(t);
	const find = async text => { await tree.search(text); return tree.names(); };
	assert.deepEqual(await find('MYSQL'), ['개발DB']);
	assert.deepEqual(await find('p3.test'), ['통계DB']);
	assert.deepEqual(await find('빈폴'), ['빈폴더']);
	assert.deepEqual(await find('운영'), ['운영', '주문DB', '운영/야간']);
	assert.deepEqual(await find('orders'), ['일치하는 연결 또는 객체가 없습니다.'], '연결 전에는 객체를 찾지 않는다');
	assert.deepEqual(await tree.rows(), ['0 | 일치하는 연결 또는 객체가 없습니다. | muted pad-sm | ']);

	await find('');
	await tree.click('주문DB');
	await tree.click('public');
	await tree.click('주문DB');
	await tree.click('운영');
	await tree.search(' ORDER ');
	assert.deepEqual(await tree.rows(), [
		'6 | <chevronOpen> <folder> 운영 (1) |  | ',
		CONNECTED_P1,
		'34 | <chevronOpen> <folder> public (2) |  | ',
		'48 | <chevronOpen> <folder> 테이블 (1) |  | ',
		'62 | <chevronClosed> <table> orders (~1,200행) |  | orders — 주문 내역',
		'48 | <chevronOpen> <folder> 뷰 (1) |  | ',
		'62 | <chevronClosed> <view> v_orders |  | public.v_orders'
	].map((row, i) => (i === 0 ? row.replace(' |  | ', ' | active | ') : row)));
	assert.deepEqual((await tree.visibleOrder()).map(entry => entry.ref.name), ['orders', 'v_orders']);
	assert.deepEqual(await find('합계'), ['운영', '주문DB', 'public', '함수 · 프로시저', 'fn_total']);
	assert.deepEqual(await find('trg'), ['운영', '주문DB', 'audit', '기타 객체', 'trg_log']);
	assert.deepEqual(await find('audit'), ['운영', '주문DB', 'audit', '테이블', 'log', '기타 객체', 'trg_log']);
	assert.deepEqual(await find('주문db'), ['운영', '주문DB'], '연결 이름이 맞으면 하위 접힘 상태를 유지한다');
	assert.deepEqual(await find(''), ['운영', '운영/야간', '빈폴더', '개발DB', '통계DB'], '검색을 지우면 접힘 상태로 돌아간다');
});

test('단일·Ctrl·Shift 선택과 보이는 객체 순서', async t => {
	const tree = await openConnectedTree(t);
	assert.deepEqual(await tree.visibleOrder(), [
		{ key: 'p1::table::public.orders', ref: ORDERS },
		{ key: 'p1::table::public.users', ref: USERS },
		{ key: 'p1::view::public.v_orders', ref: { ...PUBLIC_REF, name: 'v_orders', kind: 'view' } },
		{ key: 'p1::materialized-view::public.mv_daily', ref: { ...PUBLIC_REF, name: 'mv_daily', kind: 'materialized-view' } },
		{ key: 'p1::index::public.users.idx_users', ref: INDEX },
		{ key: 'p1::function::public.fn_total', ref: { ...PUBLIC_REF, name: 'fn_total', kind: 'function', dropArguments: 'integer' } }
	]);
	const pick = async (name, ...modifiers) => { await tree.click(name, { modifiers }); return tree.selected(); };
	assert.deepEqual(await pick('users', 'Shift'), ['users'], '기준이 없으면 단일 선택');
	assert.deepEqual(await pick('idx_users'), ['idx_users']);
	tree.takeCalls();
	assert.deepEqual(await pick('v_orders', 'Shift'), ['v_orders', 'mv_daily', 'idx_users'], '거꾸로도 범위 선택');
	assert.deepEqual(await pick('fn_total', 'Shift'), ['idx_users', 'fn_total'], '기준은 그대로다');
	assert.deepEqual(await pick('orders', 'Control'), ['orders', 'idx_users', 'fn_total']);
	assert.deepEqual(await pick('idx_users', 'Control'), ['orders', 'fn_total'], '다시 누르면 해제');
	assert.deepEqual(await pick('v_orders', 'Control', 'Shift'), ['orders', 'v_orders', 'mv_daily', 'idx_users', 'fn_total']);
	assert.deepEqual(tree.takeCalls(), [], 'Ctrl·Shift 선택은 컬럼을 펼치지 않는다');

	await tree.click('개발DB');
	assert.deepEqual(await pick('items', 'Control'), ['items'], '다른 연결의 객체는 함께 선택하지 않는다');
	assert.deepEqual(await pick('orders', 'Shift'), ['orders', 'users', 'v_orders', 'mv_daily', 'idx_users', 'fn_total'], '연결을 넘는 범위에서는 누른 쪽 연결의 객체만 선택한다');
});

test('더블클릭: 테이블은 조회하고 나머지는 상세를 연다', async t => {
	const tree = await openConnectedTree(t);
	const detail = ref => [['POST /api/dbconn/objects/detail', { profileId: 'p1', ref }]];
	await tree.dblclick('users');
	assert.deepEqual(tree.takeCalls(), [
		['GET /api/dbconn/columns?profileId=p1&schema=public&table=users'],
		['POST /api/dbconn/query', { profileId: 'p1', sql: 'SELECT * FROM public.users LIMIT 200;', maxRows: 1000 }]
	]);
	await tree.dblclick('idx_users');
	assert.deepEqual([tree.takeCalls(), await tree.modal()], [detail(INDEX), '객체 상세 — public.idx_users']);
	await tree.closeModal();
	await tree.click('orders');
	tree.takeCalls();
	await tree.dblclick('memo');
	assert.deepEqual([tree.takeCalls(), await tree.modal()], [detail(ORDERS), '객체 상세 — public.orders']);
});

test('폴더와 프로필의 메뉴', async t => {
	const tree = await openTree(t);
	await tree.rightClick('운영');
	assert.deepEqual(await tree.menu(), ['커넥션 추가', '폴더 삭제 !']);
	await tree.choose('폴더 삭제');
	assert.deepEqual([await tree.modal(), tree.takeCalls()], ['폴더 삭제', []]);
	await tree.page.click('#m-ok');
	await tree.settle();
	assert.deepEqual(tree.takeCalls(), [['DELETE /api/dbconn/folders?folder=운영'], ['GET /api/dbconn/profiles']]);

	const common = ['연결 테스트', '새 SQL 편집기', '연결 URL 복사', '-', '편집', '이름 변경 / F2', '복사', '-', '삭제 !'];
	await tree.row('주문DB').locator('.tree-action-btn').click();
	assert.deepEqual([await tree.menu(), tree.takeCalls()], [['연결', ...common], []], '버튼은 행 클릭으로 이어지지 않는다');
	await tree.choose('연결');
	assert.deepEqual(tree.takeCalls(), [['GET /api/dbconn/catalog?profileId=p1']]);
	const choose = async label => { await tree.rightClick('주문DB'); await tree.choose(label); return tree.takeCalls(); };
	await tree.rightClick('주문DB');
	assert.deepEqual(await tree.menu(), ['스키마 새로고침', '연결 해제', ...common]);
	assert.deepEqual(await choose('스키마 새로고침'), [['GET /api/dbconn/catalog?profileId=p1']]);
	assert.deepEqual([await choose('연결 테스트'), await tree.toast()], [[['POST /api/dbconn/test', { profileId: 'p1' }]], '연결 성공 (7ms)']);
	assert.deepEqual((await choose('새 SQL 편집기'))[0], ['POST /api/dbconn/sql-files', { title: 'SQL-1', sql: '', profileId: 'p1' }]);
	await choose('연결 URL 복사');
	assert.deepEqual(await tree.takeCopied(), ['postgresql://tester@p1.test:5432/app']);
	assert.deepEqual([await choose('복사'), await tree.toast()], [[], '연결을 복사했습니다.']);
	for (const [label, title] of [['편집', '커넥션 편집'], ['이름 변경', '연결 이름 변경'], ['삭제', '커넥션 삭제']]) {
		assert.deepEqual([await choose(label), await tree.modal()], [[], title]);
		await tree.closeModal();
	}
	assert.deepEqual([await choose('연결 해제'), (await tree.names()).slice(0, 3)], [[], ['운영', '주문DB', '운영/야간']]);
});

test('객체와 컬럼의 메뉴', async t => {
	const tree = await openConnectedTree(t);
	const choose = async (name, label) => { await tree.rightClick(name); await tree.choose(label); return tree.takeCalls(); };
	const ddl = objects => ['POST /api/dbconn/objects/ddl', { profileId: 'p1', objects }];
	const detail = ref => ['POST /api/dbconn/objects/detail', { profileId: 'p1', ref }];
	const tail = ['-', 'DDL 쿼리 추출 (새 탭)', 'DDL 클립보드 복사', '이름 복사', '-', '삭제 (DROP) !'];

	await tree.rightClick('orders');
	assert.deepEqual([await tree.menu(), await tree.selected(), tree.takeCalls()], [
		['상위 200건 조회', '상세 보기', '컬럼 보기', '-', 'SELECT 쿼리 생성', 'INSERT 템플릿 생성', ...tail], ['orders'], []
	]);
	assert.deepEqual(await choose('orders', '컬럼 보기'), [['GET /api/dbconn/columns?profileId=p1&schema=public&table=orders']]);
	assert.deepEqual([await choose('orders', '컬럼 보기'), await tree.row('memo').count()], [[], 1], '이미 펼쳐져 있어도 접지 않는다');
	assert.deepEqual(await choose('orders', '상위 200건 조회'), [
		['POST /api/dbconn/query', { profileId: 'p1', sql: 'SELECT * FROM public.orders LIMIT 200;', maxRows: 1000 }]
	]);
	assert.deepEqual(await choose('orders', '상세 보기'), [detail(ORDERS)]);
	await tree.closeModal();
	const newTab = calls => calls.find(([call]) => call === 'POST /api/dbconn/sql-files')[1];
	assert.deepEqual(newTab(await choose('orders', 'SELECT 쿼리 생성')), { title: 'SELECT_orders', sql: 'SELECT id,\n       memo\n  FROM public.orders;', profileId: 'p1' });
	assert.equal(newTab(await choose('orders', 'INSERT 템플릿 생성')).title, 'INSERT_orders');

	await tree.rightClick('idx_users');
	assert.deepEqual([await tree.menu(), await tree.selected()], [['상세 보기', ...tail], ['idx_users']]);
	assert.deepEqual(await choose('idx_users', '상세 보기'), [detail(INDEX)]);
	await tree.closeModal();
	const extracted = await choose('idx_users', 'DDL 쿼리 추출 (새 탭)');
	assert.deepEqual([extracted[0], newTab(extracted).title], [ddl([INDEX]), 'DDL_idx_users']);
	assert.deepEqual([await choose('idx_users', 'DDL 클립보드 복사'), await tree.takeCopied()], [[ddl([INDEX])], ['CREATE TABLE x ();']]);
	await choose('idx_users', '이름 복사');
	assert.deepEqual(await tree.takeCopied(), ['public.idx_users']);
	assert.deepEqual([await choose('idx_users', '삭제 (DROP)'), await tree.toast()], [[], '읽기 전용 연결에서는 객체를 삭제할 수 없습니다.']);

	await tree.click('users', { modifiers: ['Control'] });
	await tree.rightClick('users');
	assert.deepEqual([await tree.menu(), await tree.selected()], [
		['선택한 2개 DDL 추출 (새 탭)', '선택한 2개 DDL 복사', '선택한 2개 이름 복사', '-', '선택한 2개 삭제 (DROP) !'], ['users', 'idx_users']
	]);
	assert.deepEqual((await choose('users', '선택한 2개 DDL 추출 (새 탭)'))[0], ddl([INDEX, USERS]));
	assert.deepEqual(await choose('users', '선택한 2개 DDL 복사'), [ddl([INDEX, USERS])]);
	await tree.takeCopied();
	await choose('users', '선택한 2개 이름 복사');
	assert.deepEqual(await tree.takeCopied(), ['public.idx_users\npublic.users']);
	assert.deepEqual([await choose('users', '선택한 2개 삭제 (DROP)'), await tree.toast()], [[], '읽기 전용 연결에서는 객체를 삭제할 수 없습니다.']);

	await tree.rightClick('memo');
	assert.deepEqual([await tree.menu(), await tree.selected()], [['컬럼 이름 복사', '테이블 상세 보기'], ['users', 'idx_users']]);
	await tree.choose('컬럼 이름 복사');
	assert.deepEqual(await tree.takeCopied(), ['memo']);
	assert.deepEqual(await choose('memo', '테이블 상세 보기'), [detail(ORDERS)]);
	await tree.closeModal();

	await tree.click('개발DB');
	await choose('items', '삭제 (DROP)');
	assert.deepEqual([await tree.modal(), await tree.page.textContent('.db-drop-preview')], ['객체 삭제 (1개)', 'DROP TABLE `shop`.`items`;']);
});

test('드래그로 프로필과 폴더를 옮긴다', async t => {
	const tree = await openTree(t);
	const { page } = tree;
	const marks = () => page.locator('#view-dbconn .dragging, #view-dbconn .drop-target').evaluateAll(els => els.map(el => [
		el.id || el.querySelector('.tree-name').textContent, el.classList.contains('dragging') ? 'dragging' : 'drop-target'
	].join(' ')));
	const dragOver = async (from, to) => {
		await tree.row(from).locator('.tree-name').hover();
		await page.mouse.down();
		await tree.row(to).locator('.tree-name').hover();
		await tree.row(to).locator('.tree-name').hover({ position: { x: 3, y: 3 } });
		return marks();
	};
	const drop = async () => { await page.mouse.up(); await tree.settle(); return [tree.takeCalls(), await marks()]; };
	const reload = ['GET /api/dbconn/profiles'];

	assert.deepEqual(await dragOver('개발DB', '빈폴더'), ['빈폴더 drop-target', '개발DB dragging']);
	assert.deepEqual(await drop(), [[['POST /api/dbconn/profiles/p2/move', { folder: '빈폴더' }], reload], []]);
	assert.deepEqual([await tree.names(), await tree.toast()], [
		['운영', '주문DB', '운영/야간', '빈폴더', '개발DB', '통계DB'], '“개발DB” 연결을 빈폴더(으)로 이동했습니다.'
	]);

	assert.deepEqual(await dragOver('운영', '빈폴더'), ['운영 dragging', '빈폴더 drop-target']);
	assert.deepEqual(await drop(), [[['POST /api/dbconn/folders/move', { sourceFolder: '운영', targetParentFolder: '빈폴더' }], reload], []]);

	assert.deepEqual(await dragOver('운영', '운영/야간'), ['운영 dragging'], '하위 폴더에는 놓을 수 없다');
	assert.deepEqual(await drop(), [[], []]);

	assert.deepEqual(await dragOver('개발DB', '통계DB'), ['db-profiles drop-target', '개발DB dragging'], '폴더 밖은 최상위로 옮긴다');
	assert.deepEqual(await drop(), [[['POST /api/dbconn/profiles/p2/move', { folder: '' }], reload], []]);
});

test('폴더를 삭제하지 못하면 오류를 알린다', async t => {
	const tree = await openTree(t, { deleteFolderError: '폴더를 삭제하지 못했습니다.' });
	await tree.rightClick('운영');
	await tree.choose('폴더 삭제');
	await tree.page.click('#m-ok');
	await tree.settle();
	assert.equal(await tree.toast(), '폴더를 삭제하지 못했습니다.');
	assert.deepEqual(tree.takeCalls(), [['DELETE /api/dbconn/folders?folder=운영']]);
});

test('검색 중에 폴더를 누르면 선택만 하고 접힘 상태는 바꾸지 않는다', async t => {
	const tree = await openTree(t);
	await tree.click('빈폴더');
	assert.deepEqual(await tree.collapsedFolders(), ['빈폴더']);
	await tree.search('운영');
	await tree.click('운영');
	assert.match((await tree.rows())[0], / 운영 \(1\) \| active \| /);
	await tree.search('빈폴더');
	await tree.click('빈폴더');
	assert.deepEqual(await tree.collapsedFolders(), ['빈폴더']);
	await tree.search('');
	assert.deepEqual(await tree.names(), ['운영', '주문DB', '운영/야간', '빈폴더', '개발DB', '통계DB']);
});

test('검색이나 접기로 가려진 객체는 메뉴와 Delete 키의 대상에서 빠진다', async t => {
	const writable = PROFILES.map(p => ({ ...p, readOnly: false }));
	const tree = await openConnectedTree(t, { profiles: writable });
	const pressDelete = async () => {
		await tree.page.focus('#db-profiles');
		await tree.page.keyboard.press('Delete');
		await tree.settle();
		const title = await tree.modal();
		await tree.closeModal();
		return title;
	};
	await tree.click('idx_users');
	await tree.click('orders', { modifiers: ['Control'] });
	await tree.click('users', { modifiers: ['Control'] });
	assert.equal(await pressDelete(), '객체 삭제 (3개)');

	await tree.click('인덱스');
	await tree.rightClick('users');
	assert.equal((await tree.menu()).at(-1), '선택한 2개 삭제 (DROP) !');
	await tree.choose('선택한 2개 이름 복사');
	assert.deepEqual(await tree.takeCopied(), ['public.orders\npublic.users']);
	assert.equal(await pressDelete(), '객체 삭제 (2개)');

	await tree.search('주문 내역');
	await tree.rightClick('orders');
	assert.equal((await tree.menu()).at(-1), '삭제 (DROP) !', '보이는 선택이 하나면 단일 메뉴를 연다');
	await tree.search('v_orders');
	assert.equal(await pressDelete(), null, '보이는 선택이 없으면 아무것도 하지 않는다');

	await tree.search('');
	assert.deepEqual(await tree.selected(), ['orders', 'users'], '가려져도 선택은 남는다');
	await tree.click('인덱스');
	assert.equal(await pressDelete(), '객체 삭제 (3개)');
});
