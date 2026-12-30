import type { RouteRequest } from '../app-context.ts';
import { readJsonBody } from '../http/request.ts';
import { sendJson } from '../http/response.ts';

/** 마스터 암호 설정, 잠금과 해제, 암호 변경. 처리했으면 true를 반환한다. */
export async function handleAuthRoutes({ app, req, res, pathname }: RouteRequest): Promise<boolean> {
	const { access, config, sessions, vault, vssh } = app;

	if (req.method === 'GET' && pathname === '/api/auth/status') {
		const { session, cfUser } = access.resolveSessionOrCloudflare(req, res);
		sendJson(res, 200, {
			initialized: vault.isInitialized(),
			unlocked: Boolean(session),
			cfAccessAuthenticated: Boolean(cfUser),
			cfAccessEmail: cfUser?.email || null,
			port: config.port,
			blobDir: config.blobDir,
			vsmmDir: config.vsmmDir
		});
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/auth/setup') {
		const body = await readJsonBody(req);
		const { key } = vault.initialize(body.masterPassword);
		access.rememberUnlockKey(key);
		const token = sessions.create(key);
		sendJson(res, 200, { ok: true, unlocked: true, sessionToken: token }, {
			'Set-Cookie': sessions.buildSetCookieHeader(token)
		});
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/auth/unlock') {
		const body = await readJsonBody(req);
		const key = vault.unlock(body.masterPassword);
		access.rememberUnlockKey(key);
		const token = sessions.create(key);
		sendJson(res, 200, { ok: true, unlocked: true, sessionToken: token }, {
			'Set-Cookie': sessions.buildSetCookieHeader(token)
		});
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/auth/lock') {
		const session = sessions.getFromRequest(req);
		if (session) sessions.revoke(session.token);
		vssh.closeAllTerminals();
		sendJson(res, 200, { ok: true, unlocked: false }, {
			'Set-Cookie': sessions.buildSetCookieHeader('', true)
		});
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/auth/change-password') {
		access.requireUnlockedSession(req, res);
		const body = await readJsonBody(req);
		const newKey = vault.changeMasterPassword(body.currentPassword, body.newPassword);
		access.rememberUnlockKey(newKey);
		sessions.replaceAllKeys(newKey);
		sendJson(res, 200, { ok: true });
		return true;
	}

	return false;
}
