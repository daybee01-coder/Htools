import type { IncomingMessage } from 'node:http';

/** 응답 상태 코드를 함께 전달하는 오류. */
export interface HttpError extends Error {
	statusCode?: number;
	currentRev?: string;
}

export async function readJsonBody(req: IncomingMessage, maxBytes = 10 * 1024 * 1024) {
	const chunks = [];
	let total = 0;
	for await (const chunk of req) {
		total += chunk.length;
		if (total > maxBytes) {
			const err: HttpError = new Error('요청 본문이 너무 큽니다.');
			err.statusCode = 413;
			throw err;
		}
		chunks.push(chunk);
	}
	if (chunks.length === 0) return {};
	const text = Buffer.concat(chunks).toString('utf8').trim();
	if (!text) return {};
	try {
		return JSON.parse(text);
	} catch {
		const err: HttpError = new Error('유효하지 않은 JSON 본문입니다.');
		err.statusCode = 400;
		throw err;
	}
}

export async function readRawBody(req: IncomingMessage, maxBytes = 50 * 1024 * 1024) {
	const chunks = [];
	let total = 0;
	for await (const chunk of req) {
		total += chunk.length;
		if (total > maxBytes) {
			const err: HttpError = new Error('업로드 파일 크기가 제한(50MB)을 초과했습니다.');
			err.statusCode = 413;
			throw err;
		}
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}
