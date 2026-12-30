import { extractCloudflareAccessSession } from './cloudflare-access.ts';
import type { AppContext } from '../app-context.ts';
import type { HttpError } from '../http/request.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';

export type AccessControl = ReturnType<typeof createAccessControl>;

/** 요청별 접근 권한을 판정한다. 세션 쿠키, Cloudflare Access 순으로 확인한다. */
export function createAccessControl({ config, vault, sessions }: Pick<AppContext, 'config' | 'vault' | 'sessions'>) {
	// Optional headless auto-initialize if HTOOLS_MASTER_PASSWORD env is explicitly configured.
	let cachedUnlockKey: Buffer | null = null;
	if (config.masterPasswordEnv) {
		if (!vault.isInitialized()) {
			const initRes = vault.initialize(config.masterPasswordEnv);
			cachedUnlockKey = initRes.key;
		} else {
			try {
				cachedUnlockKey = vault.unlock(config.masterPasswordEnv);
			} catch {
				// Ignore mismatch; user can unlock via master password
			}
		}
	}
	if (!cachedUnlockKey && config.cfAccessBypass && vault.isInitialized()) {
		cachedUnlockKey = vault.readAutoUnlockKey();
	}
	if (cachedUnlockKey && config.cfAccessBypass) {
		vault.saveAutoUnlockKey(cachedUnlockKey);
	}

	function rememberUnlockKey(key: Buffer) {
		cachedUnlockKey = key;
		if (config.cfAccessBypass) vault.saveAutoUnlockKey(key);
	}

	function resolveSessionOrCloudflare(req: IncomingMessage, res: ServerResponse | null = null) {
		const existing = sessions.getFromRequest(req);
		if (existing) return { session: existing, cfUser: null };
		const cfUser = extractCloudflareAccessSession(req, config);
		if (cfUser && vault.isInitialized()) {
			const key = cachedUnlockKey || vault.readAutoUnlockKey();
			if (key && vault.verifyKey(key)) {
				cachedUnlockKey = key;
				const token = sessions.create(key);
				const created = sessions.get(token);
				if (res && !res.headersSent) {
					res.setHeader('Set-Cookie', sessions.buildSetCookieHeader(token));
				}
				return { session: created, cfUser };
			}
		}
		return { session: null, cfUser };
	}

	function requireUnlockedSession(req: IncomingMessage, res: ServerResponse | null = null) {
		const { session } = resolveSessionOrCloudflare(req, res);
		if (!session) {
			const err: HttpError = new Error('인증이 필요합니다. 마스터 암호로 잠금을 해제하세요.');
			err.statusCode = 401;
			throw err;
		}
		return session;
	}

	return { rememberUnlockKey, resolveSessionOrCloudflare, requireUnlockedSession };
}
