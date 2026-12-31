import { qs } from '../core/dom.ts';
import type { NoteWindow, OpenNote } from '../types.ts';

const VSMM_WIN_ICON_MAX = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="3" y="3" width="10" height="10" rx="1"/></svg>';
const VSMM_WIN_ICON_RESTORE = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="2.75" y="5" width="8.25" height="8.25" rx="1"/><path d="M5.25 5V3.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H11"/></svg>';

export function syncVsmmWinMaxButton(win: NoteWindow) {
	if (!win?.maxBtn) return;
	win.maxBtn.innerHTML = win.maximized ? VSMM_WIN_ICON_RESTORE : VSMM_WIN_ICON_MAX;
	win.maxBtn.title = win.maximized ? '이전 크기로 복원' : '최대화';
	win.maxBtn.setAttribute('aria-label', win.maximized ? '이전 크기로 복원' : '최대화');
}

/** 메모 창의 DOM을 만든다. 이벤트는 연결하지 않는다. */
export function createVsmmWindowElement(note: OpenNote) {
	const el = document.createElement('section');
	el.className = 'vsmm-float-win';
	el.setAttribute('role', 'dialog');
	el.setAttribute('aria-label', `${note.name} 메모 창`);
	el.innerHTML = `
		<div class="vsmm-float-header">
			<div class="vsmm-float-title-wrap">
				<span class="format-badge vsmm-float-badge">${note.format === 'text' ? 'TXT' : 'MD'}</span>
				<span class="vsmm-float-title"></span>
				<span class="vsmm-float-dirty" title="저장 안 됨" hidden>●</span>
			</div>
			<div class="vsmm-float-actions">
				<button type="button" class="icon-btn vsmm-fw-link" title="노트 링크 삽입" aria-label="노트 링크 삽입" ${note.format === 'text' ? 'hidden' : ''}>
					<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.75 9.25 9.25 6.75"/><path d="M5.5 7.5 4 9a2.47 2.47 0 0 0 3.5 3.5L9 11"/><path d="M10.5 8.5 12 7a2.47 2.47 0 0 0-3.5-3.5L7 5"/></svg>
				</button>
				<button type="button" class="icon-btn vsmm-save-icon vsmm-fw-save" title="저장 (Ctrl+S)" aria-label="저장">
					<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M3.25 2.5h7.8l2.45 2.45v7.8a.75.75 0 0 1-.75.75h-9.5a.75.75 0 0 1-.75-.75v-9.5a.75.75 0 0 1 .75-.75Z"/><path d="M5.25 2.5v3.25h5V2.5"/><path d="M5 13.5V9.25h6v4.25"/></svg>
				</button>
				<button type="button" class="icon-btn vsmm-fw-dock" title="메인 편집기로 전환" aria-label="메인 편집기로 전환">
					<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M9.5 6.5 6 10m0 0h2.75M6 10V7.25"/></svg>
				</button>
			</div>
			<div class="vsmm-float-win-controls">
				<button type="button" class="vsmm-win-ctrl vsmm-fw-min" title="최소화" aria-label="최소화">
					<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3.5 8.5h9"/></svg>
				</button>
				<button type="button" class="vsmm-win-ctrl vsmm-fw-max" title="최대화" aria-label="최대화">${VSMM_WIN_ICON_MAX}</button>
				<button type="button" class="vsmm-win-ctrl close vsmm-fw-close" title="닫기" aria-label="닫기">
					<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>
				</button>
			</div>
		</div>
		<div class="vsmm-float-body"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-n" data-dir="n"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-s" data-dir="s"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-w" data-dir="w"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-e" data-dir="e"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-nw" data-dir="nw"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-ne" data-dir="ne"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-sw" data-dir="sw"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-se" data-dir="se"></div>`;
	qs('.vsmm-float-title', el).textContent = note.name;
	return el;
}
