let unauthorizedHandler: () => void;

/** 로그인 세션이 만료되어 API가 401을 돌려줄 때 할 일을 등록한다. */
export function setUnauthorizedHandler(handler: () => void) {
	unauthorizedHandler = handler;
}

// ── API Helper ────────────────────────────────────────────────────────────
export async function api(path: string, options: Record<string, any> = {}) {
	const init: Record<string, any> = {
		credentials: 'include',
		headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
		...options
	};
	if (init.body && typeof init.body === 'object' && !(init.body instanceof Uint8Array) && !(init.body instanceof ArrayBuffer) && !(init.body instanceof Blob)) {
		init.body = JSON.stringify(init.body);
	}
	const res = await fetch(path, init);
	const contentType = res.headers.get('content-type') || '';
	const data = contentType.includes('application/json') ? await res.json() : await res.text();
	if (!res.ok) {
		if (res.status === 401 && !path.startsWith('/api/auth/')) {
			unauthorizedHandler();
		}
		const err: any = new Error(typeof data === 'object' && data?.error ? data.error : `요청 실패 (${res.status})`);
		err.status = res.status;
		throw err;
	}
	return data;
}
