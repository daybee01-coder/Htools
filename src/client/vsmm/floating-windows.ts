import { api } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { activeTab, switchTab } from '../layout/navigation.ts';
import { isLightThemeActive } from '../layout/theme.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { toast } from '../ui/toast.ts';
import { vsmmImages } from './images.ts';
import {
	applyFreshNoteToTab,
	closeVsmmTab,
	getVsmmTabByNoteId,
	openNoteLinkPickerModal,
	openVsmmNote,
	openVsmmNoteInSplit
} from './note-tabs.ts';
import { vsmmReminderActions } from './reminders.ts';
import { beginVsmmInline } from './tree.ts';
import type { NoteWindow } from '../types.ts';

// ── VSMM Windows-style MDI Memo Windows (bounded inside VSMM main panel) ─
const VSMM_WIN_ICON_MAX = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="3" y="3" width="10" height="10" rx="1"/></svg>';
const VSMM_WIN_ICON_RESTORE = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="2.75" y="5" width="8.25" height="8.25" rx="1"/><path d="M5.25 5V3.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H11"/></svg>';

function getVsmmWindowsLayer() {
	return qs('#vsmm-windows-layer');
}

function getVsmmWindowsStage() {
	return qs('#vsmm-windows-stage');
}

function getTopVisibleVsmmWindow() {
	let top = null;
	for (const w of state.vsmm.floatingWindows) {
		if (w.minimized || w.closed) continue;
		if (!top || w.zIndex > top.zIndex) top = w;
	}
	return top;
}

export function renderVsmmWindowDock() {
	const dock = qs('#vsmm-window-dock');
	if (!dock) return;
	dock.replaceChildren();
	if (!state.vsmm.floatingWindows.length) return;

	const topWin = getTopVisibleVsmmWindow();
	const itemsWrap = document.createElement('div');
	itemsWrap.className = 'vsmm-dock-items';

	for (const win of state.vsmm.floatingWindows) {
		const isActive = !win.minimized && topWin === win;
		const item = document.createElement('div');
		item.className = 'vsmm-dock-item' + (win.minimized ? ' minimized' : '') + (isActive ? ' active' : '');
		item.title = win.minimized ? `${win.note.name} — 클릭하여 창 복원` : (isActive ? `${win.note.name} — 클릭하여 최소화` : `${win.note.name} — 클릭하여 맨 앞으로`);

		const badge = document.createElement('span');
		badge.className = 'format-badge';
		badge.textContent = win.note.format === 'text' ? 'TXT' : 'MD';

		const label = document.createElement('span');
		label.className = 'vsmm-dock-label';
		label.textContent = win.note.name;

		item.append(badge, label);
		if (win.dirty) {
			const dot = document.createElement('span');
			dot.className = 'vsmm-float-dirty';
			dot.textContent = '●';
			item.append(dot);
		}
		const closeX = document.createElement('button');
		closeX.type = 'button';
		closeX.className = 'vsmm-dock-close';
		closeX.title = '닫기';
		closeX.textContent = '×';
		closeX.addEventListener('click', e => {
			e.stopPropagation();
			void closeVsmmFloatingWindow(win);
		});
		item.append(closeX);

		item.addEventListener('click', () => {
			if (win.minimized) {
				restoreVsmmFloatingWindow(win);
			} else if (getTopVisibleVsmmWindow() === win) {
				minimizeVsmmFloatingWindow(win);
			} else {
				focusVsmmFloatingWindow(win);
			}
		});
		itemsWrap.append(item);
	}

	const utils = document.createElement('div');
	utils.className = 'vsmm-dock-utils';

	const cascadeBtn = document.createElement('button');
	cascadeBtn.type = 'button';
	cascadeBtn.className = 'icon-btn';
	cascadeBtn.title = '창 계단식 정렬';
	cascadeBtn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="2.5" width="7.5" height="6.5" rx="1"/><rect x="6.5" y="7" width="7.5" height="6.5" rx="1"/></svg>';
	cascadeBtn.addEventListener('click', () => arrangeVsmmFloatingWindows('cascade'));

	const tileBtn = document.createElement('button');
	tileBtn.type = 'button';
	tileBtn.className = 'icon-btn';
	tileBtn.title = '창 바둑판 정렬';
	tileBtn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="2.5" width="5.25" height="5" rx="0.8"/><rect x="8.75" y="2.5" width="5.25" height="5" rx="0.8"/><rect x="2" y="8.75" width="5.25" height="5" rx="0.8"/><rect x="8.75" y="8.75" width="5.25" height="5" rx="0.8"/></svg>';
	tileBtn.addEventListener('click', () => arrangeVsmmFloatingWindows('tile'));

	const minAllBtn = document.createElement('button');
	minAllBtn.type = 'button';
	minAllBtn.className = 'icon-btn';
	minAllBtn.title = '모든 창 최소화';
	minAllBtn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M3 11.5h10"/></svg>';
	minAllBtn.addEventListener('click', () => {
		for (const w of state.vsmm.floatingWindows) {
			w.minimized = true;
			w.el.classList.add('minimized');
			w.el.classList.remove('focused');
		}
		renderVsmmWindowDock();
	});

	utils.append(cascadeBtn, tileBtn, minAllBtn);
	dock.append(itemsWrap, utils);
}

function updateVsmmWindowsLayerVisibility() {
	const layer = getVsmmWindowsLayer();
	if (layer) layer.hidden = state.vsmm.floatingWindows.length === 0;
	renderVsmmWindowDock();
}

function focusVsmmFloatingWindow(win: NoteWindow) {
	if (!win || win.closed) return;
	if (win.minimized) {
		win.minimized = false;
		win.el.classList.remove('minimized');
	}
	state.vsmm.windowZCounter += 1;
	win.zIndex = state.vsmm.windowZCounter;
	win.el.style.zIndex = String(win.zIndex);
	for (const w of state.vsmm.floatingWindows) {
		w.el.classList.toggle('focused', w === win);
	}
	renderVsmmWindowDock();
}

function minimizeVsmmFloatingWindow(win: NoteWindow) {
	if (!win || win.closed) return;
	win.minimized = true;
	win.el.classList.add('minimized');
	win.el.classList.remove('focused');
	const nextTop = getTopVisibleVsmmWindow();
	if (nextTop) focusVsmmFloatingWindow(nextTop);
	else renderVsmmWindowDock();
}

export function restoreVsmmFloatingWindow(win: NoteWindow) {
	if (!win || win.closed) return;
	win.minimized = false;
	win.el.classList.remove('minimized');
	if (!win.maximized) applyVsmmFloatingRect(win);
	focusVsmmFloatingWindow(win);
}

function arrangeVsmmFloatingWindows(mode: string) {
	const stage = getVsmmWindowsStage();
	if (!stage || !state.vsmm.floatingWindows.length) return;
	const areaW = Math.max(320, stage.clientWidth || 720);
	const areaH = Math.max(240, stage.clientHeight || 480);
	const wins = state.vsmm.floatingWindows;
	if (mode === 'tile') {
		const cols = Math.ceil(Math.sqrt(wins.length));
		const rows = Math.ceil(wins.length / cols);
		const gap = 6;
		const cellW = Math.max(280, Math.floor((areaW - gap * (cols + 1)) / cols));
		const cellH = Math.max(200, Math.floor((areaH - gap * (rows + 1)) / rows));
		wins.forEach((w, i) => {
			const c = i % cols;
			const r = Math.floor(i / cols);
			w.minimized = false;
			w.maximized = false;
			w.el.classList.remove('minimized', 'maximized');
			syncVsmmWinMaxButton(w);
			w.rect = {
				left: gap + c * (cellW + gap),
				top: gap + r * (cellH + gap),
				width: cellW,
				height: cellH
			};
			applyVsmmFloatingRect(w);
		});
	} else {
		const wDef = Math.min(540, Math.max(300, Math.round(areaW * 0.62)));
		const hDef = Math.min(440, Math.max(240, Math.round(areaH * 0.72)));
		wins.forEach((w, i) => {
			w.minimized = false;
			w.maximized = false;
			w.el.classList.remove('minimized', 'maximized');
			syncVsmmWinMaxButton(w);
			const step = (i % 6) * 28;
			w.rect = { left: 16 + step, top: 14 + step, width: wDef, height: hDef };
			applyVsmmFloatingRect(w);
			focusVsmmFloatingWindow(w);
		});
	}
	renderVsmmWindowDock();
}

function syncVsmmWinMaxButton(win: NoteWindow) {
	if (!win?.maxBtn) return;
	win.maxBtn.innerHTML = win.maximized ? VSMM_WIN_ICON_RESTORE : VSMM_WIN_ICON_MAX;
	win.maxBtn.title = win.maximized ? '이전 크기로 복원' : '최대화';
	win.maxBtn.setAttribute('aria-label', win.maximized ? '이전 크기로 복원' : '최대화');
}

function applyVsmmFloatingRect(win: NoteWindow) {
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

export function clampVsmmFloatingWindows() {
	for (const win of state.vsmm.floatingWindows) {
		if (!win.maximized && !win.minimized) applyVsmmFloatingRect(win);
	}
}

export function setVsmmFloatingDirty(win: NoteWindow, dirty: boolean) {
	win.dirty = Boolean(dirty);
	if (win.dirtyEl) win.dirtyEl.hidden = !dirty;
	if (win.saveBtn) win.saveBtn.classList.toggle('dirty', Boolean(dirty));
	renderVsmmWindowDock();
}

export async function saveVsmmFloatingWindow(win: NoteWindow, silent = false) {
	if (!win || win.closed) return;
	clearTimeout(win.autoSaveTimer);
	win.autoSaveTimer = null;
	const note = win.note;
	if (!note) return;

	let payload;
	let savedRawContent = note.content;
	if (note.format === 'text') {
		savedRawContent = win.textarea ? win.textarea.value : note.content;
		payload = { id: note.id, content: savedRawContent, force: true };
	} else if (win.bn) {
		savedRawContent = win.bn.getSerializedContent();
		payload = { id: note.id, content: savedRawContent, force: true };
	} else {
		const md = win.textarea ? win.textarea.value : (note.markdown ?? note.content);
		payload = { id: note.id, markdown: md, force: true };
	}

	const task = api('/api/vsmm/note', { method: 'PUT', body: payload }).then(saved => {
		if (win.closed) return;
		win.note = { ...win.note, rev: saved.rev, mtimeMs: saved.mtimeMs, content: savedRawContent };
		setVsmmFloatingDirty(win, false);
		const dockedTab = getVsmmTabByNoteId(note.id);
		if (dockedTab && !dockedTab.dirty) {
			applyFreshNoteToTab(dockedTab, { ...dockedTab.note, rev: saved.rev, mtimeMs: saved.mtimeMs, content: savedRawContent });
		}
		if (!silent) toast(`“${note.name}” 저장 완료`);
	});
	win.savingPromise = task;
	try {
		await task;
	} finally {
		if (win.savingPromise === task) win.savingPromise = null;
	}
}

export function syncVsmmFloatingWindowAfterExternalSave(noteId: string, rev: string, mtimeMs: number, savedRawContent: string) {
	const win = state.vsmm.floatingWindows.find(w => w.note.id === noteId);
	if (!win || win.dirty) return;
	win.note = { ...win.note, rev, mtimeMs, content: savedRawContent };
	if (win.note.format === 'text') {
		if (win.textarea && win.textarea.value !== savedRawContent) win.textarea.value = savedRawContent;
	} else if (win.bn) {
		win.bn.loadNote({ id: win.note.id, name: win.note.name, extension: win.note.extension || '.vsmm', content: savedRawContent });
	}
}

export async function syncVsmmFloatingWindowAfterRename(oldId: string, newId: string) {
	const win = state.vsmm.floatingWindows.find(w => w.note.id === oldId);
	if (!win) return;
	try {
		const fresh = await api(`/api/vsmm/note?id=${encodeURIComponent(newId)}`);
		const formatChanged = fresh.format !== win.note.format;
		win.note = fresh;
		if (win.titleEl) win.titleEl.textContent = fresh.name;
		if (win.badgeEl) win.badgeEl.textContent = fresh.format === 'text' ? 'TXT' : 'MD';
		setVsmmFloatingDirty(win, false);
		if (formatChanged) {
			const rect = { ...win.rect };
			const maximized = win.maximized;
			const minimized = win.minimized;
			await closeVsmmFloatingWindow(win, { skipSave: true });
			const reopened = await openVsmmFloatingWindow(fresh.id, { rect, maximized });
			if (reopened && minimized) minimizeVsmmFloatingWindow(reopened);
		} else if (fresh.format === 'text') {
			if (win.textarea) win.textarea.value = fresh.content;
		} else if (win.bn) {
			win.bn.loadNote({ id: fresh.id, name: fresh.name, extension: fresh.extension || '.vsmm', content: fresh.content });
		}
		renderVsmmWindowDock();
	} catch { /* ignore */ }
}

export async function closeVsmmFloatingWindow(win: NoteWindow, { skipSave = false } = {}) {
	if (!win || win.closed) return;
	clearTimeout(win.autoSaveTimer);
	win.autoSaveTimer = null;
	if (!skipSave) {
		if (win.savingPromise) {
			await win.savingPromise.catch((): undefined => undefined);
		}
		if (win.dirty) {
			await saveVsmmFloatingWindow(win, true).catch((): undefined => undefined);
		}
	}
	win.closed = true;
	try { win.bn?.destroy(); } catch { /* ignore */ }
	win.bn = null;
	win.el?.remove();
	state.vsmm.floatingWindows = state.vsmm.floatingWindows.filter(w => w !== win);
	const nextTop = getTopVisibleVsmmWindow();
	if (nextTop) focusVsmmFloatingWindow(nextTop);
	updateVsmmWindowsLayerVisibility();
}

export function closeAllVsmmFloatingWindows() {
	for (const win of [...state.vsmm.floatingWindows]) {
		void closeVsmmFloatingWindow(win, { skipSave: true });
	}
}

export async function openVsmmFloatingWindow(noteId: string, opts: Record<string, any> = {}) {
	if (!noteId) return;
	const dockedTab = getVsmmTabByNoteId(noteId);
	if (dockedTab) {
		await closeVsmmTab(dockedTab.tabId);
	}
	const existing = state.vsmm.floatingWindows.find(w => w.note.id === noteId);
	if (existing) {
		restoreVsmmFloatingWindow(existing);
		return existing;
	}
	const note = await api(`/api/vsmm/note?id=${encodeURIComponent(noteId)}`);
	const layer = getVsmmWindowsLayer();
	const stage = getVsmmWindowsStage();
	if (!layer || !stage) return null;

	if (activeTab !== 'vsmm') switchTab('vsmm');
	layer.hidden = false;

	const areaW = Math.max(320, stage.clientWidth || 720);
	const areaH = Math.max(240, stage.clientHeight || 480);
	const idx = state.vsmm.floatingWindows.length;
	const defaultW = Math.min(540, Math.max(300, Math.round(areaW * 0.62)));
	const defaultH = Math.min(440, Math.max(240, Math.round(areaH * 0.72)));
	const cascadeOffset = (idx % 6) * 26;
	const rect = opts.rect ? { ...opts.rect } : {
		left: Math.max(12, Math.min(24 + cascadeOffset, areaW - defaultW - 12)),
		top: Math.max(12, Math.min(20 + cascadeOffset, areaH - defaultH - 12)),
		width: defaultW,
		height: defaultH
	};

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

	const titleEl = qs('.vsmm-float-title', el);
	const badgeEl = qs('.vsmm-float-badge', el);
	const dirtyEl = qs('.vsmm-float-dirty', el);
	const saveBtn = qs('.vsmm-fw-save', el);
	const linkBtn = qs('.vsmm-fw-link', el);
	const dockBtn = qs('.vsmm-fw-dock', el);
	const minBtn = qs('.vsmm-fw-min', el);
	const maxBtn = qs('.vsmm-fw-max', el);
	const closeBtn = qs('.vsmm-fw-close', el);
	const headerEl = qs('.vsmm-float-header', el);
	const bodyEl = qs('.vsmm-float-body', el);
	titleEl.textContent = note.name;

	const win = {
		winId: `vsmm-win-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
		note,
		dirty: false,
		closed: false,
		minimized: false,
		autoSaveTimer: null as any,
		savingPromise: null as any,
		bn: null as any,
		textarea: null as any,
		el,
		titleEl,
		badgeEl,
		dirtyEl,
		saveBtn,
		maxBtn,
		rect,
		maximized: Boolean(opts.maximized),
		zIndex: 1
	};

	const scheduleFloatAutoSave = () => {
		setVsmmFloatingDirty(win, true);
		clearTimeout(win.autoSaveTimer);
		win.autoSaveTimer = setTimeout(() => { void saveVsmmFloatingWindow(win, true); }, 600);
	};

	if (note.format === 'text' || !window.HtoolsBlockNote?.mount) {
		const ta = document.createElement('textarea');
		ta.className = 'code-textarea vsmm-float-textarea';
		ta.spellcheck = false;
		ta.placeholder = '여기에 내용을 작성하세요…';
		ta.value = note.format === 'text' ? note.content : (note.markdown ?? note.content);
		ta.addEventListener('input', scheduleFloatAutoSave);
		ta.addEventListener('keydown', e => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
				e.preventDefault();
				e.stopPropagation();
				void saveVsmmFloatingWindow(win, false);
			}
		});
		bodyEl.append(ta);
		win.textarea = ta;
	} else {
		const bnHost = document.createElement('div');
		bnHost.className = 'vsmm-blocknote-host';
		bodyEl.append(bnHost);
		win.bn = window.HtoolsBlockNote.mount(bnHost, {
			reminder: vsmmReminderActions(win, () => saveVsmmFloatingWindow(win, true)),
			onChange() {
				if (win.closed) return;
				scheduleFloatAutoSave();
			},
			onSave() {
				void saveVsmmFloatingWindow(win, false);
			},
			onPickNoteLink() {
				openNoteLinkPickerModal(win.bn);
			},
			onOpenNoteLink(uid: string) {
				for (const item of state.vsmm.noteById.values()) {
					if (item.uid === uid) {
						void openVsmmFloatingWindow(item.id);
						return;
					}
				}
				toast('연결된 메모를 찾을 수 없습니다.');
			},
			...vsmmImages,
			onOpenExternal(url: string) {
				window.open(url, '_blank', 'noopener,noreferrer');
			},
			onFocusRename() {
				beginVsmmInline('rename', win.note.id);
			}
		}, isLightThemeActive());
		win.bn.loadNote({
			id: note.id,
			name: note.name,
			extension: note.extension || '.vsmm',
			content: note.content
		});
	}

	el.addEventListener('pointerdown', () => focusVsmmFloatingWindow(win));

	linkBtn.addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		if (win.bn) openNoteLinkPickerModal(win.bn);
	});
	saveBtn.addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		void saveVsmmFloatingWindow(win, false);
	});
	dockBtn.addEventListener('click', async (e: MouseEvent) => {
		e.stopPropagation();
		const targetId = win.note.id;
		await closeVsmmFloatingWindow(win);
		await openVsmmNote(targetId);
	});
	minBtn.addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		minimizeVsmmFloatingWindow(win);
	});
	const toggleMax = () => {
		win.maximized = !win.maximized;
		el.classList.toggle('maximized', win.maximized);
		syncVsmmWinMaxButton(win);
		if (!win.maximized) applyVsmmFloatingRect(win);
	};
	maxBtn.addEventListener('click', (e: MouseEvent) => { e.stopPropagation(); toggleMax(); });
	headerEl.addEventListener('dblclick', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('button')) return;
		toggleMax();
	});
	headerEl.addEventListener('contextmenu', (e: MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();
		showContextMenu(e.clientX, e.clientY, [
			{ label: '메인 패널로 붙이기', onClick: async () => { const id = win.note.id; await closeVsmmFloatingWindow(win); await openVsmmNote(id); } },
			{ label: '오른쪽 분단으로 붙이기', onClick: (): any => void openVsmmNoteInSplit(win.note.id, 'right') },
			'divider',
			{ label: '최소화', onClick: () => minimizeVsmmFloatingWindow(win) },
			{ label: win.maximized ? '이전 크기로 복원' : '최대화', onClick: toggleMax },
			'divider',
			{ label: '닫기', onClick: (): any => void closeVsmmFloatingWindow(win) }
		]);
	});
	closeBtn.addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		void closeVsmmFloatingWindow(win);
	});

	// Drag within main panel bounds (dragging a maximized window restores it under cursor like Windows)
	let dragState: any = null;
	headerEl.addEventListener('pointerdown', (e: PointerEvent) => {
		if (e.button !== 0) return;
		if (e.target instanceof Element && e.target.closest('button')) return;
		e.preventDefault();
		focusVsmmFloatingWindow(win);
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
			el.classList.remove('maximized');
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

	// 8-direction Windows-style resize within main panel bounds
	qsa('.vsmm-float-resizer', el).forEach(handle => {
		let resizeState: any = null;
		const dir = handle.dataset.dir;
		handle.addEventListener('pointerdown', (e: PointerEvent) => {
			if (e.button !== 0 || win.maximized) return;
			e.preventDefault();
			e.stopPropagation();
			focusVsmmFloatingWindow(win);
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
			const pad = 4;
			const areaW = Math.max(300, stage.clientWidth || 640);
			const areaH = Math.max(220, stage.clientHeight || 440);
			const dx = e.clientX - resizeState.startX;
			const dy = e.clientY - resizeState.startY;
			let { origLeft: left, origTop: top, origW: width, origH: height } = resizeState;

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
			win.rect = { left, top, width, height };
			applyVsmmFloatingRect(win);
		});
		const endResize = (e: any) => {
			if (!resizeState || resizeState.pointerId !== e.pointerId) return;
			if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
			resizeState = null;
		};
		handle.addEventListener('pointerup', endResize);
		handle.addEventListener('pointercancel', endResize);
	});

	state.vsmm.floatingWindows.push(win);
	stage.append(el);
	if (win.maximized) el.classList.add('maximized');
	else applyVsmmFloatingRect(win);
	syncVsmmWinMaxButton(win);
	focusVsmmFloatingWindow(win);
	updateVsmmWindowsLayerVisibility();
	return win;
}
