import { api } from '../core/api.ts';
import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { isLightThemeActive } from '../core/theme.ts';
import { activeTab, switchTab } from '../layout/navigation.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { toast } from '../ui/toast.ts';
import { createVsmmWindowElement, syncVsmmWinMaxButton } from './floating-window-element.ts';
import {
	applyVsmmFloatingRect,
	defaultVsmmWindowRect,
	getVsmmWindowsStage,
	wireVsmmWindowDrag,
	wireVsmmWindowResize
} from './floating-window-geometry.ts';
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
import type { NoteWindow, OpenNote } from '../types.ts';

// ── VSMM Windows-style MDI Memo Windows (bounded inside VSMM main panel) ─
function getVsmmWindowsLayer() {
	return qs('#vsmm-windows-layer');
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
	const task = saveVsmmFloatingWindowInOrder(win, win.savingPromise, silent);
	win.savingPromise = task;
	try {
		await task;
	} finally {
		if (win.savingPromise === task) win.savingPromise = null;
	}
}

/** 앞선 저장이 끝난 뒤에 저장한다. 요청이 겹치면 이전 내용이 새 내용을 덮어쓸 수 있다. */
async function saveVsmmFloatingWindowInOrder(win: NoteWindow, previous: Promise<any> | null, silent: boolean) {
	const previousSaved = previous ? await previous.then(() => true, () => false) : false;
	if (win.closed) return;
	clearTimeout(win.autoSaveTimer);
	win.autoSaveTimer = null;
	const note = win.note;
	if (!note) return;
	if (previousSaved && !win.dirty) {
		if (!silent) toast(`“${note.name}” 저장 완료`);
		return;
	}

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

	const { editCount } = win;
	const saved = await api('/api/vsmm/note', { method: 'PUT', body: payload });
	if (win.closed) return;
	win.note = { ...win.note, rev: saved.rev, mtimeMs: saved.mtimeMs, content: savedRawContent };
	setVsmmFloatingDirty(win, win.editCount !== editCount);
	const dockedTab = getVsmmTabByNoteId(note.id);
	if (dockedTab && !dockedTab.dirty) {
		applyFreshNoteToTab(dockedTab, { ...dockedTab.note, rev: saved.rev, mtimeMs: saved.mtimeMs, content: savedRawContent });
	}
	if (!silent) toast(`“${note.name}” 저장 완료`);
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
		win.el.setAttribute('aria-label', `${fresh.name} 메모 창`);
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

/** 이 호출로 창을 닫았으면 true를 돌려준다. 저장에 실패하면 내용을 잃지 않도록 창을 남긴다. */
export async function closeVsmmFloatingWindow(win: NoteWindow, { skipSave = false } = {}) {
	if (!win || win.closed) return false;
	clearTimeout(win.autoSaveTimer);
	win.autoSaveTimer = null;
	if (!skipSave) {
		try {
			await win.savingPromise?.catch((): undefined => undefined);
			while (win.dirty && !win.closed) await saveVsmmFloatingWindow(win, true);
		} catch (err) {
			if (!win.closed) toast(`“${win.note.name}” 메모를 저장하지 못해 닫지 않았습니다. ${err.message}`);
			return false;
		}
		if (win.closed) return false;
	}
	win.closed = true;
	try { win.bn?.destroy(); } catch { /* ignore */ }
	win.bn = null;
	win.el?.remove();
	state.vsmm.floatingWindows = state.vsmm.floatingWindows.filter(w => w !== win);
	const nextTop = getTopVisibleVsmmWindow();
	if (nextTop) focusVsmmFloatingWindow(nextTop);
	updateVsmmWindowsLayerVisibility();
	return true;
}

export function closeAllVsmmFloatingWindows() {
	for (const win of [...state.vsmm.floatingWindows]) {
		void closeVsmmFloatingWindow(win, { skipSave: true });
	}
}

/** 메모 창의 상태. 창 목록에 넣거나 화면에 붙이지는 않는다. */
function createVsmmWindowState(note: OpenNote, el: HTMLElement, rect: any, maximized: boolean): NoteWindow {
	return {
		winId: `vsmm-win-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
		note,
		dirty: false,
		editCount: 0,
		closed: false,
		minimized: false,
		autoSaveTimer: null,
		savingPromise: null,
		bn: null,
		textarea: null,
		el,
		titleEl: qs('.vsmm-float-title', el),
		badgeEl: qs('.vsmm-float-badge', el),
		dirtyEl: qs('.vsmm-float-dirty', el),
		saveBtn: qs('.vsmm-fw-save', el),
		maxBtn: qs('.vsmm-fw-max', el),
		rect,
		maximized,
		zIndex: 1
	};
}

function scheduleVsmmFloatingAutoSave(win: NoteWindow) {
	win.editCount += 1;
	setVsmmFloatingDirty(win, true);
	clearTimeout(win.autoSaveTimer);
	win.autoSaveTimer = setTimeout(() => { void saveVsmmFloatingWindow(win, true); }, 600);
}

function mountTextEditor(win: NoteWindow, bodyEl: HTMLElement) {
	const note = win.note;
	const ta = document.createElement('textarea');
	ta.className = 'code-textarea vsmm-float-textarea';
	ta.spellcheck = false;
	ta.placeholder = '여기에 내용을 작성하세요…';
	ta.value = note.format === 'text' ? note.content : (note.markdown ?? note.content);
	ta.addEventListener('input', () => scheduleVsmmFloatingAutoSave(win));
	ta.addEventListener('keydown', e => {
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
			e.preventDefault();
			e.stopPropagation();
			void saveVsmmFloatingWindow(win, false);
		}
	});
	bodyEl.append(ta);
	win.textarea = ta;
}

function mountBlockEditor(win: NoteWindow, bodyEl: HTMLElement) {
	const note = win.note;
	const bnHost = document.createElement('div');
	bnHost.className = 'vsmm-blocknote-host';
	bodyEl.append(bnHost);
	win.bn = window.HtoolsBlockNote.mount(bnHost, {
		reminder: vsmmReminderActions(win, () => saveVsmmFloatingWindow(win, true)),
		onChange() {
			if (win.closed) return;
			scheduleVsmmFloatingAutoSave(win);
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

function toggleVsmmWindowMaximized(win: NoteWindow) {
	win.maximized = !win.maximized;
	win.el.classList.toggle('maximized', win.maximized);
	syncVsmmWinMaxButton(win);
	if (!win.maximized) applyVsmmFloatingRect(win);
}

function openVsmmWindowMenu(win: NoteWindow, x: number, y: number) {
	showContextMenu(x, y, [
		{ label: '메인 패널로 붙이기', onClick: async () => { const id = win.note.id; if (await closeVsmmFloatingWindow(win)) await openVsmmNote(id); } },
		{ label: '오른쪽 분단으로 붙이기', onClick: (): any => void openVsmmNoteInSplit(win.note.id, 'right') },
		'divider',
		{ label: '최소화', onClick: () => minimizeVsmmFloatingWindow(win) },
		{ label: win.maximized ? '이전 크기로 복원' : '최대화', onClick: () => toggleVsmmWindowMaximized(win) },
		'divider',
		{ label: '닫기', onClick: (): any => void closeVsmmFloatingWindow(win) }
	]);
}

/** 머리글의 버튼, 더블클릭, 우클릭 메뉴를 연결한다. */
function wireVsmmWindowHeader(win: NoteWindow, headerEl: HTMLElement) {
	const linkBtn = qs('.vsmm-fw-link', win.el);
	const dockBtn = qs('.vsmm-fw-dock', win.el);
	const minBtn = qs('.vsmm-fw-min', win.el);
	const closeBtn = qs('.vsmm-fw-close', win.el);

	linkBtn.addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		if (win.bn) openNoteLinkPickerModal(win.bn);
	});
	win.saveBtn.addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		void saveVsmmFloatingWindow(win, false);
	});
	dockBtn.addEventListener('click', async (e: MouseEvent) => {
		e.stopPropagation();
		const targetId = win.note.id;
		if (await closeVsmmFloatingWindow(win)) await openVsmmNote(targetId);
	});
	minBtn.addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		minimizeVsmmFloatingWindow(win);
	});
	win.maxBtn.addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		toggleVsmmWindowMaximized(win);
	});
	headerEl.addEventListener('dblclick', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('button')) return;
		toggleVsmmWindowMaximized(win);
	});
	headerEl.addEventListener('contextmenu', (e: MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();
		openVsmmWindowMenu(win, e.clientX, e.clientY);
	});
	closeBtn.addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		void closeVsmmFloatingWindow(win);
	});
}

/** 여는 중인 메모 창. 같은 메모를 연달아 열어도 창을 하나만 만든다. */
const openingWindows = new Map<string, Promise<NoteWindow | null>>();

export async function openVsmmFloatingWindow(noteId: string, opts: Record<string, any> = {}) {
	if (!noteId) return;
	let opening = openingWindows.get(noteId);
	if (!opening) {
		opening = loadVsmmFloatingWindow(noteId, opts).finally(() => openingWindows.delete(noteId));
		openingWindows.set(noteId, opening);
	}
	return opening;
}

async function loadVsmmFloatingWindow(noteId: string, opts: Record<string, any>) {
	const dockedTab = getVsmmTabByNoteId(noteId);
	if (dockedTab && !await closeVsmmTab(dockedTab.tabId)) return null;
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

	const rect = opts.rect ? { ...opts.rect } : defaultVsmmWindowRect(stage, state.vsmm.floatingWindows.length);
	const win = createVsmmWindowState(note, createVsmmWindowElement(note), rect, Boolean(opts.maximized));
	const headerEl = qs('.vsmm-float-header', win.el);
	const bodyEl = qs('.vsmm-float-body', win.el);
	if (note.format === 'text' || !window.HtoolsBlockNote?.mount) mountTextEditor(win, bodyEl);
	else mountBlockEditor(win, bodyEl);

	win.el.addEventListener('pointerdown', () => focusVsmmFloatingWindow(win));
	wireVsmmWindowHeader(win, headerEl);
	wireVsmmWindowDrag(win, headerEl, stage, focusVsmmFloatingWindow);
	wireVsmmWindowResize(win, stage, focusVsmmFloatingWindow);

	state.vsmm.floatingWindows.push(win);
	stage.append(win.el);
	if (win.maximized) win.el.classList.add('maximized');
	else applyVsmmFloatingRect(win);
	syncVsmmWinMaxButton(win);
	focusVsmmFloatingWindow(win);
	updateVsmmWindowsLayerVisibility();
	return win;
}
