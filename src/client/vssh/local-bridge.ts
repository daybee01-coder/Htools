import { api } from '../core/api.ts';
import { copyTextToClipboard } from '../core/clipboard.ts';
import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { openModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { handleWslTargetsList } from './wsl.ts';

// ── Local WSL Bridge Client (127.0.0.1:3081 agent) ─
export async function bridgeApi(path: string, options: Record<string, any> = {}) {
	const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
	const init: Record<string, any> = {
		headers: {
			'Content-Type': 'application/json',
			...(state.localBridge.token ? { 'X-Htools-Agent-Token': state.localBridge.token } : {}),
			...(options.headers || {})
		},
		...options
	};
	if (init.body && typeof init.body === 'object' && !(init.body instanceof Uint8Array) && !(init.body instanceof ArrayBuffer) && !(init.body instanceof Blob)) {
		init.body = JSON.stringify(init.body);
	}
	const res = await fetch(`${base}${path}`, init);
	const ct = res.headers.get('content-type') || '';
	const data = ct.includes('application/json') ? await res.json() : await res.text();
	if (!res.ok) {
		const err: any = new Error(typeof data === 'object' && data?.error ? data.error : `로컬 브리지 오류 (${res.status})`);
		err.status = res.status;
		throw err;
	}
	return data;
}

export function syncLocalBridgeSettingsUi() {
	const urlInput = qs('#settings-bridge-url');
	const tokInput = qs('#settings-bridge-token');
	const statusEl = qs('#settings-bridge-status');
	if (!urlInput || !tokInput || !statusEl) return;
	urlInput.value = state.localBridge.url || 'http://127.0.0.1:3081';
	tokInput.value = state.localBridge.token || '';
	statusEl.textContent = state.localBridge.token ? `설정된 주소: ${state.localBridge.url}` : '상태: 미연결 (htools-agent.cjs 다운로드 후 node htools-agent.cjs --install 실행)';
}

export async function downloadViaFetch(url: string, fallbackFilename: string, headers = {}, fetchOptions = {}) {
	try {
		// 로컬 브리지는 쿠키를 받는 교차 출처 요청을 허용하지 않으므로 Htools 서버에만 쿠키를 보낸다.
		const res = await fetch(url, { credentials: 'same-origin', headers, ...fetchOptions });
		if (!res.ok) {
			const ct = res.headers.get('content-type') || '';
			const data = ct.includes('application/json') ? await res.json().catch((): null => null) : null;
			throw new Error(data?.error || `다운로드 실패 (${res.status})`);
		}
		const ct = res.headers.get('content-type') || '';
		if (ct.includes('text/html')) {
			throw new Error('Htools 서버가 구버전입니다. 서버를 재시작한 뒤 다시 시도하세요.');
		}
		const blob = await res.blob();
		const disp = res.headers.get('content-disposition') || '';
		const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(disp);
		const plainMatch = /filename="?([^";]+)"?/i.exec(disp);
		const fileName = utf8Match ? decodeURIComponent(utf8Match[1]) : (plainMatch?.[1] || fallbackFilename);
		const objUrl = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = objUrl;
		a.download = fileName;
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
	} catch (err) {
		toast(err instanceof Error ? err.message : String(err));
	}
}

export function downloadLocalBridgeAgent() {
	void downloadViaFetch('/api/agent/download', 'htools-agent.cjs');
}

export function openLocalBridgeSetupModal(errorMessage = '', options: Record<string, any> = {}) {
	const openWslAfter = options.openWslAfter !== false;
	openModal('로컬 브리지 연결 (WSL · SSH · DB)', (body: HTMLElement, close: () => void) => {
		body.innerHTML = `
			<form class="stack-gap">
				<p style="margin:0;line-height:1.6;font-size:12.5px">
					내 PC의 로컬 WSL 또는 사내망·VPN의 SSH/DB에 루프백(<code>127.0.0.1</code>)으로 직접 연결하려면 PC에서 단일 파일 에이전트를 실행하세요. (<code>npm install</code> 불필요, Node.js만 필요)<br>
					1. 아래 버튼으로 <code>htools-agent.cjs</code> 다운로드<br>
					2. 터미널에서 <code>node htools-agent.cjs --install</code> 실행 (창 닫아도 유지 + 재부팅 시 자동 실행; 1회 백그라운드는 <code>--start</code>)<br>
					3. 출력된 토큰을 아래에 붙여넣기
				</p>
				<div class="btn-row">
					<button type="button" class="btn small" id="m-bridge-download">에이전트 파일 다운로드 (htools-agent.cjs)</button>
					<button type="button" class="btn small" id="m-bridge-copy-cmd">실행 명령 복사</button>
				</div>
				<p id="m-bridge-err" class="form-error" ${errorMessage ? '' : 'hidden'}></p>
				<label class="field"><span>로컬 브리지 주소</span><input id="m-bridge-url" required></label>
				<label class="field"><span>브리지 토큰 (실행 터미널에 표시됨 · 1회 저장)</span><input id="m-bridge-token" type="password" required placeholder="터미널에 출력된 토큰 붙여넣기"></label>
				<div class="btn-row" style="justify-content:flex-end">
					<button type="button" class="btn" id="m-cancel">취소</button>
					<button type="submit" class="btn primary">${openWslAfter ? '연결 확인 및 WSL 열기' : '연결 확인 및 저장'}</button>
				</div>
			</form>`;
		if (errorMessage) qs('#m-bridge-err', body).textContent = errorMessage;
		qs('#m-bridge-url', body).value = state.localBridge.url || 'http://127.0.0.1:3081';
		qs('#m-bridge-token', body).value = state.localBridge.token || '';
		qs('#m-bridge-download', body).addEventListener('click', downloadLocalBridgeAgent);
		qs('#m-bridge-copy-cmd', body).addEventListener('click', () => {
			void copyTextToClipboard('node htools-agent.cjs --install');
			toast('실행 명령(node htools-agent.cjs --install)을 복사했습니다.');
		});
		qs('#m-cancel', body).addEventListener('click', close);
		qs('form', body).addEventListener('submit', async (e: any) => {
			e.preventDefault();
			const url = qs('#m-bridge-url', body).value.trim().replace(/\/+$/, '');
			const token = qs('#m-bridge-token', body).value.trim();
			state.localBridge.url = url;
			state.localBridge.token = token;
			try {
				const data = await bridgeApi('/api/wsl/distros');
				localStorage.setItem('htools.localBridge.url', url);
				localStorage.setItem('htools.localBridge.token', token);
				syncLocalBridgeSettingsUi();
				close();
				if (openWslAfter) {
					handleWslTargetsList(data.targets || []);
				} else {
					toast('로컬 브리지 연결을 저장했습니다.');
					options.onConnected?.();
				}
			} catch (err) {
				const errEl = qs('#m-bridge-err', body);
				errEl.textContent = err.message || '로컬 브리지(127.0.0.1:3081)에 연결할 수 없습니다. PC에서 에이전트가 실행 중인지 확인하세요.';
				errEl.hidden = false;
			}
		});
	});
}

export async function prepareLocalBridgeSshSession(sessionId: string) {
	if (!state.localBridge.token) {
		openLocalBridgeSetupModal('내 PC(로컬 브리지) SSH 연결을 위해 에이전트를 먼저 연결하세요.', { openWslAfter: false });
		throw new Error('로컬 브리지(127.0.0.1:3081) 토큰이 설정되지 않았습니다.');
	}
	const { session } = await api(`/api/vssh/sessions/${encodeURIComponent(sessionId)}/connect-info`, { method: 'POST' });
	const prep = await bridgeApi('/api/ssh/prepare', { method: 'POST', body: { session } });
	return { session, ticketId: prep.ticketId };
}

export async function resolveDbProfileForLocalBridge(profileId: string | null) {
	if (!state.localBridge.token) {
		openLocalBridgeSetupModal('내 PC(로컬 브리지) DB 연결을 위해 에이전트를 먼저 연결하세요.', { openWslAfter: false });
		throw new Error('로컬 브리지(127.0.0.1:3081) 토큰이 설정되지 않았습니다.');
	}
	const { profile } = await api(`/api/dbconn/profiles/${encodeURIComponent(profileId)}/connect-info`, { method: 'POST' });
	return profile;
}
