import type { RouteRequest } from '../app-context.ts';
import { readJsonBody } from '../http/request.ts';
import { sendJson } from '../http/response.ts';
import { readImage, saveImage } from '../vsmm/note-images.ts';
import { renderMarkdownHtml } from '../vsmm/note-blocks.ts';
import { convertTemplate, markdownToHtml } from '../vsmm/template-converter.ts';
import { maxImageBytes } from '../../shared/note-image/image-limit.ts';

/** 메모 API(/api/vsmm/*). */
export async function handleVsmmRoutes({ app, req, res, url, pathname }: RouteRequest): Promise<void> {
	const { access, config, vsmm } = app;

	access.requireUnlockedSession(req, res);

	if (pathname === '/api/vsmm/image' && req.method === 'PUT') {
		const { data } = await readJsonBody(req, Math.ceil(maxImageBytes / 3) * 4 + 1024);
		sendJson(res, 200, { url: await saveImage(config.vsmmDir, data) });
		return;
	}
	if (pathname === '/api/vsmm/image' && req.method === 'GET') {
		const data = await readImage(config.vsmmDir, url.searchParams.get('url'));
		sendJson(res, 200, { data }, { 'Cache-Control': 'no-store' });
		return;
	}

	if (req.method === 'GET' && pathname === '/api/vsmm/tree') {
		const by = url.searchParams.get('by') || 'name';
		const direction = url.searchParams.get('direction') || 'asc';
		const data = await vsmm.getTree({ by, direction });
		sendJson(res, 200, data);
		return;
	}
	if (pathname === '/api/vsmm/reminders') {
		if (req.method === 'GET') {
			sendJson(res, 200, await vsmm.getReminders());
			return;
		}
		if (req.method === 'PUT') {
			const { uid, dueAt, reminderId } = await readJsonBody(req, 1024);
			await vsmm.setReminder(uid, dueAt, reminderId);
			sendJson(res, 200, { dueAt });
			return;
		}
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/reminders/snooze') {
		const { uid, reminderId } = await readJsonBody(req, 1024);
		sendJson(res, 200, { snoozedUntil: await vsmm.snoozeReminder(uid, reminderId) });
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/reminders/due') {
		sendJson(res, 200, { notifications: await vsmm.claimDueReminders() });
		return;
	}
	if (req.method === 'GET' && pathname === '/api/vsmm/note') {
		const id = url.searchParams.get('id') || '';
		const note = await vsmm.getNote(id);
		sendJson(res, 200, note);
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/notes') {
		const body = await readJsonBody(req);
		const note = await vsmm.createNote(body);
		sendJson(res, 201, note);
		return;
	}
	if (req.method === 'PUT' && pathname === '/api/vsmm/note') {
		const body = await readJsonBody(req);
		const saved = await vsmm.saveNote(body);
		sendJson(res, 200, saved);
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/notes/rename') {
		const body = await readJsonBody(req);
		const renamed = await vsmm.renameOrConvert(body);
		sendJson(res, 200, renamed);
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/notes/move') {
		const body = await readJsonBody(req);
		const result = await vsmm.moveNotes(Array.isArray(body.ids) ? body.ids : [], body.targetParent ?? null);
		sendJson(res, 200, result);
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/notes/favorite') {
		const body = await readJsonBody(req);
		const result = await vsmm.setFavorites(Array.isArray(body.ids) ? body.ids : [], Boolean(body.pinned));
		sendJson(res, 200, result);
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/notes/favorite/move') {
		const body = await readJsonBody(req);
		sendJson(res, 200, await vsmm.moveFavorite(body.id, body.beforeId ?? null));
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/notes/delete') {
		const body = await readJsonBody(req);
		const result = await vsmm.deleteNotes(Array.isArray(body.ids) ? body.ids : [], body.includeSubtree !== false);
		sendJson(res, 200, result);
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/preview') {
		const body = await readJsonBody(req);
		sendJson(res, 200, { html: renderMarkdownHtml(typeof body.markdown === 'string' ? body.markdown : '') });
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/convert') {
		const body = await readJsonBody(req);
		const input = typeof body.input === 'string' ? body.input : '';
		const source = typeof body.source === 'string' ? body.source : 'md';
		const target = typeof body.target === 'string' ? body.target : 'html';
		const preserveAscii = Boolean(body.preserveAscii);
		const output = convertTemplate(input, source, target, { preserveAscii });
		const previewHtml = target === 'html' ? output : (target === 'md' ? markdownToHtml(output) : '');
		sendJson(res, 200, { output, previewHtml });
		return;
	}
	if (req.method === 'POST' && pathname === '/api/vsmm/notes/duplicate') {
		const body = await readJsonBody(req);
		const result = await vsmm.duplicateNotes(Array.isArray(body.ids) ? body.ids : [], body.targetParent);
		sendJson(res, 200, result);
		return;
	}
	sendJson(res, 404, { error: 'VSMM API 경로를 찾을 수 없습니다.' });
	return;
}
