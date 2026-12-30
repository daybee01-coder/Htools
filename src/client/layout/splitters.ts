import { qs, qsa } from '../core/dom.ts';
import { fitActiveSshTerminal } from '../vssh/terminal.ts';

// ── Reusable Horizontal & Vertical Splitters (with persistence) ───────────
export function attachHorizontalSplitter(splitter: HTMLElement, targetPane: HTMLElement, container: HTMLElement, options: any = {}) {
	const { fromBottom = true, minPx = 100, defaultPx = null, storageKey = null, onResize } = options;
	let startY = 0;
	let startHeight = 0;
	let pointerId: any = null;

	if (storageKey) {
		const saved = Number(localStorage.getItem(storageKey));
		if (Number.isFinite(saved) && saved >= minPx) {
			targetPane.style.flex = `0 0 ${Math.round(saved)}px`;
		}
	}

	splitter.addEventListener('pointerdown', (e: PointerEvent) => {
		if (e.button !== 0) return;
		e.preventDefault();
		pointerId = e.pointerId;
		startY = e.clientY;
		startHeight = targetPane.getBoundingClientRect().height;
		splitter.classList.add('dragging');
		splitter.setPointerCapture(pointerId);
	});
	splitter.addEventListener('pointermove', (e: PointerEvent) => {
		if (pointerId !== e.pointerId) return;
		const delta = e.clientY - startY;
		const raw = fromBottom ? startHeight - delta : startHeight + delta;
		const maxPx = Math.max(minPx, container.getBoundingClientRect().height - 90);
		const clamped = Math.round(Math.min(Math.max(minPx, raw), maxPx));
		targetPane.style.flex = `0 0 ${clamped}px`;
		if (storageKey) localStorage.setItem(storageKey, String(clamped));
		onResize?.();
	});
	const done = (e: any) => {
		if (pointerId !== e.pointerId) return;
		pointerId = null;
		splitter.classList.remove('dragging');
		if (splitter.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
		onResize?.();
	};
	splitter.addEventListener('pointerup', done);
	splitter.addEventListener('pointercancel', done);
	splitter.addEventListener('dblclick', () => {
		targetPane.style.flex = defaultPx ? `0 0 ${defaultPx}px` : '';
		if (storageKey) localStorage.removeItem(storageKey);
		onResize?.();
	});
}

export function initSidebarSplitters() {
	const shell = qs('#app-shell');
	const saved = Number(localStorage.getItem('htools.sidebarWidth'));
	if (Number.isFinite(saved) && saved >= 160) {
		shell.style.setProperty('--sidebar-width', `${Math.round(saved)}px`);
	}
	qsa('[data-sidebar-splitter]').forEach(splitter => {
		let startX = 0;
		let startWidth = 264;
		let pointerId: any = null;

		splitter.addEventListener('pointerdown', (e: PointerEvent) => {
			if (e.button !== 0) return;
			e.preventDefault();
			const sidebar = splitter.previousElementSibling;
			if (!sidebar) return;
			pointerId = e.pointerId;
			startX = e.clientX;
			startWidth = sidebar.getBoundingClientRect().width;
			splitter.classList.add('dragging');
			splitter.setPointerCapture(pointerId);
		});
		splitter.addEventListener('pointermove', (e: PointerEvent) => {
			if (pointerId !== e.pointerId) return;
			const maxW = Math.max(240, Math.round(window.innerWidth * 0.6));
			const clamped = Math.round(Math.min(Math.max(160, startWidth + (e.clientX - startX)), maxW));
			shell.style.setProperty('--sidebar-width', `${clamped}px`);
			localStorage.setItem('htools.sidebarWidth', String(clamped));
			fitActiveSshTerminal();
		});
		const done = (e: any) => {
			if (pointerId !== e.pointerId) return;
			pointerId = null;
			splitter.classList.remove('dragging');
			if (splitter.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
			fitActiveSshTerminal();
		};
		splitter.addEventListener('pointerup', done);
		splitter.addEventListener('pointercancel', done);
		splitter.addEventListener('dblclick', () => {
			shell.style.setProperty('--sidebar-width', '264px');
			localStorage.removeItem('htools.sidebarWidth');
			fitActiveSshTerminal();
		});
	});
}
