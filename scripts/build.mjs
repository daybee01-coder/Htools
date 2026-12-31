// 화면, 서비스 워커, 블랙노트 편집기, 로컬 에이전트를 dist/에 빌드한다. 서버는 tsc가 dist/server에 만든다.
import { createHash } from 'node:crypto';
import { cpSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = resolve(root, 'dist', 'public');

// ssh2, pg, mysql2, oracledb의 선택적 네이티브 모듈을 비워, 에이전트를 순수 JS 파일 하나로 만든다.
const optionalNativeStubPlugin = {
	name: 'stub-optional-native',
	setup(build) {
		build.onResolve({ filter: /^(?:pg-native|cpu-features|@azure\/.*|oci-.*)$/ }, args => ({ path: args.path, namespace: 'optional-stub' }));
		build.onResolve({ filter: /\.node$/ }, args => ({ path: args.path, namespace: 'optional-stub' }));
		build.onLoad({ filter: /.*/, namespace: 'optional-stub' }, args => ({
			contents: `throw Object.assign(new Error("Optional native module not bundled: ${args.path}"), { code: "MODULE_NOT_FOUND" });`,
			loader: 'js'
		}));
	}
};

rmSync(publicDir, { recursive: true, force: true });
cpSync(resolve(root, 'public'), publicDir, { recursive: true });
cpSync(fileURLToPath(import.meta.resolve('@imagemagick/magick-wasm/magick.wasm')), resolve(publicDir, 'vendor/haint/magick.wasm'));

const [app] = await Promise.all([
	esbuild.build({
		absWorkingDir: root,
		entryPoints: { app: resolve(root, 'src/client/main.ts') },
		outdir: publicDir,
		bundle: true,
		splitting: true,
		chunkNames: 'chunks/[name]-[hash]',
		format: 'esm',
		platform: 'browser',
		target: ['es2022'],
		charset: 'utf8',
		external: ['/vendor/*'],
		metafile: true
	}),
	esbuild.build({
		entryPoints: { convert: resolve(root, 'src/client/haint/convert-worker.ts') },
		outdir: resolve(publicDir, 'vendor/haint'),
		bundle: true,
		platform: 'browser',
		format: 'esm',
		target: ['es2022'],
		minify: true
	}),
	esbuild.build({
		entryPoints: { styles: resolve(root, 'src/client/styles/index.css') },
		outdir: publicDir,
		bundle: true,
		charset: 'utf8',
		external: ['/icons/*', '/vendor/*']
	}),
	esbuild.build({
		tsconfigRaw: {},
		entryPoints: { 'vsmm-blocknote': resolve(root, 'src/client/note-editor/index.tsx') },
		outdir: resolve(publicDir, 'vendor', 'blocknote'),
		bundle: true,
		format: 'iife',
		platform: 'browser',
		target: ['es2022'],
		minify: true,
		jsx: 'automatic',
		conditions: ['style', 'module', 'browser'],
		define: { 'process.env.NODE_ENV': '"production"' },
		loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl', '.svg': 'dataurl' }
	}),
	esbuild.build({
		entryPoints: { 'htools-agent': resolve(root, 'src/agent/index.ts') },
		outdir: resolve(root, 'dist', 'agent'),
		outExtension: { '.js': '.cjs' },
		bundle: true,
		format: 'cjs',
		platform: 'node',
		target: ['node20'],
		minify: true,
		// 에이전트는 cjs에서 __filename을 먼저 쓰므로 import.meta 경고는 해당하지 않는다.
		logOverride: { 'empty-import-meta': 'silent' },
		plugins: [optionalNativeStubPlugin]
	})
]);

// app.js가 시작할 때 바로 불러오는 청크. 이름에 해시가 있어, 서비스 워커의 사전 캐시 목록에 빌드 결과를 넣는다.
const outputPath = path => `/${relative(publicDir, resolve(root, path)).replaceAll('\\', '/')}`;
const appOutput = Object.entries(app.metafile.outputs).find(([path]) => outputPath(path) === '/app.js')[1];
const appChunks = appOutput.imports
	.filter(item => item.kind === 'import-statement' && !item.external)
	.map(item => outputPath(item.path));

// HTML과 서비스 워커가 같은 버전의 자산 URL을 사용한다.
const htmlPath = resolve(publicDir, 'index.html');
let html = readFileSync(htmlPath, 'utf8');
const versionedAssets = ['/styles.css', '/app.js', '/vendor/blocknote/vsmm-blocknote.css', '/vendor/blocknote/vsmm-blocknote.js']
	.map(path => {
		const attributeValue = `"${path}"`;
		if (!html.includes(attributeValue)) throw new Error(`Missing asset reference in public/index.html: ${path}`);
		const asset = readFileSync(resolve(publicDir, '.' + path));
		const version = createHash('sha256').update(asset).digest('hex').slice(0, 16);
		const url = `${path}?v=${version}`;
		html = html.replaceAll(attributeValue, `"${url}"`);
		return url;
	});
writeFileSync(htmlPath, html);

// HTML, 정적 파일, 서비스 워커 자체, 외부 자산을 고정하는 잠금 파일을 캐시 버전에 반영한다.
const serviceWorker = resolve(root, 'src/client/service-worker.ts');
const cacheVersion = createHash('sha256');
function hashPublicDirectory(directory) {
	for (const name of readdirSync(directory).sort()) {
		const path = resolve(directory, name);
		if (statSync(path).isDirectory()) {
			hashPublicDirectory(path);
			continue;
		}
		const contents = readFileSync(path);
		cacheVersion.update(JSON.stringify([outputPath(path), contents.length])).update(contents);
	}
}
hashPublicDirectory(publicDir);
cacheVersion.update(readFileSync(serviceWorker));
cacheVersion.update(readFileSync(resolve(root, 'package-lock.json')));

await esbuild.build({
	entryPoints: { sw: serviceWorker },
	outdir: publicDir,
	format: 'esm',
	target: ['es2022'],
	charset: 'utf8',
	define: {
		BUILD_CACHE_NAME: JSON.stringify(`htools-shell-${cacheVersion.digest('hex')}`),
		APP_ASSETS: JSON.stringify([...versionedAssets, ...appChunks])
	}
});

console.log('[htools] 화면과 에이전트를 dist/에 빌드했습니다.');
