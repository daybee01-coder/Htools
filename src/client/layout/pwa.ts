import { copyTextToClipboard } from '../core/clipboard.ts';
import { qs } from '../core/dom.ts';
import { openModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';

let deferredInstallPrompt: any = null;

function isStandalonePwa() {
	return Boolean(
		window.matchMedia?.('(display-mode: standalone)')?.matches
		|| window.navigator.standalone === true
	);
}

function isIosSafari() {
	const ua = navigator.userAgent || '';
	const isIos = /iP(hone|ad|od)/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
	return isIos && isSafari;
}

export function updatePwaInstallUi() {
	const installed = isStandalonePwa();
	const btnSettings = qs('#btn-pwa-install');
	const btnTop = qs('#btn-pwa-install-top');
	const statusEl = qs('#settings-pwa-status');

	if (installed) {
		if (btnTop) btnTop.hidden = true;
		if (btnSettings) {
			btnSettings.hidden = false;
			btnSettings.disabled = true;
			btnSettings.textContent = 'PWA 앱으로 실행 중';
		}
		if (statusEl) statusEl.textContent = '✓ 독립 PWA 앱으로 설치되어 실행 중입니다';
		return;
	}

	// Only show mobile quick install button when the browser's native install prompt is ready
	if (btnTop) btnTop.hidden = !deferredInstallPrompt;
	if (btnSettings) {
		btnSettings.hidden = false;
		btnSettings.disabled = false;
		btnSettings.textContent = deferredInstallPrompt ? '이 기기에 PWA 앱 즉시 설치' : 'PWA 앱 설치 방법 보기';
	}
	if (statusEl) {
		if (deferredInstallPrompt) {
			statusEl.textContent = '● 브라우저 주소창(⊕) 또는 아래 버튼으로 원클릭 설치 가능';
		} else if (isIosSafari()) {
			statusEl.textContent = 'iOS Safari: 공유(□↑) → 홈 화면에 추가';
		} else if (!window.isSecureContext) {
			statusEl.textContent = `HTTP 원격 접속 (${location.origin}) — HTTPS 적용 시 주소창 설치·URL 숨김 지원`;
		} else {
			statusEl.textContent = '브라우저 주소창 우측 설치(⊕) 아이콘 또는 메뉴에서 설치 가능';
		}
	}
}

function openPwaInstallGuideModal() {
	const origin = location.origin;
	const insecure = !window.isSecureContext;
	const ios = isIosSafari();
	openModal('PWA 앱 설치 안내', (body: HTMLElement, close: () => void) => {
		let html = '<div class="stack-gap" style="font-size:12.5px;line-height:1.6">';
		if (isStandalonePwa()) {
			html += '<p style="margin:0">이미 독립 PWA 앱으로 설치되어 실행 중입니다.</p>';
		} else if (ios) {
			html += `
				<p style="margin:0"><strong>iPhone / iPad (Safari) 설치 방법</strong></p>
				<ol style="margin:0;padding-left:18px">
					<li>Safari 하단(또는 상단)의 <strong>공유(□↑)</strong> 버튼을 탭하세요.</li>
					<li>메뉴에서 <strong>홈 화면에 추가</strong>를 선택하세요.</li>
					<li>우측 상단 <strong>추가</strong>를 누르면 독립 앱 아이콘이 생성됩니다.</li>
				</ol>`;
		} else if (insecure) {
			html += `
				<p style="margin:0">현재 <code>${origin}</code>은 <strong>HTTP 원격 주소</strong>로 접속 중이어서 브라우저 정책상 원클릭 설치 프롬프트가 비활성화됩니다.</p>
				<p style="margin:0"><strong>설치 방법 (택 1):</strong></p>
				<ol style="margin:0;padding-left:18px">
					<li><strong>권장 (HTTPS / 리버스 프록시):</strong> HTTPS로 접속하거나 같은 PC에서 <code>http://localhost:3080</code>으로 열면 원클릭 설치가 바로 동작합니다.</li>
					<li><strong>Edge / Chrome 수동 설치:</strong> 브라우저 우측 상단 메뉴(<code>⋯</code> / <code>⋮</code>) → <strong>앱</strong> → <strong>이 사이트를 앱으로 설치</strong>를 선택하세요.</li>
					<li><strong>LAN HTTP에서 원클릭 허용 (Chrome/Edge):</strong> 주소창에 <code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code>를 열고 아래 주소를 추가한 뒤 브라우저를 재시작하세요.</li>
				</ol>
				<div class="token-row">
					<input type="text" id="m-pwa-origin" readonly>
					<button type="button" class="btn small primary" id="m-pwa-copy-origin">주소 복사</button>
				</div>`;
		} else {
			html += `
				<p style="margin:0"><strong>PC (Chrome / Edge) · Android 설치 방법</strong></p>
				<ol style="margin:0;padding-left:18px">
					<li>브라우저 주소창 우측 끝의 <strong>앱 설치(⊕)</strong> 아이콘을 클릭하세요.</li>
					<li>아이콘이 보이지 않으면 브라우저 메뉴(<code>⋮</code> / <code>⋯</code>) → <strong>전송, 저장 및 공유 / 앱</strong> → <strong>페이지(사이트)를 앱으로 설치</strong>를 선택하세요.</li>
				</ol>`;
		}
		html += '<div class="btn-row" style="justify-content:flex-end"><button type="button" class="btn primary" id="m-pwa-close">확인</button></div></div>';
		body.innerHTML = html;
		const origInput = qs('#m-pwa-origin', body);
		if (origInput) {
			origInput.value = origin;
			qs('#m-pwa-copy-origin', body)?.addEventListener('click', () => {
				void copyTextToClipboard(origin);
				toast(`주소를 복사했습니다: ${origin}`);
			});
		}
		qs('#m-pwa-close', body).addEventListener('click', close);
	});
}

export function initPwa() {
	if ('serviceWorker' in navigator) {
		navigator.serviceWorker.register('/sw.js').catch((): undefined => undefined);
	}
	window.addEventListener('beforeinstallprompt', event => {
		event.preventDefault();
		deferredInstallPrompt = event;
		updatePwaInstallUi();
	});
	window.addEventListener('appinstalled', () => {
		deferredInstallPrompt = null;
		updatePwaInstallUi();
		toast('Htools PWA 앱이 설치되었습니다.');
	});
	const triggerInstall = async () => {
		if (deferredInstallPrompt) {
			deferredInstallPrompt.prompt();
			const choice = await deferredInstallPrompt.userChoice;
			if (choice?.outcome === 'accepted') {
				deferredInstallPrompt = null;
			}
			updatePwaInstallUi();
			return;
		}
		openPwaInstallGuideModal();
	};
	qs('#btn-pwa-install')?.addEventListener('click', triggerInstall);
	qs('#btn-pwa-install-top')?.addEventListener('click', triggerInstall);
	qs('#btn-pwa-guide')?.addEventListener('click', openPwaInstallGuideModal);
	updatePwaInstallUi();
}
