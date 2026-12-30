import type { RouteRequest } from '../app-context.ts';
import { readJsonBody } from '../http/request.ts';
import { sendJson } from '../http/response.ts';

/** DB 접속과 SQL 파일 API(/api/dbconn/*). */
export async function handleDbconnRoutes({ app, req, res, url, pathname }: RouteRequest): Promise<void> {
	const { access, dbconn, sqlStore } = app;

	const session = access.requireUnlockedSession(req, res);

	if (req.method === 'GET' && pathname === '/api/dbconn/profiles') {
		sendJson(res, 200, dbconn.listProfiles(session.key));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/profiles') {
		const body = await readJsonBody(req);
		sendJson(res, 201, dbconn.saveProfile(session.key, body));
		return;
	}
	if (req.method === 'POST' && pathname.startsWith('/api/dbconn/profiles/') && pathname.endsWith('/connect-info')) {
		const id = decodeURIComponent(pathname.slice('/api/dbconn/profiles/'.length, -'/connect-info'.length));
		const decrypted = dbconn.getProfileDecrypted(session.key, id);
		sendJson(res, 200, { profile: decrypted });
		return;
	}
	if (req.method === 'POST' && pathname.startsWith('/api/dbconn/profiles/') && pathname.endsWith('/move')) {
		const id = decodeURIComponent(pathname.slice('/api/dbconn/profiles/'.length, -'/move'.length));
		const body = await readJsonBody(req);
		sendJson(res, 200, dbconn.moveProfile(session.key, id, body.folder ?? ''));
		return;
	}
	if (req.method === 'PUT' && pathname.startsWith('/api/dbconn/profiles/')) {
		const id = decodeURIComponent(pathname.slice('/api/dbconn/profiles/'.length));
		const body = await readJsonBody(req);
		sendJson(res, 200, dbconn.saveProfile(session.key, body, id));
		return;
	}
	if (req.method === 'DELETE' && pathname.startsWith('/api/dbconn/profiles/')) {
		const id = decodeURIComponent(pathname.slice('/api/dbconn/profiles/'.length));
		dbconn.deleteProfile(session.key, id);
		sendJson(res, 200, { ok: true });
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/folders') {
		const body = await readJsonBody(req);
		sendJson(res, 201, dbconn.addFolder(session.key, body.folder));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/folders/move') {
		const body = await readJsonBody(req);
		sendJson(res, 200, dbconn.moveFolder(session.key, body.sourceFolder, body.targetParentFolder ?? ''));
		return;
	}
	if (req.method === 'DELETE' && pathname === '/api/dbconn/folders') {
		const folder = url.searchParams.get('folder') || '';
		dbconn.deleteFolder(session.key, folder);
		sendJson(res, 200, { ok: true });
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/test') {
		const body = await readJsonBody(req);
		sendJson(res, 200, await dbconn.testConnection(session.key, body));
		return;
	}
	if (req.method === 'GET' && pathname === '/api/dbconn/catalog') {
		const profileId = url.searchParams.get('profileId') || '';
		sendJson(res, 200, await dbconn.getCatalog(session.key, profileId));
		return;
	}
	if (req.method === 'GET' && pathname === '/api/dbconn/columns') {
		const profileId = url.searchParams.get('profileId') || '';
		const schema = url.searchParams.get('schema') || '';
		const table = url.searchParams.get('table') || '';
		sendJson(res, 200, { columns: await dbconn.getColumns(session.key, profileId, schema, table) });
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/query') {
		const body = await readJsonBody(req);
		sendJson(res, 200, await dbconn.executeQuery(session.key, body));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/explain') {
		const body = await readJsonBody(req);
		sendJson(res, 200, await dbconn.explainQuery(session.key, body));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/objects/detail') {
		const body = await readJsonBody(req);
		sendJson(res, 200, await dbconn.getObjectDetail(session.key, body));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/objects/ddl') {
		const body = await readJsonBody(req);
		sendJson(res, 200, await dbconn.extractObjectsDdl(session.key, body));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/objects/drop') {
		const body = await readJsonBody(req);
		sendJson(res, 200, await dbconn.dropObjects(session.key, body));
		return;
	}
	if (req.method === 'GET' && pathname === '/api/dbconn/sql-files') {
		const includeContent = url.searchParams.get('includeContent') === '1';
		sendJson(res, 200, sqlStore.listFiles({ includeContent }));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/sql-files') {
		const body = await readJsonBody(req);
		sendJson(res, 201, sqlStore.createFile(body));
		return;
	}
	if (req.method === 'PUT' && pathname === '/api/dbconn/sql-files/active') {
		const body = await readJsonBody(req);
		sendJson(res, 200, sqlStore.setActiveTab(body.activeTabId));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/dbconn/sql-files/cleanup') {
		const body = await readJsonBody(req);
		sendJson(res, 200, sqlStore.cleanup(body));
		return;
	}
	if (req.method === 'PUT' && pathname.startsWith('/api/dbconn/sql-files/')) {
		const id = decodeURIComponent(pathname.slice('/api/dbconn/sql-files/'.length));
		const body = await readJsonBody(req);
		sendJson(res, 200, sqlStore.updateFile(id, body));
		return;
	}
	if (req.method === 'DELETE' && pathname.startsWith('/api/dbconn/sql-files/')) {
		const id = decodeURIComponent(pathname.slice('/api/dbconn/sql-files/'.length));
		sendJson(res, 200, sqlStore.deleteFile(id));
		return;
	}
	sendJson(res, 404, { error: 'DBConn API 경로를 찾을 수 없습니다.' });
	return;
}
