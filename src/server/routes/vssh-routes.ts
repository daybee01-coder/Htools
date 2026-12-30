import type { RouteRequest } from '../app-context.ts';
import { readJsonBody, readRawBody } from '../http/request.ts';
import { sendJson } from '../http/response.ts';

/** SSH 세션과 SFTP API(/api/vssh/*). */
export async function handleVsshRoutes({ app, req, res, url, pathname }: RouteRequest): Promise<void> {
	const { access, vssh } = app;

	const session = access.requireUnlockedSession(req, res);

	if (req.method === 'GET' && pathname === '/api/vssh/tree') {
		sendJson(res, 200, vssh.listTree(session.key));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vssh/folders') {
		const body = await readJsonBody(req);
		sendJson(res, 201, vssh.addFolder(session.key, body));
		return;
	}
	if (req.method === 'POST' && pathname.startsWith('/api/vssh/folders/') && pathname.endsWith('/move')) {
		const id = decodeURIComponent(pathname.slice('/api/vssh/folders/'.length, -'/move'.length));
		const body = await readJsonBody(req);
		sendJson(res, 200, vssh.moveFolder(session.key, id, body.parentId ?? null));
		return;
	}
	if (req.method === 'PUT' && pathname.startsWith('/api/vssh/folders/')) {
		const id = decodeURIComponent(pathname.slice('/api/vssh/folders/'.length));
		const body = await readJsonBody(req);
		sendJson(res, 200, vssh.renameFolder(session.key, id, body.name));
		return;
	}
	if (req.method === 'DELETE' && pathname.startsWith('/api/vssh/folders/')) {
		const id = decodeURIComponent(pathname.slice('/api/vssh/folders/'.length));
		vssh.deleteFolder(session.key, id);
		sendJson(res, 200, { ok: true });
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vssh/sessions') {
		const body = await readJsonBody(req);
		sendJson(res, 201, vssh.saveSession(session.key, body));
		return;
	}
	if (req.method === 'POST' && pathname.startsWith('/api/vssh/sessions/') && pathname.endsWith('/move')) {
		const id = decodeURIComponent(pathname.slice('/api/vssh/sessions/'.length, -'/move'.length));
		const body = await readJsonBody(req);
		sendJson(res, 200, vssh.moveSession(session.key, id, body.parentId ?? null));
		return;
	}
	if (req.method === 'POST' && pathname.startsWith('/api/vssh/sessions/') && pathname.endsWith('/connect-info')) {
		const id = decodeURIComponent(pathname.slice('/api/vssh/sessions/'.length, -'/connect-info'.length));
		const decrypted = vssh.getSessionDecrypted(session.key, id);
		sendJson(res, 200, { session: decrypted });
		return;
	}
	if (req.method === 'PUT' && pathname.startsWith('/api/vssh/sessions/')) {
		const id = decodeURIComponent(pathname.slice('/api/vssh/sessions/'.length));
		const body = await readJsonBody(req);
		sendJson(res, 200, vssh.saveSession(session.key, body, id));
		return;
	}
	if (req.method === 'DELETE' && pathname.startsWith('/api/vssh/sessions/')) {
		const id = decodeURIComponent(pathname.slice('/api/vssh/sessions/'.length));
		vssh.deleteSession(session.key, id);
		sendJson(res, 200, { ok: true });
		return;
	}

	// SFTP
	if (req.method === 'GET' && pathname === '/api/vssh/sftp/list') {
		const sessionId = url.searchParams.get('sessionId') || '';
		const remotePath = url.searchParams.get('path') || '.';
		const result = await vssh.sftpList(session.key, sessionId, remotePath);
		sendJson(res, 200, result);
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vssh/sftp/mkdir') {
		const body = await readJsonBody(req);
		sendJson(res, 200, await vssh.sftpMkdir(session.key, body.sessionId, body.path));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vssh/sftp/rename') {
		const body = await readJsonBody(req);
		sendJson(res, 200, await vssh.sftpRename(session.key, body.sessionId, body.oldPath, body.newPath));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vssh/sftp/delete') {
		const body = await readJsonBody(req);
		sendJson(res, 200, await vssh.sftpDelete(session.key, body.sessionId, body.path, Boolean(body.isDirectory)));
		return;
	}
	if (req.method === 'GET' && pathname === '/api/vssh/sftp/download') {
		const sessionId = url.searchParams.get('sessionId') || '';
		const remotePath = url.searchParams.get('path') || '';
		const buf = await vssh.sftpReadBuffer(session.key, sessionId, remotePath);
		const fileName = remotePath.split('/').pop() || 'download';
		res.writeHead(200, {
			'Content-Type': 'application/octet-stream',
			'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
			'Content-Length': buf.length
		});
		res.end(buf);
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vssh/sftp/upload') {
		const sessionId = url.searchParams.get('sessionId') || '';
		const remotePath = url.searchParams.get('path') || '';
		const buf = await readRawBody(req);
		sendJson(res, 200, await vssh.sftpWriteBuffer(session.key, sessionId, remotePath, buf));
		return;
	}
	if (req.method === 'GET' && pathname === '/api/vssh/sftp/read-text') {
		const sessionId = url.searchParams.get('sessionId') || '';
		const remotePath = url.searchParams.get('path') || '';
		const buf = await vssh.sftpReadBuffer(session.key, sessionId, remotePath, 2 * 1024 * 1024);
		sendJson(res, 200, { path: remotePath, content: buf.toString('utf8') });
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vssh/sftp/write-text') {
		const body = await readJsonBody(req);
		const buf = Buffer.from(String(body.content ?? ''), 'utf8');
		sendJson(res, 200, await vssh.sftpWriteBuffer(session.key, body.sessionId, body.path, buf));
		return;
	}
	if (req.method === 'GET' && pathname === '/api/vssh/terminals') {
		sendJson(res, 200, { terminals: vssh.listLiveTerminals() });
		return;
	}
	if (req.method === 'DELETE' && pathname === '/api/vssh/terminals') {
		vssh.closeAllTerminals();
		sendJson(res, 200, { ok: true });
		return;
	}
	if (req.method === 'DELETE' && pathname.startsWith('/api/vssh/terminals/')) {
		const terminalId = decodeURIComponent(pathname.slice('/api/vssh/terminals/'.length));
		sendJson(res, 200, { ok: true, closed: vssh.closeTerminal(terminalId) });
		return;
	}
	sendJson(res, 404, { error: 'VSsh API 경로를 찾을 수 없습니다.' });
	return;
}
