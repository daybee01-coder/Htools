import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHtoolsServer } from '../../src/server/app.ts';

export const PASSWORD = 'test-master-pass';

// 테스트가 띄운 서버와 프로그램이 모두 끝난 뒤에 지운다.
const tempDirs = [];
process.on('exit', () => { for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true }); });

export function tempDir(prefix = 'htools-test-') {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

/** JSON 요청을 보내고 상태 코드와 본문을 돌려준다. */
export async function request(base, method, path, body, headers = {}) {
	const response = await fetch(base + path, {
		method,
		headers: { 'Content-Type': 'application/json', ...headers },
		body: body === undefined ? undefined : typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body)
	});
	const text = await response.text();
	let data = text;
	try { data = JSON.parse(text); } catch { /* JSON이 아닌 응답 */ }
	return { status: response.status, data, headers: response.headers };
}

/** 임시 폴더로 서버를 띄운다. unlock이 false가 아니면 최초 암호를 설정하고 로그인한 api를 준다. */
export async function startServer(t, { unlock = true, config = {} } = {}) {
	const dir = tempDir();
	const instance = createHtoolsServer({
		config: {
			configPath: join(dir, 'htools.config.json'),
			port: 0,
			host: '127.0.0.1',
			blobDir: join(dir, 'blob'),
			vsmmDir: join(dir, 'blob', 'vsmm'),
			vaultDir: join(dir, 'blob', '_vault'),
			sessionTtlHours: 24,
			dbDefaultMaxRows: 500,
			...config
		}
	});
	const { port } = await instance.start();
	t.after(() => instance.close());
	const base = `http://127.0.0.1:${port}`;
	const login = async (path = '/api/auth/unlock', masterPassword = PASSWORD) => {
		const { status, data } = await request(base, 'POST', path, { masterPassword });
		if (status !== 200) throw new Error(`로그인 실패: ${status} ${data.error}`);
		return data.sessionToken;
	};
	const as = token => (method, path, body) => request(base, method, path, body, { Authorization: `Bearer ${token}` });
	const token = unlock ? await login('/api/auth/setup') : null;
	return { dir, instance, port, base, token, login, as, api: as(token) };
}
