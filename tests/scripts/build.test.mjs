import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFileSync, cpSync, readFileSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { tempDir } from '../helpers/server.mjs';

const project = resolve(import.meta.dirname, '../..');

test('[C6-1] 화면·정적 파일·서비스 워커가 바뀌면 캐시 이름도 바뀌고, 안 바뀌면 같다', async () => {
	const build = async changed => {
		const root = tempDir();
		for (const path of ['src', 'public', 'scripts/build.mjs', 'package-lock.json', 'package.json', 'tsconfig.json']) cpSync(join(project, path), join(root, path), { recursive: true });
		symlinkSync(join(project, 'node_modules'), join(root, 'node_modules'));
		if (changed) appendFileSync(join(root, changed), changed.endsWith('.ts') ? '\nconsole.debug("changed");\n' : changed.endsWith('.css') ? '\n.changed { color: red; }\n' : '\n');
		await promisify(execFile)(process.execPath, ['scripts/build.mjs'], { cwd: root });
		const worker = readFileSync(join(root, 'dist/public/sw.js'), 'utf8');
		const html = readFileSync(join(root, 'dist/public/index.html'), 'utf8');
		return { cache: /htools-shell-[0-9a-f]{64}/.exec(worker)[0], assets: html.match(/\/(app\.js|styles\.css)\?v=[0-9a-f]{16}/g), worker };
	};
	const [base, same, app, css, icon, worker] = await Promise.all([null, null, 'src/client/main.ts', 'src/client/styles/index.css', 'public/manifest.webmanifest', 'src/client/service-worker.ts'].map(build));
	assert.equal(same.cache, base.cache);
	assert.equal(new Set([base, app, css, icon, worker].map(result => result.cache)).size, 5);
	assert.notDeepEqual(app.assets, base.assets);
	assert.notDeepEqual(css.assets, base.assets);
	for (const asset of base.assets) assert.ok(base.worker.includes(asset), `${asset}을 미리 캐시하지 않는다`);
});
