import { cp, lstat, mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, posix as posixPath } from 'node:path';
import type { BridgeRequest } from '../bridge-context.ts';
import { listHostLocalDir, openHostExplorer, resolveHostLocalPath } from '../host-files.ts';
import { readBodyBuffer, readJsonBody, sendJson } from '../http.ts';
import { downloadSshPathToLocalRecursive, uploadLocalPathToSshRecursive } from '../ssh-transfer.ts';
import { resolveFsPath } from '../wsl-targets.ts';

/** 사용자 PC의 로컬 파일 API(/api/local-fs/*). 처리했으면 true를 반환한다. */
export async function handleLocalFsRoutes({ bridge, req, res, urlObj, pathname }: BridgeRequest): Promise<boolean> {
	const { sshSessionsById } = bridge;

	if (req.method === 'GET' && pathname === '/api/local-fs/list') {
		const rawPath = urlObj.searchParams.get('path') || '.';
		sendJson(res, 200, await listHostLocalDir(rawPath));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/local-fs/mkdir') {
		const body = await readJsonBody(req);
		const target = resolveHostLocalPath(body.path);
		await mkdir(target, { recursive: true });
		sendJson(res, 200, { ok: true, path: target });
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/local-fs/rename') {
		const body = await readJsonBody(req);
		await rename(resolveHostLocalPath(body.oldPath), resolveHostLocalPath(body.newPath));
		sendJson(res, 200, { ok: true });
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/local-fs/delete') {
		const body = await readJsonBody(req);
		const target = resolveHostLocalPath(body.path);
		const info = await lstat(target);
		if (info.isDirectory()) await rm(target, { recursive: true, force: true });
		else await unlink(target);
		sendJson(res, 200, { ok: true });
		return true;
	}
	if (req.method === 'GET' && pathname === '/api/local-fs/read-text') {
		const target = resolveHostLocalPath(urlObj.searchParams.get('path'));
		const buf = await readFile(target);
		if (buf.length > 5 * 1024 * 1024) {
			sendJson(res, 400, { error: '5MB를 초과하는 파일은 편집기로 열 수 없습니다.' });
			return true;
		}
		sendJson(res, 200, { path: target, content: buf.toString('utf8') });
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/local-fs/write-text') {
		const body = await readJsonBody(req);
		const target = resolveHostLocalPath(body.path);
		await writeFile(target, typeof body.content === 'string' ? body.content : '', 'utf8');
		sendJson(res, 200, { ok: true });
		return true;
	}
	if (req.method === 'GET' && pathname === '/api/local-fs/download') {
		const target = resolveHostLocalPath(urlObj.searchParams.get('path'));
		const data = await readFile(target);
		const fileName = basename(target) || 'download';
		res.writeHead(200, {
			'Content-Type': 'application/octet-stream',
			'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
			'Content-Length': String(data.length)
		});
		res.end(data);
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/local-fs/upload') {
		const target = resolveHostLocalPath(urlObj.searchParams.get('path'));
		const data = await readBodyBuffer(req, 50 * 1024 * 1024);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, data);
		sendJson(res, 200, { ok: true, size: data.length, path: target });
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/local-fs/open-explorer') {
		const body = await readJsonBody(req).catch(() => ({}));
		const openedPath = await openHostExplorer(body.path || '.', { select: Boolean(body.select) });
		sendJson(res, 200, { ok: true, path: openedPath });
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/local-fs/transfer-to-wsl') {
		const body = await readJsonBody(req);
		const localSource = resolveHostLocalPath(body.localPath);
		const name = basename(localSource);
		const remoteDir = String(body.remoteDir || '/');
		const destPosix = remoteDir === '/' ? `/${name}` : `${remoteDir.replace(/\/+$/, '')}/${name}`;
		const { fsPath } = await resolveFsPath(body.wslTarget || 'local', destPosix);
		await cp(localSource, fsPath, { recursive: true, force: true });
		sendJson(res, 200, { ok: true, destPath: destPosix });
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/local-fs/transfer-from-wsl') {
		const body = await readJsonBody(req);
		const { posix, fsPath } = await resolveFsPath(body.wslTarget || 'local', body.remotePath);
		const name = posixPath.basename(posix) || 'item';
		const localDir = resolveHostLocalPath(body.localDir || '.');
		const localDest = join(localDir, name);
		await cp(fsPath, localDest, { recursive: true, force: true });
		sendJson(res, 200, { ok: true, destPath: localDest });
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/local-fs/transfer-to-ssh') {
		const body = await readJsonBody(req);
		const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
		if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return true; }
		const localSource = resolveHostLocalPath(body.localPath);
		const count = await uploadLocalPathToSshRecursive(session, localSource, String(body.remoteDir || '/'));
		sendJson(res, 200, { ok: true, count });
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/local-fs/transfer-from-ssh') {
		const body = await readJsonBody(req);
		const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
		if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return true; }
		const localDir = resolveHostLocalPath(body.localDir || '.');
		const count = await downloadSshPathToLocalRecursive(session, String(body.remotePath || ''), localDir);
		sendJson(res, 200, { ok: true, count });
		return true;
	}

	return false;
}
