import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '../helpers/server.mjs';

const script = resolve(import.meta.dirname, '../../scripts/release.sh');

/** 운영 경로와 Docker·curl은 가짜로 교체하고 Git은 임시 저장소에서만 실행한다. */
function makeRepo() {
	const root = tempDir();
	const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' }).trim();
	mkdirSync(join(root, 'scripts'));
	const tmp = tempDir();
	const calls = join(tmp, 'calls');
	writeFileSync(calls, '');
	writeFileSync(join(tmp, 'docker-compose.yml'), '');
	const source = readFileSync(script, 'utf8').replace('production=/app/Htools', 'production="$TMPDIR"');
	assert.ok(!source.includes('/app/Htools'));
	writeFileSync(join(root, 'scripts/release.sh'), source);
	for (const name of ['docker', 'curl']) {
		const path = join(tmp, name);
		writeFileSync(path, `#!/bin/bash
echo "${name} $*" >> "$TMPDIR/calls"
case "$1" in
	build) cat >/dev/null; echo sha256:test ;;
	inspect) echo sha256:test ;;
esac
`);
		chmodSync(path, 0o755);
	}
	writeFileSync(join(root, 'a.txt'), 'a');
	git('init', '-q', '-b', 'main');
	git('config', 'user.name', 't');
	git('config', 'user.email', 't@example.com');
	git('config', 'commit.gpgsign', 'false');
	git('add', '-A');
	git('commit', '-qm', 'base');
	const run = (...args) => {
		const { status, stdout } = spawnSync('bash', ['scripts/release.sh', ...args], {
			cwd: root, encoding: 'utf8', env: { ...process.env, TMPDIR: tmp, PATH: tmp + ':' + process.env.PATH }
		});
		return { status, text: stdout.trim() };
	};
	const snapshot = (...paths) => run('--snapshot', ...paths.length ? ['--', ...paths] : []);
	return { root, git, snapshot, run, calls: () => readFileSync(calls, 'utf8') };
}

test('[C6-2] 커밋할 경로만 넣은 트리 ID를 내고 작업 폴더와 스테이징은 그대로 둔다', () => {
	const { root, git, snapshot } = makeRepo();
	assert.deepEqual(snapshot(), { status: 0, text: git('rev-parse', 'HEAD^{tree}') });
	writeFileSync(join(root, 'a.txt'), 'b');
	writeFileSync(join(root, 'new.txt'), 'n');
	const { status, text } = snapshot('a.txt', 'new.txt');
	assert.equal(status, 0, text);
	assert.equal(git('diff', '--cached', '--name-only'), '');
	git('add', 'a.txt', 'new.txt');
	assert.equal(text, git('write-tree'), '실제로 커밋할 때의 트리와 같다');
});

test('[C6-2] 지정하지 않은 변경이나 이미 스테이징한 변경이 있으면 중단한다', () => {
	const { root, git, snapshot } = makeRepo();
	writeFileSync(join(root, 'a.txt'), 'b');
	writeFileSync(join(root, 'left.txt'), '');
	for (const paths of [[], ['a.txt'], ['left.txt']]) {
		const { status, text } = snapshot(...paths);
		assert.notEqual(status, 0);
		assert.match(text, /FAIL stage=worktree/, paths.join());
	}
	git('add', 'a.txt');
	assert.match(snapshot('a.txt', 'left.txt').text, /FAIL stage=index/);
});

test('[C6-2] 검증한 트리와 배포할 트리가 다르면 중단한다', () => {
	const body = /^require_verified_tree\(\) \{[\s\S]*?^\}/m.exec(readFileSync(script, 'utf8'))[0];
	const run = tree => spawnSync('bash', ['-c', `set -e\nverified_tree=aaa\n${body}\nrequire_verified_tree ${tree}\necho deploy`], { encoding: 'utf8' });
	assert.equal(run('aaa').stdout, 'deploy\n');
	const refused = run('bbb');
	assert.notEqual(refused.status, 0);
	assert.doesNotMatch(refused.stdout, /deploy/);
});

test('[C6-2] 운영 배포는 검증한 트리만 사용하고 Git 원격·커밋·인덱스를 건드리지 않는다', () => {
	const { root, git, snapshot, run, calls } = makeRepo();
	const head = git('rev-parse', 'HEAD');
	writeFileSync(join(root, 'a.txt'), 'deployment');
	const tree = snapshot('a.txt').text;
	const result = run('--deploy', tree, '--', 'a.txt');
	assert.equal(result.status, 0, result.text);
	assert.match(result.text, /OK action=deploy/);
	assert.match(calls(), new RegExp('tree-' + tree));
	assert.match(calls(), /docker compose up .*htools/);
	assert.match(calls(), /curl .*api\/health/);
	assert.equal(git('rev-parse', 'HEAD'), head);
	assert.equal(git('diff', '--cached', '--name-only'), '');
	assert.equal(git('show', tree + ':a.txt'), 'deployment');
	assert.equal(git('diff', '--name-only'), 'a.txt');
});

test('[C6-2] 검증 뒤 변경된 파일과 이전 일괄 배포 명령은 실행하지 않는다', () => {
	const { root, snapshot, run, calls } = makeRepo();
	const tree = snapshot().text;
	writeFileSync(join(root, 'a.txt'), 'b');
	assert.match(run('--deploy', tree, '--', 'a.txt').text, /FAIL stage=verified-tree/);
	assert.match(run('--verified-tree', tree, 'old', '--', 'a.txt').text, /FAIL stage=arguments/);
	assert.match(run('--push', '--pull').text, /FAIL stage=arguments/);
	assert.equal(calls(), '');
});

test('[C6-2] 커밋은 지정한 경로만 담고 다른 스테이징과 미지정 파일은 그대로 둔다', () => {
	const { root, git, run, calls } = makeRepo();
	writeFileSync(join(root, 'other'), 'staged');
	git('add', 'other');
	writeFileSync(join(root, 'a.txt'), 'unrelated');
	writeFileSync(join(root, 'a b.txt'), 'new');
	const result = run('--commit', 'message with spaces', '--', 'a b.txt');
	assert.equal(result.status, 0, result.text);
	assert.equal(git('show', '--format=%s', '--name-only', 'HEAD'), 'message with spaces\n\na b.txt');
	assert.equal(git('diff', '--cached', '--name-only'), 'other');
	assert.equal(git('diff', '--name-only'), 'a.txt');
	assert.equal(calls(), '');
});

test('[C6-2] Git 롤백은 원본 커밋을 보존하고 취소한 변경은 별도 커밋 지시까지 스테이징에 남긴다', () => {
	const { root, git, run, calls } = makeRepo();
	writeFileSync(join(root, 'a.txt'), 'b');
	git('commit', '-qam', 'second');
	const head = git('rev-parse', 'HEAD');
	writeFileSync(join(root, 'a.txt'), 'draft');
	assert.notEqual(run('--rollback', head).status, 0);
	assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'draft');
	writeFileSync(join(root, 'a.txt'), 'b');
	assert.equal(run('--rollback', head).status, 0);
	assert.equal(git('rev-parse', 'HEAD'), head);
	assert.equal(git('show', ':a.txt'), 'a');
	assert.equal(run('--commit-staged', 'revert second').status, 0);
	assert.equal(git('show', 'HEAD:a.txt'), 'a');
	assert.equal(git('rev-list', '--count', 'HEAD'), '3');
	assert.equal(calls(), '');
});

test('[C6-2] 푸시는 현재 커밋만 보내며 풀은 원격 브랜치를 fast-forward로만 반영한다', () => {
	const { root, git, run, calls } = makeRepo();
	const remote = tempDir();
	git('init', '-q', '--bare', '-b', 'main', remote);
	git('remote', 'add', 'origin', remote);
	const head = git('rev-parse', 'HEAD');
	writeFileSync(join(root, 'untracked'), 'draft');
	assert.equal(run('--push').status, 0);
	assert.equal(git('--git-dir=' + remote, 'rev-parse', 'HEAD'), head);
	const other = tempDir();
	git('clone', '-q', remote, other);
	const advance = value => {
		writeFileSync(join(other, 'a.txt'), value);
		git('-C', other, 'commit', '-qam', value);
		git('-C', other, 'push', '-q', 'origin', 'main');
	};
	advance('remote');
	const result = run('--pull');
	assert.equal(result.status, 0, result.text);
	assert.equal(git('show', 'HEAD:a.txt'), 'remote');
	assert.equal(git('status', '--porcelain'), '?? untracked');
	advance('diverged');
	writeFileSync(join(root, 'a.txt'), 'local');
	git('commit', '-qam', 'local');
	const local = git('rev-parse', 'HEAD');
	assert.notEqual(run('--pull').status, 0);
	assert.equal(git('rev-parse', 'HEAD'), local);
	assert.equal(git('--git-dir=' + remote, 'show', 'HEAD:a.txt'), 'diverged');
	assert.equal(calls(), '');
});

test('[C6-2] 전체 경로를 지정해도 운영 자료와 빌드 결과를 커밋하지 않는다', () => {
	const { root, git, run } = makeRepo();
	for (const name of ['dist', 'blob', 'sub']) mkdirSync(join(root, name));
	for (const path of ['dist/a', 'blob/a', 'sub/.env.test', '.env', 'sub/include.txt']) writeFileSync(join(root, path), '');
	const result = run('--commit', 'selected', '--', '.');
	assert.equal(result.status, 0, result.text);
	assert.equal(git('diff', '--name-only', 'HEAD^', 'HEAD'), 'sub/include.txt');
	git('add', 'dist/a');
	assert.match(run('--commit-staged', 'blocked').text, /FAIL stage=index/);
	assert.equal(git('diff', '--cached', '--name-only'), 'dist/a');
});

test('[C6-2] 커밋 실패 시 대상만 스테이징에서 빼고 다른 파일과 작업 내용은 보존한다', () => {
	const { root, git, run } = makeRepo();
	writeFileSync(join(root, 'other'), 'keep');
	git('add', 'other');
	writeFileSync(join(root, 'a.txt'), 'draft');
	const hook = join(root, '.git', 'hooks', 'pre-commit');
	writeFileSync(hook, '#!/bin/sh\nexit 1\n');
	chmodSync(hook, 0o755);
	assert.match(run('--commit', 'blocked', '--', 'a.txt').text, /FAIL stage=git-commit/);
	assert.equal(git('diff', '--cached', '--name-only'), 'other');
	assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'draft');
});
