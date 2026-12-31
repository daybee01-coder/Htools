import { qs, qsa } from '../core/dom.ts';
import { syncVsmmWinMaxButton } from './floating-window-element.ts';
import type { NoteWindow } from '../types.ts';

/** 창을 앞으로 가져오는 함수. floating-windows.ts가 이 파일을 import하므로 인자로 받는다. */
type FocusWindow = (win: NoteWindow) => void;

export function getVsmmWindowsStage() {
	return qs('#vsmm-windows-stage');
}

/** 위치를 지정하지 않은 창의 처음 위치와 크기. index번째 창을 계단식으로 놓는다. */
export function defaultVsmmWindowRect(stage: HTMLElement, index: number) {
	const areaW = Math.max(320, stage.clientWidth || 720);
	const areaH = Math.max(240, stage.clientHeight || 480);
	const defaultW = Math.min(540, Math.max(300, Math.round(areaW * 0.62)));
	const defaultH = Math.min(440, Math.max(240, Math.round(areaH * 0.72)));
	const cascadeOffset = (index % 6) * 26;
	return {
		left: Math.max(12, Math.min(24 + cascadeOffset, areaW - defaultW - 12)),
		top: Math.max(12, Math.min(20 + cascadeOffset, areaH - defaultH - 12)),
		width: defaultW,
		height: defaultH
	};
}

export function applyVsmmFloatingRect(win: NoteWindow) {
	if (!win || win.maximized) return;
	const stage = getVsmmWindowsStage();
	if (!stage) return;
	const areaW = Math.max(300, stage.clientWidth || 640);
	const areaH = Math.max(220, stage.clientHeight || 440);
	const pad = 4;
	const minW = Math.min(280, Math.max(200, areaW - pad * 2));
	const minH = Math.min(200, Math.max(160, areaH - pad * 2));
	const maxW = Math.max(minW, areaW - pad * 2);
	const maxH = Math.max(minH, areaH - pad * 2);
	win.rect.width = Math.round(Math.min(Math.max(minW, win.rect.width), maxW));
	win.rect.height = Math.round(Math.min(Math.max(minH, win.rect.height), maxH));
	win.rect.left = Math.round(Math.min(Math.max(pad, win.rect.left), Math.max(pad, areaW - win.rect.width - pad)));
	win.rect.top = Math.round(Math.min(Math.max(pad, win.rect.top), Math.max(pad, areaH - win.rect.height - pad)));
	win.el.style.left = `${win.rect.left}px`;
	win.el.style.top = `${win.rect.top}px`;
	win.el.style.width = `${win.rect.width}px`;
	win.el.style.height = `${win.rect.height}px`;
}

/** 머리글을 끌어 창을 옮긴다. 최대화한 창은 끌면 커서 아래에서 이전 크기로 돌아온다. */
export function wireVsmmWindowDrag(win: NoteWindow, headerEl: HTMLElement, stage: HTMLElement, focusWindow: FocusWindow) {
	let dragState: any = null;
	headerEl.addEventListener('pointerdown', (e: PointerEvent) => {
		if (e.button !== 0) return;
		if (e.target instanceof Element && e.target.closest('button')) return;
		e.preventDefault();
		focusWindow(win);
		dragState = {
			pointerId: e.pointerId,
			startX: e.clientX,
			startY: e.clientY,
			origLeft: win.rect.left,
			origTop: win.rect.top,
			wasMaximized: win.maximized
		};
		headerEl.setPointerCapture(e.pointerId);
	});
	headerEl.addEventListener('pointermove', (e: PointerEvent) => {
		if (!dragState || dragState.pointerId !== e.pointerId) return;
		const dx = e.clientX - dragState.startX;
		const dy = e.clientY - dragState.startY;
		if (dragState.wasMaximized) {
			if (Math.hypot(dx, dy) < 6) return;
			const stageRect = stage.getBoundingClientRect();
			win.maximized = false;
			win.el.classList.remove('maximized');
			syncVsmmWinMaxButton(win);
			win.rect.left = Math.round(e.clientX - stageRect.left - win.rect.width / 2);
			win.rect.top = Math.max(4, Math.round(e.clientY - stageRect.top - 16));
			dragState.origLeft = win.rect.left;
			dragState.origTop = win.rect.top;
			dragState.startX = e.clientX;
			dragState.startY = e.clientY;
			dragState.wasMaximized = false;
			applyVsmmFloatingRect(win);
			return;
		}
		win.rect.left = dragState.origLeft + dx;
		win.rect.top = dragState.origTop + dy;
		applyVsmmFloatingRect(win);
	});
	const endDrag = (e: any) => {
		if (!dragState || dragState.pointerId !== e.pointerId) return;
		if (headerEl.hasPointerCapture(e.pointerId)) headerEl.releasePointerCapture(e.pointerId);
		dragState = null;
	};
	headerEl.addEventListener('pointerup', endDrag);
	headerEl.addEventListener('pointercancel', endDrag);
}

/** 누른 시점의 위치와 크기(start)에서 dir 방향 손잡이를 (dx, dy)만큼 끈 결과. */
function resizedRect(start: any, dir: string, dx: number, dy: number, stage: HTMLElement) {
	const pad = 4;
	const areaW = Math.max(300, stage.clientWidth || 640);
	const areaH = Math.max(220, stage.clientHeight || 440);
	let { origLeft: left, origTop: top, origW: width, origH: height } = start;

	if (dir.includes('e')) {
		const maxW = Math.max(280, areaW - left - pad);
		width = Math.min(maxW, Math.max(280, width + dx));
	}
	if (dir.includes('s')) {
		const maxH = Math.max(200, areaH - top - pad);
		height = Math.min(maxH, Math.max(200, height + dy));
	}
	if (dir.includes('w')) {
		const rightEdge = left + width;
		const nextLeft = Math.min(rightEdge - 280, Math.max(pad, left + dx));
		width = rightEdge - nextLeft;
		left = nextLeft;
	}
	if (dir.includes('n')) {
		const bottomEdge = top + height;
		const nextTop = Math.min(bottomEdge - 200, Math.max(pad, top + dy));
		height = bottomEdge - nextTop;
		top = nextTop;
	}
	return { left, top, width, height };
}

function wireResizeHandle(win: NoteWindow, handle: HTMLElement, stage: HTMLElement, focusWindow: FocusWindow) {
	let resizeState: any = null;
	const dir = handle.dataset.dir;
	handle.addEventListener('pointerdown', (e: PointerEvent) => {
		if (e.button !== 0 || win.maximized) return;
		e.preventDefault();
		e.stopPropagation();
		focusWindow(win);
		resizeState = {
			pointerId: e.pointerId,
			startX: e.clientX,
			startY: e.clientY,
			origLeft: win.rect.left,
			origTop: win.rect.top,
			origW: win.rect.width,
			origH: win.rect.height
		};
		handle.setPointerCapture(e.pointerId);
	});
	handle.addEventListener('pointermove', (e: PointerEvent) => {
		if (!resizeState || resizeState.pointerId !== e.pointerId) return;
		win.rect = resizedRect(resizeState, dir, e.clientX - resizeState.startX, e.clientY - resizeState.startY, stage);
		applyVsmmFloatingRect(win);
	});
	const endResize = (e: any) => {
		if (!resizeState || resizeState.pointerId !== e.pointerId) return;
		if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
		resizeState = null;
	};
	handle.addEventListener('pointerup', endResize);
	handle.addEventListener('pointercancel', endResize);
}

/** 여덟 방향 손잡이로 창 크기를 바꾼다. */
export function wireVsmmWindowResize(win: NoteWindow, stage: HTMLElement, focusWindow: FocusWindow) {
	qsa('.vsmm-float-resizer', win.el).forEach(handle => wireResizeHandle(win, handle, stage, focusWindow));
}
