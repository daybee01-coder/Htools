import { lstat, mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { posix as posixPath } from 'node:path';
import type { BridgeRequest } from '../bridge-context.ts';
import { readBodyBuffer, readJsonBody, sendJson } from '../http.ts';
import { listTargetDir } from '../wsl-files.ts';
import { resolveFsPath } from '../wsl-targets.ts';

/** WSL 배포판 파일과 터미널 API(/api/fs/*, /api/wsl/close). 처리했으면 true를 반환한다. */
export async function handleWslRoutes({ bridge, req, res, urlObj, pathname }: BridgeRequest): Promise<boolean> {
	const { livePtys } = bridge;

	if (req.method === 'GET' && pathname === '/api/fs/list') {
		const target = urlObj.searchParams.get('target') || 'local';
		const remotePath = urlObj.searchParams.get('path') || '.';
		sendJson(res, 200, await listTargetDir(target, remotePath));
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/fs/mkdir') {
		const body = await readJsonBody(req);
		const { fsPath } = await resolveFsPath(body.target || 'local', body.path);
		await mkdir(fsPath);
		sendJson(res, 200, { ok: true });
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/fs/rename') {
		const body = await readJsonBody(req);
		const from = await resolveFsPath(body.target || 'local', body.oldPath);
		const to = await resolveFsPath(body.target || 'local', body.newPath);
		await rename(from.fsPath, to.fsPath);
		sendJson(res, 200, { ok: true });
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/fs/delete') {
		const body = await readJsonBody(req);
		const { fsPath } = await resolveFsPath(body.target || 'local', body.path);
		const info = await lstat(fsPath);
		if (info.isDirectory()) {
			await rm(fsPath, { recursive: true, force: true });
		} else {
			await unlink(fsPath);
		}
		sendJson(res, 200, { ok: true });
		return true;
	}

	if (req.method === 'GET' && pathname === '/api/fs/read-text') {
		const target = urlObj.searchParams.get('target') || 'local';
		const remotePath = urlObj.searchParams.get('path');
		const { fsPath } = await resolveFsPath(target, remotePath);
		const buf = await readFile(fsPath);
		if (buf.length > 5 * 1024 * 1024) {
			sendJson(res, 400, { error: '5MB를 초과하는 파일은 편집기로 열 수 없습니다.' });
			return true;
		}
		sendJson(res, 200, { content: buf.toString('utf8') });
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/fs/write-text') {
		const body = await readJsonBody(req);
		const { fsPath } = await resolveFsPath(body.target || 'local', body.path);
		await writeFile(fsPath, typeof body.content === 'string' ? body.content : '', 'utf8');
		sendJson(res, 200, { ok: true });
		return true;
	}

	if (req.method === 'GET' && pathname === '/api/fs/download') {
		const target = urlObj.searchParams.get('target') || 'local';
		const remotePath = urlObj.searchParams.get('path');
		const { posix, fsPath } = await resolveFsPath(target, remotePath);
		const data = await readFile(fsPath);
		const fileName = posixPath.basename(posix) || 'download';
		res.writeHead(200, {
			'Content-Type': 'application/octet-stream',
			'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
			'Content-Length': String(data.length)
		});
		res.end(data);
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/fs/upload') {
		const target = urlObj.searchParams.get('target') || 'local';
		const remotePath = urlObj.searchParams.get('path');
		const { fsPath } = await resolveFsPath(target, remotePath);
		const data = await readBodyBuffer(req, 50 * 1024 * 1024);
		await writeFile(fsPath, data);
		sendJson(res, 200, { ok: true, size: data.length });
		return true;
	}

	if (req.method === 'POST' && pathname === '/api/wsl/close') {
		const body = await readJsonBody(req).catch(() => ({}));
		const tid = body.terminalId || urlObj.searchParams.get('terminalId') || '';
		if (tid && livePtys.has(tid)) {
			livePtys.get(tid).cleanup();
			sendJson(res, 200, { ok: true, closed: true });
		} else if (!tid) {
			for (const entry of [...livePtys.values()]) entry.cleanup();
			livePtys.clear();
			sendJson(res, 200, { ok: true, closedAll: true });
		} else {
			sendJson(res, 200, { ok: true, closed: false });
		}
		return true;
	}

	return false;
}
