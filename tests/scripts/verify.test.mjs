import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '../helpers/server.mjs';

const project = resolve(import.meta.dirname, '../..');

/** 기능 두 개짜리 임시 저장소에서 검증 스크립트를 실행한다. */
function makeRepo() {
	const root = tempDir();
	const write = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
	const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
	cpSync(join(project, 'scripts/verify.mjs'), join(root, 'scripts/verify.mjs'));
	symlinkSync(join(project, 'node_modules'), join(root, 'node_modules'));
	const verify = execFileSync('grep', ['-oE', '^(async )?function \\w+|^const \\w+ = (\\(|path)', join(root, 'scripts/verify.mjs')], { encoding: 'utf8' })
		.trim().split('\n').map(line => /(?:function|const) (\w+)/.exec(line)[1]);
	const feature = (id, extra) => ({ id, path: '가 > 나', name: id, how: ['단위'], priority: '상', tests: [], cases: [], gaps: [], functions: {}, api: [], ...extra });
	write('.gitignore', 'node_modules\n');
	write('package.json', '{"type":"module","scripts":{"typecheck":"true"},"dependencies":{}}');
	write('tsconfig.json', '{"compilerOptions":{"module":"nodenext","allowImportingTsExtensions":true,"noEmit":true},"include":["src"]}');
	write('src/client/tsconfig.json', '{"extends":"../../tsconfig.json"}');
	write('src/a.ts', 'export function add(a: number, b: number) {\n\treturn a + b;\n}\n\nexport function other() {\n\treturn 1;\n}\n');
	write('src/b.ts', "import { add } from './a.ts';\n\nexport function twice(a: number) {\n\treturn add(a, a);\n}\n");
	const testOf = (name, check) => `import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { ${name} } from '../src/${name === 'twice' ? 'b' : 'a'}.ts';\ntest('${name}', () => assert.equal(${check}));\n`;
	write('tests/add.test.mjs', testOf('add', 'add(1, 2), 3'));
	write('tests/twice.test.mjs', testOf('twice', 'twice(2), 4'));
	write('tests/other.test.mjs', testOf('other', 'other(), 1'));
	write('tests/feature-map.json', JSON.stringify({
		files: [{ match: '\\.md$' }, { match: '^(package|tests/feature-map)\\.json$', full: true }],
		features: [
			feature('X1-1', { tests: ['tests/add.test.mjs'], functions: { 'src/a.ts': ['add'] } }),
			feature('X1-2', { tests: ['tests/other.test.mjs'], functions: { 'src/a.ts': ['other'] } }),
			feature('X2-1', { tests: ['tests/twice.test.mjs'], functions: { 'src/b.ts': ['twice'] } }),
			feature('X3-1', { functions: { 'scripts/verify.mjs': verify } })
		]
	}));
	git('init', '-q');
	git('add', '-A');
	git('commit', '-qm', 'base');
	// node:test 안에서 실행하면 자식의 테스트 결과 형식이 바뀌므로 환경 변수를 뺀다.
	const { NODE_TEST_CONTEXT, ...env } = process.env;
	// 순수 테스트는 로컬 포트를 열 수 없는 환경에서도 실행돼야 한다.
	const blockLocalPort = `--import=data:text/javascript,${encodeURIComponent(`
		import { Server } from 'node:net';
		Server.prototype.listen = function () {
			this.emit('error', Object.assign(new Error('포트 열기 차단'), { code: 'EPERM' }));
		};
	`)}`;
	const run = (...args) => {
		const { status, stdout, stderr } = spawnSync(process.execPath, [blockLocalPort, 'scripts/verify.mjs', ...args], { cwd: root, env, encoding: 'utf8' });
		return { status, text: stdout + stderr };
	};
	const addFeatures = features => {
		const map = JSON.parse(readFileSync(join(root, 'tests/feature-map.json'), 'utf8'));
		map.features.push(...features.map(({ id, ...extra }) => feature(id, extra)));
		write('tests/feature-map.json', JSON.stringify(map));
	};
	const edit = (path, from, to) => {
		const text = readFileSync(join(root, path), 'utf8');
		assert.ok(text.includes(from), `${path}에 없는 문구: ${from}`);
		write(path, text.replace(from, to));
	};
	return { write, edit, run, addFeatures, commit: () => { git('add', '-A'); git('commit', '-qm', 'more'); } };
}

test('[C6-3] 바뀐 함수와 그 함수를 쓰는 기능의 테스트만 고르고 실패를 알린다', () => {
	const { write, run } = makeRepo();
	assert.deepEqual([run('--check').status, run('--check').text.includes('통과')], [0, true], run('--check').text);
	assert.match(run().text, /실행할 테스트 없음/);
	write('README.md', '문서');
	assert.match(run().text, /실행할 테스트 없음/, '문서만 바뀌면 실행하지 않는다');
	write('src/a.ts', 'export function add(a: number, b: number) {\n\treturn b + a;\n}\n\nexport function other() {\n\treturn 1;\n}\n');
	const selected = run('--dry-run').text;
	assert.match(selected, /대상 X1-1/);
	assert.match(selected, /함께 확인: X2-1/);
	assert.match(selected, /실행할 테스트: add, twice /);
	assert.doesNotMatch(selected, /X1-2|other/);
	const passed = run();
	assert.equal(passed.status, 0, passed.text);
	assert.match(passed.text, /통과 2, 실패 0/);
	write('src/a.ts', 'export function add(a: number, b: number) {\n\treturn a - b;\n}\n\nexport function other() {\n\treturn 1;\n}\n');
	const failed = run();
	assert.equal(failed.status, 1, failed.text);
	assert.match(failed.text, /실패 tests\/add\.test\.mjs/);
	assert.equal(run('X1-2').status, 0, 'ID를 지정하면 그 기능만 실행한다');
	assert.equal(run('X9-9').status, 1);
});

test('[C6-3] 분류되지 않은 함수와 연결되지 않은 테스트가 있으면 실패하고, 영향을 모르면 묻는다', () => {
	const { write, run } = makeRepo();
	write('src/c.ts', 'export function fresh() {\n\treturn 1;\n}\n');
	write('tests/lost.test.mjs', '');
	const checked = run('--check');
	assert.equal(checked.status, 1);
	assert.match(checked.text, /분류 안 된 함수: src\/c\.ts:fresh/);
	assert.match(checked.text, /연결되지 않은 테스트: tests\/lost\.test\.mjs/);
	write('unknown.bin', '');
	const asked = run('--dry-run');
	assert.equal(asked.status, 2);
	assert.match(asked.text, /unknown\.bin.*\n?.*사용자에게 묻는다/);
});

/** 두 구현(real, fake)과 a → b → c 호출, 공용 도우미가 있는 저장소를 만든다. */
function makeChain() {
	const repo = makeRepo();
	const { write, addFeatures, commit } = repo;
	const body = (name, expression) => `export function ${name}(value: number) {\n\treturn ${expression};\n}\n`;
	write('src/real.ts', body('step', 'value + 1'));
	write('src/fake.ts', body('step', 'value + 2'));
	write('src/one.ts', `import { step } from './real.ts';\nimport type { Shape } from './types.ts';\n\n${body('one', 'step(value)')}\nexport function apart() {\n\treturn 0;\n}\nexport type Local = Shape;\n`);
	write('src/types.ts', 'export interface Shape { a: number }\nexport interface Shape2 { a: number }\n');
	write('src/two.ts', `import { one } from './one.ts';\n\n${body('two', 'one(value)')}`);
	write('src/three.ts', `import { two } from './index.ts';\n\n${body('three', 'two(value)')}`);
	write('src/index.ts', "export { two } from './two.ts';\n");
	write('tests/helpers/check.mjs', "import assert from 'node:assert/strict';\nexport const same = (a, b) => assert.equal(a, b);\n");
	write('tests/helpers/outer.mjs', 'export { same } from "./check.mjs";\n');
	const testOf = (name, file, expected) => write(`tests/${name}.test.mjs`, `import { test } from 'node:test';\nimport { same } from './helpers/${file}.mjs';\nimport { ${name} } from '../src/${name}.ts';\ntest('${name}', () => same(${name}(1), ${expected}));\n`);
	testOf('one', 'check', 2);
	testOf('two', 'outer', 2);
	testOf('three', 'outer', 2);
	addFeatures([
		{ id: 'Y1-1', functions: { 'src/real.ts': ['step'] } },
		{ id: 'Y1-2', functions: { 'src/fake.ts': ['step'] } },
		{ id: 'Y2-1', tests: ['tests/one.test.mjs'], functions: { 'src/one.ts': ['one'] } },
		{ id: 'Y2-2', functions: { 'src/one.ts': ['apart'] } },
		{ id: 'Y3-1', tests: ['tests/two.test.mjs'], functions: { 'src/two.ts': ['two'] } },
		{ id: 'Y4-1', tests: ['tests/three.test.mjs'], functions: { 'src/three.ts': ['three'] } }
	]);
	commit();
	return repo;
}

test('[C6-3] 실행에 쓰는 import의 출처만 바뀌어도 그것을 쓰는 기능을 검사하고, import type은 제외한다', () => {
	const { edit, run } = makeChain();
	assert.equal(run('--check').status, 0, run('--check').text);
	edit('src/one.ts', "{ Shape }", "{ Shape2 as Shape }");
	assert.match(run('--dry-run').text, /실행할 테스트: 없음 \+ 타입 검사/);
	edit('src/one.ts', './real.ts', './fake.ts');
	const swapped = run();
	assert.match(swapped.text, /^Y2-1 /m);
	assert.doesNotMatch(swapped.text, /Y2-2/, '그 import를 쓰지 않는 기능은 고르지 않는다');
	assert.equal(swapped.status, 1, swapped.text);
	assert.match(swapped.text, /실패 tests\/one\.test\.mjs/);
});

test('[C6-3] 실행할 모듈의 순서만 바뀌어도 관련 기능을 검사한다', () => {
	const { write, edit, addFeatures, commit, run } = makeRepo();
	write('src/order.ts', 'export const order = { value: 0 };\n');
	write('src/first.ts', "import { order } from './order.ts';\norder.value = 1;\n");
	write('src/second.ts', "import { order } from './order.ts';\norder.value = 2;\n");
	const imports = "import './first.ts';\nimport './second.ts';";
	write('src/render.ts', `${imports}\nimport { order } from './order.ts';\nexport function render() { return order.value; }\n`);
	write('tests/render.test.mjs', "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { render } from '../src/render.ts';\ntest('render', () => assert.equal(render(), 2));\n");
	addFeatures([{ id: 'X4-1', tests: ['tests/render.test.mjs'], functions: {
		'src/first.ts': ['(모듈 코드)'], 'src/second.ts': ['(모듈 코드)'], 'src/render.ts': ['render']
	} }]);
	commit();
	assert.equal(run('X4-1').status, 0);
	edit('src/render.ts', imports, "import './second.ts';\nimport './first.ts';");
	const release = run('--release', '--base', 'HEAD');
	assert.equal(release.status, 1, release.text);
	assert.match(release.text, /실패 tests\/render\.test\.mjs/);
});

test('[C6-3] 다시 내보내기만 하는 파일이 바뀌면 그 파일을 불러오는 기능을 검사한다', () => {
	const { write, edit, run } = makeChain();
	write('src/index.ts', "export { step as two } from './fake.ts';\n");
	const result = run();
	assert.equal(result.status, 1, result.text);
	assert.match(result.text, /실패 tests\/three\.test\.mjs/);
	edit('src/three.ts', './index.ts', './two.ts');
	assert.equal(run('--dry-run').status, 2, '아무도 쓰지 않는 파일은 영향을 모르므로 묻는다');
});

test('[C6-3] 배포 전에는 여러 단계를 거쳐 영향받는 기능까지 검사한다', () => {
	const { edit, run } = makeChain();
	edit('src/one.ts', 'step(value)', 'step(value) + 1');
	assert.match(run('--dry-run').text, /실행할 테스트: one, two \+/);
	const release = run('--release', '--base', 'HEAD');
	assert.equal(release.status, 1, release.text);
	assert.match(release.text, /실패 tests\/three\.test\.mjs/);
});

test('[C6-3] 공용 도우미만 바뀌면 직접 또는 다른 도우미를 거쳐 쓰는 테스트를 실행한다', () => {
	const { write, edit, commit, run } = makeChain();
	write('tests/other/check.mjs', 'export const otherCheck = true;\n');
	edit('tests/add.test.mjs', 'import assert', "import './other/check.mjs';\nimport assert");
	commit();
	edit('tests/helpers/check.mjs', 'assert.equal(a, b)', 'assert.notEqual(a, b)');
	assert.match(run('--dry-run').text, /실행할 테스트: one, three, two\n/);
	const result = run();
	assert.equal(result.status, 1, result.text);
	for (const name of ['one', 'two', 'three']) assert.match(result.text, new RegExp(`실패 tests/${name}\\.test`));
	assert.doesNotMatch(result.text, /add\.test/);
});

test('[C6-3] npm 테스트 명령만 바뀌면 배포 검증에 직접 확인할 명령을 알린다', () => {
	const { edit, run } = makeRepo();
	edit('package.json', '"typecheck":"true"', '"typecheck":"true","test":"node --test"');
	const result = run('--release', '--base', 'HEAD');
	assert.equal(result.status, 2, result.text);
	assert.match(result.text, /npm 스크립트 변경\(test\).*직접 확인/);
	assert.doesNotMatch(result.text, /verify -- --all/);
});

test('[C6-3] npm 명령과 코드가 함께 바뀌면 코드 테스트도 실행한다', () => {
	const { edit, run } = makeRepo();
	edit('package.json', '"typecheck":"true"', '"typecheck":"true","test":"node --test"');
	edit('src/a.ts', 'a + b', 'b + a');
	const passed = run();
	assert.equal(passed.status, 2, passed.text);
	assert.match(passed.text, /통과 2, 실패 0/);
	assert.match(passed.text, /npm 스크립트 변경\(test\).*직접 확인/);
	const preview = run('--dry-run');
	assert.equal(preview.status, 2, preview.text);
	assert.match(preview.text, /실행할 테스트: add, twice[^]*npm 스크립트 변경\(test\)/);
	edit('src/a.ts', 'b + a', 'a - b');
	const failed = run('--release', '--base', 'HEAD');
	assert.equal(failed.status, 1, failed.text);
	assert.match(failed.text, /실패 tests\/add\.test\.mjs/);
});

test('[C6-3] 포트를 여는 테스트가 목록에 없으면 분류 오류로 알린다', () => {
	const { write, edit, run } = makeRepo();
	const missing = /localPortTests에 없는 포트 사용 테스트: tests\/add\.test\.mjs/;
	write('tests/add.test.mjs', "import { createServer } from 'node:net';\ncreateServer().listen(0);\n");
	assert.match(run('--check').text, missing);
	write('tests/add.test.mjs', "import { startServer as start } from './helpers/server.mjs';\nstart();\n");
	const checked = run('--check');
	assert.equal(checked.status, 1);
	assert.match(checked.text, missing);
	edit('tests/feature-map.json', '"features":', '"localPortTests":["tests/add.test.mjs"],"features":');
	assert.equal(run('--check').status, 0);
});

test('[C6-3] 쓰는 테스트가 없는 도우미는 미리보기에서도 알린다', () => {
	const { write, run } = makeRepo();
	write('tests/helpers/data.json', '{}');
	assert.match(run('--dry-run').text, /확인 필요 tests\/helpers\/data\.json: 쓰는 테스트를 찾지 못했다/);
});

test('[C6-3] 개발 중으로 등록한 파일은 분류와 테스트 없이 넘어가되 확인할 항목으로 알린다', () => {
	const { write, edit, run } = makeRepo();
	write('src/draw/pixels.ts', 'export const size = 1;\nexport function draw() {\n\treturn size;\n}\n');
	write('tests/draw.test.mjs', "throw new Error('아직 안 됨');\n");
	assert.equal(run('--check').status, 1);
	edit('tests/feature-map.json', '"features":', '"inProgress":["^src/draw/","^tests/draw\\\\."],"features":');
	assert.equal(run('--check').status, 0, run('--check').text);
	assert.match(run('--check').text, /확인 필요 개발 중인 파일 2개.*src\/draw\/pixels\.ts/);
	assert.equal(run('X1-1').status, 0);
	write('src/new.ts', 'export function fresh() {\n\treturn 1;\n}\n');
	assert.equal(run('--check').status, 1, '다른 파일은 그대로 검사한다');
});

test('[C6-3] 개발 중인 파일이 바뀌어도 함께 바뀐 다른 코드의 테스트를 고른다', () => {
	const { write, edit, addFeatures, commit, run } = makeRepo();
	write('tests/draw.test.mjs', "throw new Error('아직 안 됨');\n");
	addFeatures([{ id: 'X5-1', tests: ['tests/draw.test.mjs'], functions: { 'src/draw/pixels.ts': ['draw'] } }]);
	edit('tests/feature-map.json', '"features":', '"inProgress":["^src/draw/","^tests/draw\\\\."],"features":');
	commit();
	assert.equal(run('--check').status, 0, '먼저 등록한 함수가 아직 없어도 된다');
	write('src/draw/pixels.ts', 'export function draw() {\n\treturn 1;\n}\n');
	edit('src/a.ts', 'a + b', 'a - b');
	const result = run();
	assert.equal(result.status, 1, result.text);
	assert.match(result.text, /실패 tests\/add\.test\.mjs/);
	assert.match(result.text, /타입 검사 포함/);
	assert.doesNotMatch(result.text, /실패 tests\/draw\.test/, '개발 중인 테스트는 실행하지 않는다');
	assert.match(run('X5-1').text, /실패 tests\/draw\.test/, 'ID를 지정하면 실행한다');
});

test('[C6-3] 포트를 여는 테스트가 선택된 경우에만 포트 확인 실패를 알린다', () => {
	const { edit, run } = makeRepo();
	edit('tests/feature-map.json', '"features":', '"localPortTests":["tests/add.test.mjs"],"features":');
	const unit = run('X1-2');
	assert.equal(unit.status, 0, unit.text);
	const integration = run('X1-1');
	assert.equal(integration.status, 1, integration.text);
	assert.match(integration.text, /로컬 포트.*EPERM/);
});

test('[C6-3] todo로 표시한 알려진 버그는 실패로 세지 않고 이름을 보여준다', () => {
	const { edit, run } = makeChain();
	edit('tests/one.test.mjs', "test('one',", "test('고칠 것', { todo: '발견한 버그' }, () => same(1, 2));\ntest('one',");
	const result = run();
	assert.equal(result.status, 0, result.text);
	assert.match(result.text, /알려진 버그 고칠 것: 발견한 버그/);
});

test('[C6-3] 실행 환경이 없어 건너뛴 테스트는 통과로 숨기지 않고 확인할 항목으로 알린다', () => {
	const { edit, run } = makeChain();
	edit('tests/one.test.mjs', "test('one',", "test('one', { skip: 'DB 없음' },");
	const result = run();
	assert.equal(result.status, 0, result.text);
	assert.match(result.text, /확인 필요 tests\/one\.test\.mjs: 건너뛴 테스트가 있다\(DB 없음\)/);
	assert.match(result.text, /미검증 항목 1개/);
});
