import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

/** src/client의 TypeScript 모듈 하나를 브라우저에서 import할 수 있는 JavaScript로 묶는다. */
export async function bundleClientModule(path) {
	const result = await esbuild.build({
		entryPoints: [fileURLToPath(new URL(`../../src/client/${path}`, import.meta.url))],
		bundle: true,
		format: 'esm',
		target: ['es2022'],
		charset: 'utf8',
		write: false
	});
	return result.outputFiles[0].text;
}
