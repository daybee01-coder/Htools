import { randomBytes } from 'node:crypto';
import { posix as posixPath } from 'node:path';
import {
	sftpDeleteWithSession,
	sftpListWithSession,
	sftpMkdirWithSession,
	sftpReadBufferWithSession,
	sftpRenameWithSession,
	sftpWriteBufferWithSession
} from '../../shared/ssh/sftp.ts';
import type { BridgeRequest } from '../bridge-context.ts';
import { readBodyBuffer, readJsonBody, sendJson } from '../http.ts';

/** 사용자 PC에서 직접 접속하는 SSH·SFTP API(/api/ssh/*). 처리했으면 true를 반환한다. */
export async function handleSshRoutes({ bridge, req, res, urlObj, pathname }: BridgeRequest): Promise<boolean> {
	const { liveSshTerminals, sshSessionsById, sshTickets } = bridge;

	if (req.method === 'POST' && pathname === '/api/ssh/prepare') {
		const body = await readJsonBody(req);
		if (!body?.session || !body.session.hostName) {
			sendJson(res, 400, { error: '유효한 SSH 세션 정보가 필요합니다.' });
			return true;
		}
		const ticketId = randomBytes(16).toString('hex');
		sshTickets.set(ticketId, { session: body.session, createdAt: Date.now() });
		if (body.session.id) {
			sshSessionsById.set(String(body.session.id), body.session);
		}
		// Prune expired unused tickets older than 10 minutes
		const cutoff = Date.now() - 10 * 60 * 1000;
		for (const [k, v] of sshTickets.entries()) {
			if (v.createdAt < cutoff) sshTickets.delete(k);
		}
		sendJson(res, 200, { ok: true, ticketId });
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/ssh/close') {
		const body = await readJsonBody(req).catch(() => ({}));
		const tid = body.terminalId || urlObj.searchParams.get('terminalId') || '';
		if (tid && liveSshTerminals.has(tid)) {
			liveSshTerminals.get(tid).destroy();
			sendJson(res, 200, { ok: true, closed: true });
		} else if (!tid) {
			for (const entry of [...liveSshTerminals.values()]) entry.destroy();
			liveSshTerminals.clear();
			sendJson(res, 200, { ok: true, closedAll: true });
		} else {
			sendJson(res, 200, { ok: true, closed: false });
		}
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/ssh/sftp/list') {
		const body = await readJsonBody(req);
		const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
		if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return true; }
		if (session.id) sshSessionsById.set(String(session.id), session);
		sendJson(res, 200, await sftpListWithSession(session, body.path || '.'));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/ssh/sftp/mkdir') {
		const body = await readJsonBody(req);
		const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
		if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return true; }
		sendJson(res, 200, await sftpMkdirWithSession(session, body.path));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/ssh/sftp/rename') {
		const body = await readJsonBody(req);
		const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
		if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return true; }
		sendJson(res, 200, await sftpRenameWithSession(session, body.oldPath, body.newPath));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/ssh/sftp/delete') {
		const body = await readJsonBody(req);
		const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
		if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return true; }
		sendJson(res, 200, await sftpDeleteWithSession(session, body.path, Boolean(body.isDirectory)));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/ssh/sftp/read-text') {
		const body = await readJsonBody(req);
		const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
		if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return true; }
		const buf = await sftpReadBufferWithSession(session, body.path, 2 * 1024 * 1024);
		sendJson(res, 200, { path: body.path, content: buf.toString('utf8') });
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/ssh/sftp/write-text') {
		const body = await readJsonBody(req);
		const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
		if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return true; }
		const buf = Buffer.from(String(body.content ?? ''), 'utf8');
		sendJson(res, 200, await sftpWriteBufferWithSession(session, body.path, buf));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/ssh/sftp/download') {
		const body = await readJsonBody(req);
		const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
		if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return true; }
		const buf = await sftpReadBufferWithSession(session, body.path);
		const fileName = posixPath.basename(body.path || '') || 'download';
		res.writeHead(200, {
			'Content-Type': 'application/octet-stream',
			'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
			'Content-Length': String(buf.length)
		});
		res.end(buf);
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/ssh/sftp/upload') {
		const sessionId = urlObj.searchParams.get('sessionId') || '';
		const ticketId = urlObj.searchParams.get('ticketId') || '';
		const remotePath = urlObj.searchParams.get('path') || '';
		const session = sshSessionsById.get(sessionId) || sshTickets.get(ticketId)?.session;
		if (!session) { sendJson(res, 400, { error: '로컬 브리지 SSH 세션 정보가 없습니다. 터미널을 다시 연결하세요.' }); return true; }
		const data = await readBodyBuffer(req, 50 * 1024 * 1024);
		sendJson(res, 200, await sftpWriteBufferWithSession(session, remotePath, data));
		return true;
	}

	return false;
}
