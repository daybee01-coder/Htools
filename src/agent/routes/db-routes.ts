import { getDbCatalog } from '../../shared/db/catalog.ts';
import { dropDbObjects } from '../../shared/db/drop-objects.ts';
import { testDbProfile } from '../../shared/db/execute.ts';
import { extractDbObjectsDdl } from '../../shared/db/object-ddl.ts';
import { getDbObjectDetail } from '../../shared/db/object-detail.ts';
import { explainDbQuery, runDbQuery } from '../../shared/db/query.ts';
import { getDbColumns } from '../../shared/db/table-metadata.ts';
import type { BridgeRequest } from '../bridge-context.ts';
import { readJsonBody, sendJson } from '../http.ts';

/** 사용자 PC에서 직접 접속하는 DB API(/api/db/*). 처리했으면 true를 반환한다. */
export async function handleDbRoutes({ req, res, pathname }: BridgeRequest): Promise<boolean> {
	if (req.method === 'POST' && pathname === '/api/db/test') {
		const body = await readJsonBody(req);
		if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return true; }
		sendJson(res, 200, await testDbProfile(body.profile));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/db/catalog') {
		const body = await readJsonBody(req);
		if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return true; }
		sendJson(res, 200, await getDbCatalog(body.profile));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/db/columns') {
		const body = await readJsonBody(req);
		if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return true; }
		sendJson(res, 200, { columns: await getDbColumns(body.profile, body.schema, body.table) });
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/db/query') {
		const body = await readJsonBody(req);
		if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return true; }
		sendJson(res, 200, await runDbQuery(body.profile, body.sql, body.maxRows));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/db/explain') {
		const body = await readJsonBody(req);
		if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return true; }
		sendJson(res, 200, await explainDbQuery(body.profile, body.sql, Boolean(body.analyze)));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/db/objects/detail') {
		const body = await readJsonBody(req);
		if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return true; }
		sendJson(res, 200, await getDbObjectDetail(body.profile, body.ref));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/db/objects/ddl') {
		const body = await readJsonBody(req);
		if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return true; }
		sendJson(res, 200, await extractDbObjectsDdl(body.profile, body.objects));
		return true;
	}
	if (req.method === 'POST' && pathname === '/api/db/objects/drop') {
		const body = await readJsonBody(req);
		if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return true; }
		sendJson(res, 200, await dropDbObjects(body.profile, body.objects));
		return true;
	}

	return false;
}
