import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

// ── HTTP Helpers ──────────────────────────────────────────────────────────
export async function readBodyBuffer(req: IncomingMessage, maxBytes = 50 * 1024 * 1024) {
	const chunks = [];
	let total = 0;
	for await (const chunk of req) {
		total += chunk.length;
		if (total > maxBytes) throw new Error('요청 본문이 허용 크기를 초과했습니다.');
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

export async function readJsonBody(req: IncomingMessage) {
	const buf = await readBodyBuffer(req, 5 * 1024 * 1024);
	return buf.length ? JSON.parse(buf.toString('utf8')) : {};
}

export function sendJson(res: ServerResponse, statusCode: number, payload: any) {
	res.writeHead(statusCode, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store'
	});
	res.end(JSON.stringify(payload));
}

export function safeTokenEqual(a: string, b: string) {
	if (typeof a !== 'string' || typeof b !== 'string') return false;
	const ab = Buffer.from(a);
	const bb = Buffer.from(b);
	if (ab.length !== bb.length) return false;
	return timingSafeEqual(ab, bb);
}
