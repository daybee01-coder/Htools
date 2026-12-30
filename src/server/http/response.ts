import type { ServerResponse } from 'node:http';

export function sendJson(res: ServerResponse, statusCode: number, payload: any, extraHeaders = {}) {
	const body = JSON.stringify(payload);
	res.writeHead(statusCode, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
		...extraHeaders
	});
	res.end(body);
}

export function sendError(res: ServerResponse, error: any) {
	const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
	const payload: Record<string, any> = {
		error: error instanceof Error ? error.message : String(error)
	};
	if (error?.currentRev) {
		payload.currentRev = error.currentRev;
	}
	sendJson(res, statusCode, payload);
}
