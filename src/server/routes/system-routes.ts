import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RouteRequest } from '../app-context.ts';
import { htoolsRoot } from '../config.ts';
import { sendJson } from '../http/response.ts';

/** 상태 확인과 로컬 에이전트 내려받기. 처리했으면 true를 반환한다. */
export async function handleSystemRoutes({ app, req, res, pathname }: RouteRequest): Promise<boolean> {
	const { access, config, vault } = app;

	if (req.method === 'GET' && pathname === '/api/health') {
		sendJson(res, 200, {
			ok: true,
			name: 'Htools',
			port: config.port,
			initialized: vault.isInitialized(),
			blobDir: config.blobDir,
			vsmmDir: config.vsmmDir,
			sqlDir: config.sqlDir,
			vaultDir: config.vaultDir
		});
		return true;
	}

	if (req.method === 'GET' && pathname === '/api/agent/download') {
		access.requireUnlockedSession(req, res);
		const agentPath = resolve(htoolsRoot, 'dist', 'agent', 'htools-agent.cjs');
		if (!existsSync(agentPath)) {
			sendJson(res, 404, { error: '로컬 에이전트가 빌드되지 않았습니다. npm run build를 실행하세요.' });
			return true;
		}
		const data = readFileSync(agentPath);
		res.writeHead(200, {
			'Content-Type': 'text/javascript; charset=utf-8',
			'Content-Disposition': `attachment; filename="htools-agent.cjs"`,
			'Content-Length': String(data.length),
			'Cache-Control': 'no-store'
		});
		res.end(data);
		return true;
	}

	return false;
}
