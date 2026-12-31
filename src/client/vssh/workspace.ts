import { api } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { params } from '../core/env.ts';
import { state } from '../core/state.ts';
import { getCurrentSftpPath, loadSftpDir, setSftpPanelVisible } from '../sftp/remote-explorer.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { openThreeWayModal } from '../ui/modal.ts';
import {
	disableBroadcastForAllTabs,
	disableBroadcastForTab,
	enableBroadcastForAllTabs,
	enableBroadcastForTab,
	handleShiftClickBroadcastTab
} from './broadcast.ts';
import { bridgeApi } from './local-bridge.ts';
import {
	computeDropZone,
	findPaneById,
	findPaneContainingTab,
	getAllPanes,
	getTopRightPane,
	removeTabFromLayout,
	reorderOrMoveTab,
	splitPaneWithTab
} from '../layout/pane-layout.ts';
import { createRemoteFileStageElement, saveRemoteFileTab } from './remote-file.ts';
import { persistVsshSessionState } from './session-state.ts';
import {
	fitActiveSshTerminal,
	getAllSshTerminalTabIds,
	getVsshTabById,
	openSshSocketForTab,
	syncSshTabStatusBar
} from './terminal.ts';
import { ghostty } from './terminal-engine.ts';
import { pasteDroppedFilesIntoTerminalTab } from './terminal-paste.ts';
import { getTerminalTheme } from './terminal-theme.ts';
import type { PaneNode, SplitNode } from '../types.ts';

export function focusVsshPane(paneId: string | null) {
	const pane = findPaneById(state.vssh.layout, paneId);
	if (!pane) return;
	const prevTab = getVsshTabById(state.vssh.activeTabId);
	state.vssh.activePaneId = pane.id;
	state.vssh.activeTabId = pane.activeTabId;
	const nextTab = getVsshTabById(pane.activeTabId);

	qsa('.vssh-pane', qs('#vssh-panes-root')).forEach(el => {
		el.classList.toggle('focused', el.dataset.paneId === pane.id);
	});
	const mobileKeys = qs('#vssh-mobile-keys');
	if (mobileKeys) mobileKeys.hidden = !nextTab || nextTab.kind !== 'ssh';

	if (nextTab && state.vssh.sftpVisible) {
		qs('#sftp-session-label').textContent = `— ${nextTab.sessionTitle || nextTab.title}`;
		if (!prevTab || prevTab.sessionId !== nextTab.sessionId) {
			void loadSftpDir(getCurrentSftpPath(nextTab.sessionId));
		}
	}
	persistVsshSessionState();
}

function mountActiveTabInPaneElement(pane: PaneNode, paneEl: HTMLElement) {
	const body = qs(':scope > .vssh-pane-body', paneEl);
	if (!body) return;
	const dropLayer = qs(':scope > .vssh-drop-layer', body);
	const tab = getVsshTabById(pane.activeTabId);

	for (const child of Array.from<Element>(body.children)) {
		if (child !== dropLayer) child.remove();
	}
	paneEl.classList.toggle('broadcast-pane', Boolean(tab && tab.kind === 'ssh' && state.vssh.broadcastTabIds.has(tab.tabId)));
	if (!tab) return;

	if (tab.kind === 'file') {
		const stage = tab.fileStageEl || createRemoteFileStageElement(tab);
		body.insertBefore(stage, dropLayer);
	} else {
		body.insertBefore(tab.stageEl, dropLayer);
		syncSshTabStatusBar(tab);
		if (!tab.opened) {
			tab.term.open(tab.container);
			tab.term.loadAddon(tab.terminalImeAddon);
			if (!ghostty && params.get('imeDebug') === '1') {
				void import('./ime-debug.ts').then(({ showImeEvents }) => showImeEvents(tab.term, tab.container));
			}
			tab.opened = true;
			for (const chunk of tab.pendingOutput ?? []) tab.term.write(chunk);
			tab.pendingOutput = undefined;
		}
		const theme = getTerminalTheme();
		tab.term.options.theme = theme;
		tab.container.style.background = theme.background;
	}
}

export function activateSshTab(tabId: string, preferredPaneId: string | null = null) {
	const prev = getVsshTabById(state.vssh.activeTabId);
	if (!tabId) {
		state.vssh.activeTabId = null;
		state.vssh.activePaneId = null;
		renderVsshWorkspace();
		setSftpPanelVisible(false);
		return;
	}

	const pane = (preferredPaneId && findPaneById(state.vssh.layout, preferredPaneId))
		|| findPaneContainingTab(state.vssh.layout, tabId);
	if (!pane) return;

	const changedPaneTab = pane.activeTabId !== tabId;
	pane.activeTabId = tabId;
	state.vssh.activePaneId = pane.id;
	state.vssh.activeTabId = tabId;

	const paneEl = qs(`.vssh-pane[data-pane-id="${CSS.escape(pane.id)}"]`, qs('#vssh-panes-root'));
	if (!paneEl) {
		renderVsshWorkspace();
	} else {
		if (changedPaneTab || !qs(':scope > .vssh-pane-body > .vssh-terminal-stage, :scope > .vssh-pane-body > .vssh-file-stage', paneEl)) {
			mountActiveTabInPaneElement(pane, paneEl);
		}
		updateVsshPaneTabBars();
	}

	const tab = getVsshTabById(tabId);
	const mobileKeys = qs('#vssh-mobile-keys');
	if (mobileKeys) mobileKeys.hidden = !tab || tab.kind !== 'ssh';

	if (tab?.kind === 'file') {
		requestAnimationFrame(() => tab.fileTextareaEl?.focus());
	} else if (tab?.kind === 'ssh') {
		requestAnimationFrame(() => {
			try { tab.fitAddon?.fit(); } catch { /* ignore */ }
			tab.term?.focus();
		});
	}

	if (tab && state.vssh.sftpVisible) {
		qs('#sftp-session-label').textContent = `— ${tab.sessionTitle || tab.title}`;
		if (!prev || prev.sessionId !== tab.sessionId) {
			void loadSftpDir(getCurrentSftpPath(tab.sessionId));
		}
	}
	persistVsshSessionState();
}

async function closeSshTab(tabId: string) {
	const idx = state.vssh.tabs.findIndex(t => t.tabId === tabId);
	if (idx === -1) return;
	const tab = state.vssh.tabs[idx];

	if (tab.kind === 'file') {
		if (tab.fileTextareaEl) {
			tab.content = tab.fileTextareaEl.value;
			tab.dirty = tab.content !== tab.savedContent;
		}
		if (tab.dirty) {
			const savePromptMessage = tab.isLocalHost
				? `“${tab.title}” 파일의 수정 내용을 로컬 PC(${tab.remotePath})에 저장할까요?`
				: `“${tab.title}” 파일의 수정 내용을 원격 서버(${tab.remotePath})에 업로드하여 저장할까요?`;
			const choice = await openThreeWayModal({
				title: '변경 내용 저장',
				message: savePromptMessage,
				primaryLabel: '저장 후 닫기',
				secondaryLabel: '저장 안 함',
				cancelLabel: '취소'
			});
			if (choice === 'cancel') return;
			if (choice === 'primary') {
				const ok = await saveRemoteFileTab(tab);
				if (!ok) return;
			}
		}
	}

	const currentIdx = state.vssh.tabs.findIndex(t => t.tabId === tabId);
	if (currentIdx === -1) return;
	state.vssh.tabs.splice(currentIdx, 1);
	state.vssh.broadcastTabIds.delete(tabId);
	if (tab.kind === 'ssh') {
		try {
			if (tab.ws?.readyState === 1) {
				tab.ws.send(JSON.stringify({ type: 'close' }));
			}
			tab.ws?.close();
		} catch { /* ignore */ }
		if (tab.isLocalWsl && state.localBridge.token) {
			void bridgeApi('/api/wsl/close', { method: 'POST', body: { terminalId: tabId } }).catch((): undefined => undefined);
		} else if (tab.useLocalBridge && state.localBridge.token) {
			void bridgeApi('/api/ssh/close', { method: 'POST', body: { terminalId: tabId } }).catch((): undefined => undefined);
		} else if (!tab.isLocalWsl && !tab.useLocalBridge) {
			void api(`/api/vssh/terminals/${encodeURIComponent(tabId)}`, { method: 'DELETE' }).catch((): undefined => undefined);
		}
		try { tab.term?.dispose(); } catch { /* ignore */ }
	}
	const removed = removeTabFromLayout(state.vssh.layout, tabId);
	state.vssh.layout = removed.root;
	state.vssh.activePaneId = removed.nextActivePaneId;
	state.vssh.activeTabId = removed.nextActiveTabId;
	renderVsshWorkspace();
	if (removed.nextActiveTabId) {
		activateSshTab(removed.nextActiveTabId, removed.nextActivePaneId);
	} else {
		setSftpPanelVisible(false);
	}
	persistVsshSessionState();
}

function buildSshTabContextMenuItems(tab: any, pane: PaneNode) {
	if (tab.kind === 'file') {
		const items: any[] = [
			{ label: tab.isLocalHost ? '로컬 PC에 저장' : '서버에 저장', shortcut: 'Ctrl+S', onClick: (): any => void saveRemoteFileTab(tab) }
		];
		if (pane.tabIds.length > 1) {
			items.push(
				'divider',
				{ label: '오른쪽으로 분할', onClick: () => splitVsshPaneWithTab(tab.tabId, pane.id, 'right') },
				{ label: '아래로 분할', onClick: () => splitVsshPaneWithTab(tab.tabId, pane.id, 'bottom') }
			);
		}
		items.push('divider', { label: '닫기', onClick: (): any => void closeSshTab(tab.tabId) });
		return items;
	}

	const sshIds = getAllSshTerminalTabIds();
	const isBroadcast = state.vssh.broadcastTabIds.has(tab.tabId);
	const allBroadcast = sshIds.length > 0 && sshIds.every(id => state.vssh.broadcastTabIds.has(id));
	const anyBroadcast = state.vssh.broadcastTabIds.size > 0;

	const items: any[] = [
		{ label: '현재 탭 활성화', shortcut: 'Shift+클릭', disabled: isBroadcast, onClick: () => enableBroadcastForTab(tab.tabId) },
		{ label: '현재 탭 비활성화', shortcut: 'Shift+클릭', disabled: !isBroadcast, onClick: () => disableBroadcastForTab(tab.tabId) },
		'divider',
		{ label: '전체 활성화', disabled: allBroadcast, onClick: () => enableBroadcastForAllTabs() },
		{ label: '전체 비활성화', disabled: !anyBroadcast, onClick: () => disableBroadcastForAllTabs() }
	];
	if (pane.tabIds.length > 1) {
		items.push(
			'divider',
			{ label: '오른쪽으로 분할', onClick: () => splitVsshPaneWithTab(tab.tabId, pane.id, 'right') },
			{ label: '아래로 분할', onClick: () => splitVsshPaneWithTab(tab.tabId, pane.id, 'bottom') }
		);
	}
	items.push(
		'divider',
		{ label: '다시 연결', onClick: () => openSshSocketForTab(tab, { reconnect: true }) },
		'divider',
		{ label: '닫기', onClick: (): any => void closeSshTab(tab.tabId) }
	);
	return items;
}

function buildSshTabStripContextMenuItems(pane: PaneNode) {
	const sshIds = getAllSshTerminalTabIds();
	const activeTab = getVsshTabById(pane.activeTabId);
	const allBroadcast = sshIds.length > 0 && sshIds.every(id => state.vssh.broadcastTabIds.has(id));
	const anyBroadcast = state.vssh.broadcastTabIds.size > 0;
	const items: any[] = [];
	if (activeTab?.kind === 'ssh') {
		const isBroadcast = state.vssh.broadcastTabIds.has(activeTab.tabId);
		items.push(
			{ label: '현재 탭 활성화', shortcut: 'Shift+클릭', disabled: isBroadcast, onClick: () => enableBroadcastForTab(activeTab.tabId) },
			{ label: '현재 탭 비활성화', shortcut: 'Shift+클릭', disabled: !isBroadcast, onClick: () => disableBroadcastForTab(activeTab.tabId) },
			'divider'
		);
	}
	items.push(
		{ label: '전체 활성화', disabled: !sshIds.length || allBroadcast, onClick: () => enableBroadcastForAllTabs() },
		{ label: '전체 비활성화', disabled: !anyBroadcast, onClick: () => disableBroadcastForAllTabs() }
	);
	return items;
}

function clearVsshTabDragIndicators() {
	const root = qs('#vssh-panes-root');
	if (!root) return;
	qsa('.term-tab.drop-before, .term-tab.drop-after', root).forEach(el => {
		el.classList.remove('drop-before', 'drop-after');
	});
	qsa('.tab-strip.drop-end', root).forEach(el => el.classList.remove('drop-end'));
	qsa('.vssh-drop-preview', root).forEach(el => { el.hidden = true; el.removeAttribute('data-zone'); });
}

function reorderOrMoveVsshTab(tabId: string, targetPaneId: string | null, targetIndex: number) {
	const res = reorderOrMoveTab(state.vssh.layout, tabId, targetPaneId, targetIndex);
	if (!res.changed) return;
	state.vssh.layout = res.root;
	state.vssh.activePaneId = res.paneId;
	state.vssh.activeTabId = tabId;
	renderVsshWorkspace();
	activateSshTab(tabId, res.paneId);
}

function splitVsshPaneWithTab(tabId: string, targetPaneId: string | null, position: string) {
	const res = splitPaneWithTab(state.vssh.layout, tabId, targetPaneId, position);
	if (!res.changed) return;
	state.vssh.layout = res.root;
	state.vssh.activePaneId = res.paneId;
	state.vssh.activeTabId = tabId;
	renderVsshWorkspace();
	activateSshTab(tabId, res.paneId);
}

const DROP_ZONE_LABELS = {
	left: '왼쪽으로 분할',
	right: '오른쪽으로 분할',
	top: '위로 분할',
	bottom: '아래로 분할',
	center: '이 영역으로 이동'
};

function populatePaneTabStrip(pane: PaneNode, paneEl: HTMLElement, topRightPaneId: string | null) {
	const strip = qs(':scope > .vssh-pane-tabs-bar > .tab-strip', paneEl);
	const actions = qs(':scope > .vssh-pane-tabs-bar > .editor-tab-actions', paneEl);
	if (!strip || !actions) return;

	strip.replaceChildren();
	for (const tabId of pane.tabIds) {
		const tab = getVsshTabById(tabId);
		if (!tab) continue;
		const isActive = tab.tabId === pane.activeTabId;
		const isBroadcast = tab.kind === 'ssh' && state.vssh.broadcastTabIds.has(tab.tabId);

		const el = document.createElement('div');
		el.className = 'term-tab' + (isActive ? ' active' : '') + (isBroadcast ? ' broadcast-active' : '');
		el.dataset.tabId = tab.tabId;
		el.draggable = true;
		el.title = tab.kind === 'ssh'
			? (isBroadcast ? `${tab.title} — 동시 입력 활성화됨 (Shift+클릭으로 해제, 드래그하여 순서 변경/분할)` : `${tab.title} (Shift+클릭으로 동시 입력 활성화, 드래그하여 순서 변경/분할)`)
			: `${tab.title} (드래그하여 순서 변경/분할)`;

		if (isBroadcast) {
			const dot = document.createElement('span');
			dot.className = 'broadcast-dot';
			el.append(dot);
		}
		const iconEl = document.createElement('span');
		iconEl.className = 'tree-icon';
		iconEl.innerHTML = tab.kind === 'file' ? SVG_ICONS.file : SVG_ICONS.terminal;
		const label = document.createElement('span');
		label.textContent = tab.title;
		el.append(iconEl, label);
		if (tab.kind === 'file' && tab.dirty) {
			const dot = document.createElement('span');
			dot.className = 'tab-dirty';
			dot.textContent = '●';
			el.append(dot);
		}
		const closeBtn = document.createElement('button');
		closeBtn.type = 'button';
		closeBtn.className = 'close-x';
		closeBtn.textContent = '×';
		closeBtn.addEventListener('click', e => { e.stopPropagation(); void closeSshTab(tab.tabId); });
		el.append(closeBtn);

		el.addEventListener('mousedown', e => {
			if (e.shiftKey) e.preventDefault();
		});
		el.addEventListener('click', e => {
			if (e.shiftKey && tab.kind === 'ssh') {
				e.preventDefault();
				e.stopPropagation();
				handleShiftClickBroadcastTab(tab.tabId, pane.id);
				return;
			}
			activateSshTab(tab.tabId, pane.id);
		});
		el.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			showContextMenu(e.clientX, e.clientY, buildSshTabContextMenuItems(tab, pane));
		});
		el.addEventListener('dragstart', e => {
			state.vssh.draggingTabId = tab.tabId;
			el.classList.add('dragging');
			qs('#vssh-panes-root')?.classList.add('tab-dragging');
			if (e.dataTransfer) {
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('application/x-vssh-tab', tab.tabId);
				e.dataTransfer.setData('text/plain', tab.title);
			}
		});
		el.addEventListener('dragend', () => {
			state.vssh.draggingTabId = null;
			el.classList.remove('dragging');
			qs('#vssh-panes-root')?.classList.remove('tab-dragging');
			clearVsshTabDragIndicators();
		});
		el.addEventListener('dragover', e => {
			const draggedId = state.vssh.draggingTabId;
			if (!draggedId) return;
			e.preventDefault();
			e.stopPropagation();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
			clearVsshTabDragIndicators();
			if (draggedId === tab.tabId) return;
			const rect = el.getBoundingClientRect();
			const before = (e.clientX - rect.left) < rect.width / 2;
			el.classList.add(before ? 'drop-before' : 'drop-after');
		});
		el.addEventListener('drop', e => {
			const draggedId = state.vssh.draggingTabId;
			if (!draggedId) return;
			e.preventDefault();
			e.stopPropagation();
			const rect = el.getBoundingClientRect();
			const before = (e.clientX - rect.left) < rect.width / 2;
			const idx = pane.tabIds.indexOf(tab.tabId) + (before ? 0 : 1);
			state.vssh.draggingTabId = null;
			qs('#vssh-panes-root')?.classList.remove('tab-dragging');
			clearVsshTabDragIndicators();
			reorderOrMoveVsshTab(draggedId, pane.id, idx);
		});
		strip.append(el);
	}

	// Update pane focused & broadcast frame states
	const activeTab = getVsshTabById(pane.activeTabId);
	paneEl.classList.toggle('focused', pane.id === state.vssh.activePaneId);
	paneEl.classList.toggle('broadcast-pane', Boolean(activeTab && activeTab.kind === 'ssh' && state.vssh.broadcastTabIds.has(activeTab.tabId)));

	// Broadcast count pill on the top-rightmost pane
	const existingBadge = qs('.broadcast-badge', actions);
	existingBadge?.remove();
	if (pane.id === topRightPaneId) {
		if (state.vssh.broadcastTabIds.size > 0) {
			const badge = document.createElement('button');
			badge.type = 'button';
			badge.className = 'broadcast-badge';
			badge.title = '동시 입력 활성화됨 — 클릭하여 전체 비활성화';
			badge.innerHTML = `<span class="broadcast-dot"></span><span>동시 입력 ${state.vssh.broadcastTabIds.size}</span>`;
			badge.addEventListener('click', e => {
				e.stopPropagation();
				disableBroadcastForAllTabs();
			});
			actions.prepend(badge);
		}
	}
}

export function updateVsshPaneTabBars() {
	const panes = getAllPanes(state.vssh.layout);
	const topRight = getTopRightPane(state.vssh.layout);
	const root = qs('#vssh-panes-root');
	for (const pane of panes) {
		const paneEl = qs(`.vssh-pane[data-pane-id="${CSS.escape(pane.id)}"]`, root);
		if (paneEl) populatePaneTabStrip(pane, paneEl, topRight?.id || null);
	}
}

function renderSshTabs() {
	updateVsshPaneTabBars();
}

function attachPaneSplitter(splitterEl: HTMLElement, splitNode: SplitNode, containerEl: HTMLElement, slotA: HTMLElement, slotB: HTMLElement) {
	const isHorizontal = splitNode.direction === 'horizontal';
	let pointerId: any = null;

	splitterEl.addEventListener('pointerdown', (e: PointerEvent) => {
		if (e.button !== 0) return;
		e.preventDefault();
		pointerId = e.pointerId;
		splitterEl.classList.add('dragging');
		splitterEl.setPointerCapture(pointerId);
	});
	splitterEl.addEventListener('pointermove', (e: PointerEvent) => {
		if (pointerId !== e.pointerId) return;
		const rect = containerEl.getBoundingClientRect();
		const total = isHorizontal ? rect.width : rect.height;
		if (total <= 0) return;
		const offset = isHorizontal ? (e.clientX - rect.left) : (e.clientY - rect.top);
		const pctA = Math.max(15, Math.min(85, (offset / total) * 100));
		const pctB = 100 - pctA;
		splitNode.sizes = [pctA, pctB];
		slotA.style.flex = `${pctA} 1 0`;
		slotB.style.flex = `${pctB} 1 0`;
		fitActiveSshTerminal();
	});
	const done = (e: any) => {
		if (pointerId !== e.pointerId) return;
		pointerId = null;
		splitterEl.classList.remove('dragging');
		if (splitterEl.hasPointerCapture(e.pointerId)) splitterEl.releasePointerCapture(e.pointerId);
		persistVsshSessionState();
		fitActiveSshTerminal();
	};
	splitterEl.addEventListener('pointerup', done);
	splitterEl.addEventListener('pointercancel', done);
	splitterEl.addEventListener('dblclick', () => {
		splitNode.sizes = [50, 50];
		slotA.style.flex = '50 1 0';
		slotB.style.flex = '50 1 0';
		persistVsshSessionState();
		fitActiveSshTerminal();
	});
}

function renderVsshPaneElement(pane: PaneNode, topRightPaneId: string | null) {
	const paneEl = document.createElement('div');
	paneEl.className = 'vssh-pane';
	paneEl.dataset.paneId = pane.id;

	const header = document.createElement('div');
	header.className = 'vssh-pane-tabs-bar';
	const strip = document.createElement('div');
	strip.className = 'tab-strip';
	strip.dataset.paneTabs = pane.id;
	strip.addEventListener('contextmenu', e => {
		if (e.target instanceof Element && e.target.closest('.term-tab')) return;
		e.preventDefault();
		e.stopPropagation();
		showContextMenu(e.clientX, e.clientY, buildSshTabStripContextMenuItems(pane));
	});
	strip.addEventListener('dragover', e => {
		if (!state.vssh.draggingTabId) return;
		if (e.target instanceof Element && e.target.closest('.term-tab')) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		clearVsshTabDragIndicators();
		strip.classList.add('drop-end');
	});
	strip.addEventListener('drop', e => {
		const draggedId = state.vssh.draggingTabId;
		if (!draggedId) return;
		if (e.target instanceof Element && e.target.closest('.term-tab')) return;
		e.preventDefault();
		e.stopPropagation();
		state.vssh.draggingTabId = null;
		qs('#vssh-panes-root')?.classList.remove('tab-dragging');
		clearVsshTabDragIndicators();
		reorderOrMoveVsshTab(draggedId, pane.id, pane.tabIds.length);
	});
	const actions = document.createElement('div');
	actions.className = 'editor-tab-actions';
	header.append(strip, actions);

	const body = document.createElement('div');
	body.className = 'vssh-pane-body';
	body.dataset.paneBody = pane.id;
	body.addEventListener('mousedown', () => {
		if (state.vssh.activePaneId !== pane.id) {
			focusVsshPane(pane.id);
		}
	});
	// OS file drop directly onto an SSH terminal pane -> upload & paste path (great for AI CLI images)
	body.addEventListener('dragover', e => {
		if (state.vssh.draggingTabId) return;
		if (!e.dataTransfer?.types?.includes('Files')) return;
		const activeTab = getVsshTabById(pane.activeTabId);
		if (!activeTab || activeTab.kind !== 'ssh') return;
		e.preventDefault();
		e.stopPropagation();
		body.classList.add('file-drop-active');
	});
	body.addEventListener('dragleave', e => {
		if (e.target === body || !body.contains(e.relatedTarget as Node)) {
			body.classList.remove('file-drop-active');
		}
	});
	body.addEventListener('drop', e => {
		body.classList.remove('file-drop-active');
		if (state.vssh.draggingTabId) return;
		if (!e.dataTransfer?.files?.length) return;
		const activeTab = getVsshTabById(pane.activeTabId);
		if (!activeTab || activeTab.kind !== 'ssh') return;
		e.preventDefault();
		e.stopPropagation();
		focusVsshPane(pane.id);
		void pasteDroppedFilesIntoTerminalTab(activeTab, e.dataTransfer.files);
	});

	// Tab drag-to-split overlay layer (pointer-events active ONLY while dragging a tab)
	const dropLayer = document.createElement('div');
	dropLayer.className = 'vssh-drop-layer';
	const preview = document.createElement('div');
	preview.className = 'vssh-drop-preview';
	preview.hidden = true;
	dropLayer.append(preview);

	let activeDropZone: any = null;
	dropLayer.addEventListener('dragover', e => {
		const draggedId = state.vssh.draggingTabId;
		if (!draggedId) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		const sourcePane = findPaneContainingTab(state.vssh.layout, draggedId);
		const rect = dropLayer.getBoundingClientRect();
		const relX = rect.width ? (e.clientX - rect.left) / rect.width : 0.5;
		const relY = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
		const zone = computeDropZone(relX, relY);
		if (sourcePane && sourcePane.id === pane.id && sourcePane.tabIds.length <= 1) {
			activeDropZone = null;
			preview.hidden = true;
			return;
		}
		if (zone === 'center' && sourcePane && sourcePane.id === pane.id) {
			activeDropZone = null;
			preview.hidden = true;
			return;
		}
		activeDropZone = zone;
		preview.dataset.zone = zone;
		preview.textContent = DROP_ZONE_LABELS[zone] || '';
		preview.hidden = false;
	});
	dropLayer.addEventListener('dragleave', () => {
		activeDropZone = null;
		preview.hidden = true;
	});
	dropLayer.addEventListener('drop', e => {
		const draggedId = state.vssh.draggingTabId;
		const zone = activeDropZone;
		activeDropZone = null;
		preview.hidden = true;
		if (!draggedId || !zone) return;
		e.preventDefault();
		e.stopPropagation();
		state.vssh.draggingTabId = null;
		qs('#vssh-panes-root')?.classList.remove('tab-dragging');
		clearVsshTabDragIndicators();
		if (zone === 'center') {
			reorderOrMoveVsshTab(draggedId, pane.id, pane.tabIds.length);
		} else {
			splitVsshPaneWithTab(draggedId, pane.id, zone);
		}
	});

	body.append(dropLayer);
	paneEl.append(header, body);
	populatePaneTabStrip(pane, paneEl, topRightPaneId);
	mountActiveTabInPaneElement(pane, paneEl);
	return paneEl;
}

function renderVsshLayoutNode(node: any, topRightPaneId: string | null) {
	if (!node) return document.createDocumentFragment();
	if (node.type === 'pane') {
		return renderVsshPaneElement(node, topRightPaneId);
	}
	const container = document.createElement('div');
	container.className = `vssh-split-container ${node.direction}`;
	const [sizeA, sizeB] = node.sizes || [50, 50];

	const slotA = document.createElement('div');
	slotA.className = 'vssh-split-slot';
	slotA.style.flex = `${sizeA} 1 0`;
	slotA.append(renderVsshLayoutNode(node.children[0], topRightPaneId));

	const splitter = document.createElement('div');
	splitter.className = node.direction === 'horizontal' ? 'pane-splitter-v' : 'pane-splitter-h';
	splitter.setAttribute('role', 'separator');
	splitter.setAttribute('aria-orientation', node.direction === 'horizontal' ? 'vertical' : 'horizontal');
	splitter.title = '드래그해 분할 비율 조절 (더블클릭 초기화)';

	const slotB = document.createElement('div');
	slotB.className = 'vssh-split-slot';
	slotB.style.flex = `${sizeB} 1 0`;
	slotB.append(renderVsshLayoutNode(node.children[1], topRightPaneId));

	attachPaneSplitter(splitter, node, container, slotA, slotB);
	container.append(slotA, splitter, slotB);
	return container;
}

export function renderVsshWorkspace() {
	const rootEl = qs('#vssh-panes-root');
	const emptyEl = qs('#vssh-empty');
	const emptyBar = qs('#vssh-empty-tabs-bar');
	const mobileKeys = qs('#vssh-mobile-keys');

	if (!state.vssh.layout || !state.vssh.tabs.length) {
		rootEl.replaceChildren();
		rootEl.hidden = true;
		emptyEl.hidden = false;
		if (emptyBar) emptyBar.hidden = false;
		if (mobileKeys) mobileKeys.hidden = true;
		return;
	}

	emptyEl.hidden = true;
	if (emptyBar) emptyBar.hidden = true;
	rootEl.hidden = false;

	const topRight = getTopRightPane(state.vssh.layout);
	const treeEl = renderVsshLayoutNode(state.vssh.layout, topRight?.id || null);
	rootEl.replaceChildren(treeEl);

	const activeTab = getVsshTabById(state.vssh.activeTabId);
	if (mobileKeys) mobileKeys.hidden = !activeTab || activeTab.kind !== 'ssh';
	fitActiveSshTerminal();
}
