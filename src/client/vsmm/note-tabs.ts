import { api } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { normalizeLines } from '../core/text.ts';
import { isLightThemeActive } from '../core/theme.ts';
import { activeTab } from '../layout/navigation.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { openConfirmModal, openModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import {
	closeVsmmFloatingWindow,
	openVsmmFloatingWindow,
	renderVsmmWindowDock,
	restoreVsmmFloatingWindow,
	setVsmmFloatingDirty,
	syncVsmmFloatingWindowAfterExternalSave,
	syncVsmmFloatingWindowAfterRename
} from './floating-windows.ts';
import { vsmmImages } from './images.ts';
import { vsmmReminderActions } from './reminders.ts';
import { beginVsmmInline, flushActiveVsmmBeforeRename, loadVsmmTree, renderVsmmTree } from './tree.ts';
import { renderVsmmWorkspace } from './workspace.ts';
import {
	addTabToPane,
	findPaneById,
	findPaneContainingTab,
	removeTabFromLayout,
	splitPaneWithTab
} from '../vssh/pane-layout.ts';
import type { PaneNode } from '../types.ts';

export function showVsmmNoteStage() {
	state.vsmm.converterOpen = false;
	qs('#vsmm-converter-stage').hidden = true;
	qs('#vsmm-note-stage').hidden = false;
}

export function openNoteLinkPickerModal(targetBn: any = null) {
	const notes = Array.from(state.vsmm.noteById.values());
	if (!notes.length) {
		toast('연결할 메모가 없습니다.');
		return;
	}
	const bnTarget = targetBn || getActiveVsmmTab()?.bn || null;
	openModal('노트 링크 삽입', (body: HTMLElement, close: () => void) => {
		body.innerHTML = `
			<div class="stack-gap">
				<input id="m-link-search" type="search" placeholder="연결할 메모 검색…" autocomplete="off">
				<div id="m-link-list" class="tree-list" style="max-height:280px;overflow-y:auto"></div>
			</div>`;
		const input = qs('#m-link-search', body);
		const list = qs('#m-link-list', body);
		const render = () => {
			const q = input.value.trim().toLowerCase();
			list.replaceChildren();
			for (const item of notes) {
				if (q && !item.name.toLowerCase().includes(q)) continue;
				const row = document.createElement('div');
				row.className = 'tree-row';
				row.innerHTML = `<span class="tree-icon">${item.format === 'text' ? SVG_ICONS.textNote : SVG_ICONS.note}</span><span class="tree-name"></span>`;
				qs('.tree-name', row).textContent = item.name;
				row.addEventListener('click', () => {
					close();
					bnTarget?.insertLink(`#vsmm-note/${item.uid}`, item.name);
				});
				list.append(row);
			}
		};
		input.addEventListener('input', render);
		render();
		setTimeout(() => input.focus(), 10);
	});
}

// ── VSMM Multi-Tab & Split-Pane Workbench (identical UX to VSsh) ─────────
export function getVsmmTabById(tabId: string) {
	return state.vsmm.tabs.find(t => t.tabId === tabId) || null;
}

export function getVsmmTabByNoteId(noteId: string) {
	return state.vsmm.tabs.find(t => t.note.id === noteId) || null;
}

function getActiveVsmmTab() {
	return getVsmmTabById(state.vsmm.activeTabId) || state.vsmm.tabs[0] || null;
}

export function syncVsmmActiveNoteRef() {
	const tab = getActiveVsmmTab();
	state.vsmm.activeNote = tab ? tab.note : null;
	if (!state.vsmm.inlineEdit) {
		renderVsmmTree();
	} else {
		qsa('#vsmm-tree .tree-row, #vsmm-favorites .tree-row').forEach(el => {
			el.classList.toggle('active', el.dataset.id === (state.vsmm.activeNote?.id || state.vsmm.selectedId));
		});
	}
}

function setVsmmTabDirty(tab: any, dirty: boolean) {
	if (!tab) return;
	tab.dirty = Boolean(dirty);
	if (tab.dirtyDotEl) tab.dirtyDotEl.hidden = !tab.dirty;
	if (tab.saveBtnEl) tab.saveBtnEl.classList.toggle('dirty', tab.dirty);
}

function createVsmmTabEditor(note: any) {
	const stageEl = document.createElement('div');
	stageEl.className = 'vsmm-pane-stage';

	const tab = {
		tabId: `vsmm-tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
		note,
		dirty: false,
		editCount: 0,
		closed: false,
		autoSaveTimer: null as any,
		savingPromise: null as any,
		bn: null as any,
		textarea: null as any,
		stageEl,
		dirtyDotEl: null as any,
		saveBtnEl: null as any
	};

	const scheduleAutoSave = () => {
		tab.editCount += 1;
		setVsmmTabDirty(tab, true);
		clearTimeout(tab.autoSaveTimer);
		tab.autoSaveTimer = setTimeout(() => { void saveVsmmTab(tab, true); }, 600);
	};

	if (note.format === 'text' || !window.HtoolsBlockNote?.mount) {
		const ta = document.createElement('textarea');
		ta.className = 'code-textarea';
		ta.spellcheck = false;
		ta.placeholder = '여기에 내용을 작성하세요…';
		ta.value = note.format === 'text' ? note.content : (note.markdown ?? note.content);
		ta.addEventListener('input', scheduleAutoSave);
		ta.addEventListener('keydown', e => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
				e.preventDefault();
				void saveVsmmTab(tab, false);
			}
		});
		stageEl.append(ta);
		tab.textarea = ta;
	} else {
		const bnHost = document.createElement('div');
		bnHost.className = 'vsmm-blocknote-host';
		stageEl.append(bnHost);
		tab.bn = window.HtoolsBlockNote.mount(bnHost, {
			reminder: vsmmReminderActions(tab, () => saveVsmmTab(tab, true)),
			onChange() {
				if (tab.closed) return;
				scheduleAutoSave();
			},
			onSave() {
				void saveVsmmTab(tab, false);
			},
			onPickNoteLink() {
				openNoteLinkPickerModal(tab.bn);
			},
			onOpenNoteLink(uid: string) {
				for (const item of state.vsmm.noteById.values()) {
					if (item.uid === uid) {
						void openVsmmNote(item.id);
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
				beginVsmmInline('rename', tab.note.id);
			}
		}, isLightThemeActive());
		tab.bn.loadNote({
			id: note.id,
			name: note.name,
			extension: note.extension || '.vsmm',
			content: note.content
		});
	}
	return tab;
}

export async function saveVsmmTab(tab: any, silent = false) {
	if (!tab || tab.closed) return;
	const task = saveVsmmTabInOrder(tab, tab.savingPromise, silent);
	tab.savingPromise = task;
	try {
		await task;
	} finally {
		if (tab.savingPromise === task) tab.savingPromise = null;
	}
}

/** 앞선 저장이 끝난 뒤에 저장한다. 요청이 겹치면 이전 내용이 새 내용을 덮어쓸 수 있다. */
async function saveVsmmTabInOrder(tab: any, previous: Promise<any> | null, silent: boolean) {
	const previousSaved = previous ? await previous.then(() => true, () => false) : false;
	if (tab.closed) return;
	clearTimeout(tab.autoSaveTimer);
	tab.autoSaveTimer = null;
	const note = tab.note;
	if (!note) return;
	if (previousSaved && !tab.dirty) {
		if (!silent) toast('서버 Blob에 저장했습니다.');
		return;
	}

	let payload;
	let savedRawContent = note.content;
	if (note.format === 'text') {
		savedRawContent = tab.textarea ? tab.textarea.value : note.content;
		payload = { id: note.id, content: savedRawContent, force: true };
	} else if (tab.bn) {
		savedRawContent = tab.bn.getSerializedContent();
		payload = { id: note.id, content: savedRawContent, force: true };
	} else {
		const md = tab.textarea ? tab.textarea.value : (note.markdown ?? note.content);
		payload = { id: note.id, markdown: md, force: true };
	}

	const { editCount } = tab;
	const saved = await api('/api/vsmm/note', { method: 'PUT', body: payload });
	if (tab.closed) return;
	tab.note = { ...tab.note, rev: saved.rev, mtimeMs: saved.mtimeMs, content: savedRawContent };
	setVsmmTabDirty(tab, tab.editCount !== editCount);
	state.vsmm.ignoredRevs.delete(note.id);
	if (state.vsmm.activeTabId === tab.tabId) state.vsmm.activeNote = tab.note;
	syncVsmmFloatingWindowAfterExternalSave(note.id, saved.rev, saved.mtimeMs, savedRawContent);
	if (!silent) toast('서버 Blob에 저장했습니다.');
}

async function saveCurrentVsmmNote(silent = false) {
	const tab = getActiveVsmmTab();
	if (tab) await saveVsmmTab(tab, silent);
}

/** 이 호출로 탭을 닫았으면 true를 돌려준다. 저장에 실패하면 내용을 잃지 않도록 탭을 남긴다. */
export async function closeVsmmTab(tabId: string, { skipSave = false } = {}) {
	const tab = getVsmmTabById(tabId);
	if (!tab || tab.closed) return false;
	clearTimeout(tab.autoSaveTimer);
	tab.autoSaveTimer = null;
	if (!skipSave) {
		try {
			await tab.savingPromise?.catch((): undefined => undefined);
			while (tab.dirty && !tab.closed) await saveVsmmTab(tab, true);
		} catch (err) {
			if (!tab.closed) toast(`“${tab.note.name}” 메모를 저장하지 못해 닫지 않았습니다. ${err.message}`);
			return false;
		}
		if (tab.closed) return false;
	}
	tab.closed = true;
	try { tab.bn?.destroy(); } catch { /* ignore */ }
	tab.bn = null;
	tab.stageEl?.remove();
	state.vsmm.tabs = state.vsmm.tabs.filter(t => t.tabId !== tabId);
	const res = removeTabFromLayout(state.vsmm.layout, tabId);
	state.vsmm.layout = res.root;
	state.vsmm.activePaneId = res.nextActivePaneId;
	state.vsmm.activeTabId = res.nextActiveTabId;
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
	return true;
}

export function closeAllVsmmTabs() {
	for (const tab of [...state.vsmm.tabs]) {
		void closeVsmmTab(tab.tabId, { skipSave: true });
	}
}

export function setActiveVsmmTab(tabId: string, paneId: string | null = null) {
	const pane = (paneId && findPaneById(state.vsmm.layout, paneId)) || findPaneContainingTab(state.vsmm.layout, tabId);
	if (!pane) return;
	pane.activeTabId = tabId;
	state.vsmm.activePaneId = pane.id;
	state.vsmm.activeTabId = tabId;
	const tab = getVsmmTabById(tabId);
	if (tab) state.vsmm.selectedId = tab.note.id;
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
}

export function splitVsmmTab(tabId: string, position = 'right') {
	const pane = findPaneContainingTab(state.vsmm.layout, tabId);
	if (!pane) return;
	if (pane.tabIds.length <= 1) {
		toast('같은 영역에 2개 이상의 메모 탭이 있어야 분할할 수 있습니다.');
		return;
	}
	const res = splitPaneWithTab(state.vsmm.layout, tabId, pane.id, position);
	if (!res.changed) return;
	state.vsmm.layout = res.root;
	state.vsmm.activePaneId = res.paneId;
	state.vsmm.activeTabId = tabId;
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
}

export function openVsmmTabContextMenu(tab: any, pane: PaneNode, x: number, y: number) {
	const canSplit = pane.tabIds.length > 1;
	const otherTabs = pane.tabIds.filter((id: string) => id !== tab.tabId);
	const items = [
		{ label: '창모드로 분리', onClick: (): any => void openVsmmFloatingWindow(tab.note.id) },
		'divider',
		{ label: '오른쪽으로 분할', disabled: !canSplit, onClick: () => splitVsmmTab(tab.tabId, 'right') },
		{ label: '아래로 분할', disabled: !canSplit, onClick: () => splitVsmmTab(tab.tabId, 'bottom') },
		'divider',
		{ label: '저장', shortcut: 'Ctrl+S', onClick: (): any => void saveVsmmTab(tab, false) },
		{ label: '새로 읽어오기', onClick: (): any => void reloadVsmmNote(tab.note.id) },
		'divider',
		{ label: '닫기', onClick: (): any => void closeVsmmTab(tab.tabId) },
		{ label: '다른 탭 모두 닫기', disabled: !otherTabs.length, onClick: () => { for (const id of otherTabs) void closeVsmmTab(id); } }
	];
	showContextMenu(x, y, items);
}

export async function openVsmmNote(id: string, { targetPaneId = null, splitPosition = null }: { targetPaneId?: string | null; splitPosition?: string | null } = {}) {
	if (!id) return;
	const existingWin = state.vsmm.floatingWindows.find(w => w.note.id === id);
	if (existingWin) {
		restoreVsmmFloatingWindow(existingWin);
		return;
	}
	showVsmmNoteStage();
	const existingTab = getVsmmTabByNoteId(id);
	if (existingTab) {
		if (splitPosition) {
			splitVsmmTab(existingTab.tabId, splitPosition);
		} else {
			setActiveVsmmTab(existingTab.tabId);
		}
		return;
	}

	const note = await api(`/api/vsmm/note?id=${encodeURIComponent(id)}`);
	const tab = createVsmmTabEditor(note);
	state.vsmm.tabs.push(tab);
	const paneTarget = targetPaneId || state.vsmm.activePaneId;
	const added = addTabToPane(state.vsmm.layout, paneTarget, tab.tabId);
	state.vsmm.layout = added.root;
	state.vsmm.activePaneId = added.paneId;
	state.vsmm.activeTabId = tab.tabId;
	state.vsmm.selectedId = note.id;
	state.vsmm.ignoredRevs.delete(note.id);

	if (splitPosition) {
		const hostPane = findPaneContainingTab(state.vsmm.layout, tab.tabId);
		if (hostPane && hostPane.tabIds.length > 1) {
			const sp = splitPaneWithTab(state.vsmm.layout, tab.tabId, hostPane.id, splitPosition);
			if (sp.changed) {
				state.vsmm.layout = sp.root;
				state.vsmm.activePaneId = sp.paneId;
			}
		}
	}
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
}

export async function openVsmmNoteInSplit(id: string, position = 'right') {
	// If currently floating, dock it into the requested split pane!
	const existingWin = state.vsmm.floatingWindows.find(w => w.note.id === id);
	if (existingWin && !await closeVsmmFloatingWindow(existingWin)) return;
	await openVsmmNote(id, { splitPosition: position });
}

export function applyFreshNoteToTab(tab: any, fresh: any) {
	if (!tab || tab.closed) return;
	tab.note = fresh;
	setVsmmTabDirty(tab, false);
	if (fresh.format === 'text') {
		if (tab.textarea) tab.textarea.value = fresh.content;
	} else if (tab.bn) {
		tab.bn.loadNote({ id: fresh.id, name: fresh.name, extension: fresh.extension || '.vsmm', content: fresh.content });
	}
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
}

export async function syncVsmmTabAfterRename(oldId: string, newId: string) {
	const tab = getVsmmTabByNoteId(oldId);
	if (!tab) return;
	try {
		const fresh = await api(`/api/vsmm/note?id=${encodeURIComponent(newId)}`);
		const formatChanged = fresh.format !== tab.note.format;
		if (formatChanged) {
			const pane = findPaneContainingTab(state.vsmm.layout, tab.tabId);
			const paneId = pane?.id || null;
			await closeVsmmTab(tab.tabId, { skipSave: true });
			await openVsmmNote(fresh.id, { targetPaneId: paneId });
		} else {
			applyFreshNoteToTab(tab, fresh);
		}
	} catch { /* ignore */ }
}

export async function reloadVsmmNote(id: string) {
	try {
		await loadVsmmTree();
		if (id) {
			const tab = getVsmmTabByNoteId(id);
			const floatWin = state.vsmm.floatingWindows.find(w => w.note.id === id);
			if (tab || floatWin) {
				const fresh = await api(`/api/vsmm/note?id=${encodeURIComponent(id)}`);
				if (tab) applyFreshNoteToTab(tab, fresh);
				if (floatWin) {
					floatWin.note = fresh;
					setVsmmFloatingDirty(floatWin, false);
					if (floatWin.titleEl) floatWin.titleEl.textContent = fresh.name;
					floatWin.el.setAttribute('aria-label', `${fresh.name} 메모 창`);
					if (floatWin.badgeEl) floatWin.badgeEl.textContent = fresh.format === 'text' ? 'TXT' : 'MD';
					if (fresh.format === 'text') {
						if (floatWin.textarea) floatWin.textarea.value = fresh.content;
					} else if (floatWin.bn) {
						floatWin.bn.loadNote({ id: fresh.id, name: fresh.name, extension: fresh.extension || '.vsmm', content: fresh.content });
					}
					renderVsmmWindowDock();
				}
			}
		}
		toast('서버에서 최신 메모를 새로 읽어왔습니다.');
	} catch (err) {
		toast(err.message);
	}
}

/**
 * Focus-in external change check: ONLY prompts when server revision actually changed
 * since last load/save AND normalized content differs from the current editor content.
 */
export async function checkVsmmExternalChangesOnFocus() {
	if (!state.auth.unlocked || activeTab !== 'vsmm' || state.vsmm.converterOpen || state.vsmm.inlineEdit) return;
	const tab = getActiveVsmmTab();
	if (!tab || state.vsmm.checkingExternal) return;
	if (!qs('#modal-backdrop').hidden) return;

	if (tab.savingPromise) {
		await tab.savingPromise.catch((): undefined => undefined);
	}
	const currentTab = getActiveVsmmTab();
	if (!currentTab || currentTab.tabId !== tab.tabId) return;
	const currentActive = currentTab.note;

	state.vsmm.checkingExternal = true;
	try {
		const latest = await api(`/api/vsmm/note?id=${encodeURIComponent(currentActive.id)}`);
		if (latest.rev === currentActive.rev) return;
		const currentText = currentActive.format === 'text'
			? (currentTab.textarea?.value ?? '')
			: (currentTab.bn ? currentTab.bn.getSerializedContent() : (currentTab.textarea?.value ?? ''));
		const latestText = (currentActive.format === 'text' || currentTab.bn)
			? latest.content
			: latest.markdown;
		if (normalizeLines(latestText) === normalizeLines(currentText)) {
			currentTab.note = { ...currentActive, rev: latest.rev, mtimeMs: latest.mtimeMs };
			state.vsmm.activeNote = currentTab.note;
			return;
		}
		if (state.vsmm.ignoredRevs.get(currentActive.id) === latest.rev) return;
		const shouldReload = await openConfirmModal({
			title: '메모 변경 감지',
			message: `“${currentActive.name}” 메모의 저장된 데이터가 현재 내용과 다릅니다. 저장된 최신 내용으로 새로 읽어올까요?`,
			confirmLabel: '새로 읽어오기',
			cancelLabel: '현재 내용 유지'
		});
		if (shouldReload) {
			applyFreshNoteToTab(currentTab, latest);
			await loadVsmmTree();
			toast('저장된 최신 메모를 새로 읽어왔습니다.');
		} else {
			state.vsmm.ignoredRevs.set(currentActive.id, latest.rev);
		}
	} catch {
		// Ignore passive focus check network failures
	} finally {
		state.vsmm.checkingExternal = false;
	}
}

export async function convertVsmmFormat(item: any) {
	const nextFormat = item.format === 'text' ? 'markdown' : 'text';
	try {
		await flushActiveVsmmBeforeRename(item.id);
		const renamed = await api('/api/vsmm/notes/rename', { method: 'POST', body: { id: item.id, format: nextFormat } });
		await loadVsmmTree();
		await syncVsmmTabAfterRename(item.id, renamed.id);
		await syncVsmmFloatingWindowAfterRename(item.id, renamed.id);
		toast(`${nextFormat === 'text' ? '텍스트(.txt)' : 'Markdown(.md)'} 형식으로 변환했습니다.`);
	} catch (err) {
		toast(err.message);
	}
}

export async function toggleVsmmFavorite(id: string, pinned: boolean) {
	await api('/api/vsmm/notes/favorite', { method: 'POST', body: { ids: [id], pinned } });
	await loadVsmmTree();
}

export async function deleteVsmmNote(item: any) {
	const ok = await openConfirmModal({
		title: '메모 삭제',
		message: `“${item.name}” 메모(하위 메모 포함)를 삭제할까요?`,
		confirmLabel: '삭제',
		danger: true
	});
	if (!ok) return;
	await api('/api/vsmm/notes/delete', { method: 'POST', body: { ids: [item.id], includeSubtree: true } });
	for (const win of [...state.vsmm.floatingWindows]) {
		if (win.note.id === item.id || win.note.id.startsWith(`${item.id}/`)) {
			void closeVsmmFloatingWindow(win, { skipSave: true });
		}
	}
	for (const tab of [...state.vsmm.tabs]) {
		if (tab.note.id === item.id || tab.note.id.startsWith(`${item.id}/`)) {
			void closeVsmmTab(tab.tabId, { skipSave: true });
		}
	}
	await loadVsmmTree();
	toast('메모를 삭제했습니다.');
}
