import { parseCookies } from './session-manager.ts';
import type { IncomingMessage } from 'node:http';
import type { HtoolsConfig } from '../config.ts';

function decodeJwtPayload(token: string) {
	if (typeof token !== 'string') return null;
	const parts = token.split('.');
	if (parts.length !== 3 || !parts[1]) return null;
	try {
		const json = Buffer.from(parts[1], 'base64url').toString('utf8');
		const parsed = JSON.parse(json);
		return parsed && typeof parsed === 'object' ? parsed : null;
	} catch {
		return null;
	}
}

export function extractCloudflareAccessSession(req: IncomingMessage, config: HtoolsConfig) {
	if (!config.cfAccessBypass) return null;
	const headerEmail = typeof req.headers['cf-access-authenticated-user-email'] === 'string'
		? req.headers['cf-access-authenticated-user-email'].trim()
		: '';
	const headerJwt = typeof req.headers['cf-access-jwt-assertion'] === 'string'
		? req.headers['cf-access-jwt-assertion'].trim()
		: '';
	const cookies = parseCookies(req.headers.cookie);
	const cookieJwt = typeof cookies.CF_Authorization === 'string' ? cookies.CF_Authorization.trim() : '';

	const jwtRaw = headerJwt || cookieJwt;
	let jwtPayload = null;
	if (jwtRaw) {
		jwtPayload = decodeJwtPayload(jwtRaw);
		if (!jwtPayload) return null;
		if (typeof jwtPayload.exp === 'number' && jwtPayload.exp * 1000 <= Date.now()) {
			return null;
		}
	}

	const email = headerEmail
		|| (typeof jwtPayload?.email === 'string' ? jwtPayload.email.trim() : '')
		|| (typeof jwtPayload?.sub === 'string' ? jwtPayload.sub.trim() : '');

	if (!email && !jwtPayload) {
		return null;
	}

	if (Array.isArray(config.cfAccessAllowedEmails) && config.cfAccessAllowedEmails.length > 0) {
		if (!email || !config.cfAccessAllowedEmails.includes(email.toLowerCase())) {
			return null;
		}
	}

	return { email: email || 'cloudflare-access' };
}
