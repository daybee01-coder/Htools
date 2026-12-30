import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { openVsmmFloatingWindow } from './floating-windows.ts';
import {
	closeVsmmTab,
	getVsmmTabById,
	openNoteLinkPickerModal,
	openVsmmTabContextMenu,
	reloadVsmmNote,
	saveVsmmTab,
	setActiveVsmmTab,
	splitVsmmTab,
	syncVsmmActiveNoteRef
} from './note-tabs.ts';
import {
	computeDropZone,
	findPaneContainingTab,
	reorderOrMoveTab,
	splitPaneWithTab
} from '../vssh/pane-layout.ts';

function clearVsmmDragVisuals() {
	qs('#vsmm-panes-root')?.classList.remove('tab-dragging');
	qsa('#vsmm-panes-root .term-tab.dragging, #vsmm-panes-root .term-tab.drop-before, #vsmm-panes-root .term-tab.drop-after').forEach(el => {
		el.classList.remove('dragging', 'drop-before', 'drop-after');
	});
	qsa('#vsmm-panes-root .tab-strip.drop-end').forEach(el => el.classList.remove('drop-end'));
	qsa('#vsmm-panes-root .vssh-drop-preview').forEach(el => el.remove());
}

function buildVsmmLayoutDom(node: any) {
	if (!node) return document.createElement('div');
	if (node.type === 'split') {
		const container = document.createElement('div');
		container.className = `vssh-split-container ${node.direction}`;

		const firstSlot = document.createElement('div');
		firstSlot.className = 'vssh-split-slot';
		firstSlot.style.flex = `${node.sizes[0]} 1 0`;
		firstSlot.append(buildVsmmLayoutDom(node.children[0]));

		const splitter = document.createElement('div');
		splitter.className = node.direction === 'horizontal' ? 'pane-splitter-v' : 'pane-splitter-h';
		splitter.title = '드래그해 분할 영역 크기 조절 (더블클릭 50:50 초기화)';
		let pointerId: any = null;
		let startPos = 0;
		let startFirst = node.sizes[0];
		splitter.addEventListener('pointerdown', e => {
			if (e.button !== 0) return;
			e.preventDefault();
			pointerId = e.pointerId;
			startPos = node.direction === 'horizontal' ? e.clientX : e.clientY;
			startFirst = node.sizes[0];
			splitter.classList.add('dragging');
			splitter.setPointerCapture(pointerId);
		});
		splitter.addEventListener('pointermove', e => {
			if (pointerId !== e.pointerId) return;
			const rect = container.getBoundingClientRect();
			const total = Math.max(1, node.direction === 'horizontal' ? rect.width : rect.height);
			const deltaPct = (((node.direction === 'horizontal' ? e.clientX : e.clientY) - startPos) / total) * 100;
			const nextFirst = Math.max(15, Math.min(85, startFirst + deltaPct));
			node.sizes = [nextFirst, 100 - nextFirst];
			firstSlot.style.flex = `${node.sizes[0]} 1 0`;
			secondSlot.style.flex = `${node.sizes[1]} 1 0`;
		});
		const endSplitDrag = (e: any) => {
			if (pointerId !== e.pointerId) return;
			pointerId = null;
			splitter.classList.remove('dragging');
			if (splitter.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
		};
		splitter.addEventListener('pointerup', endSplitDrag);
		splitter.addEventListener('pointercancel', endSplitDrag);
		splitter.addEventListener('dblclick', () => {
			node.sizes = [50, 50];
			firstSlot.style.flex = '50 1 0';
			secondSlot.style.flex = '50 1 0';
		});

		const secondSlot = document.createElement('div');
		secondSlot.className = 'vssh-split-slot';
		secondSlot.style.flex = `${node.sizes[1]} 1 0`;
		secondSlot.append(buildVsmmLayoutDom(node.children[1]));

		container.append(firstSlot, splitter, secondSlot);
		return container;
	}

	// Leaf pane
	const pane = node;
	const activeTab = getVsmmTabById(pane.activeTabId) || getVsmmTabById(pane.tabIds[0]);
	if (activeTab) pane.activeTabId = activeTab.tabId;

	const paneEl = document.createElement('div');
	paneEl.className = 'vssh-pane' + (pane.id === state.vsmm.activePaneId ? ' focused' : '');
	paneEl.dataset.paneId = pane.id;
	paneEl.addEventListener('mousedown', () => {
		if (state.vsmm.activePaneId !== pane.id && pane.activeTabId) {
			setActiveVsmmTab(pane.activeTabId, pane.id);
		}
	});

	const tabsBar = document.createElement('div');
	tabsBar.className = 'vssh-pane-tabs-bar';

	const strip = document.createElement('div');
	strip.className = 'tab-strip';
	strip.addEventListener('dragover', e => {
		if (!state.vsmm.draggingTabId) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		if (!(e.target instanceof Element && e.target.closest('.term-tab'))) {
			qsa('.term-tab.drop-before, .term-tab.drop-after', strip).forEach(t => t.classList.remove('drop-before', 'drop-after'));
			strip.classList.add('drop-end');
		}
	});
	strip.addEventListener('dragleave', e => {
		if (e.target === strip) strip.classList.remove('drop-end');
	});
	strip.addEventListener('drop', e => {
		const draggedId = state.vsmm.draggingTabId || e.dataTransfer?.getData('text/x-htools-vsmm-tab');
		if (!draggedId) return;
		e.preventDefault();
		e.stopPropagation();
		const res = reorderOrMoveTab(state.vsmm.layout, draggedId, pane.id, pane.tabIds.length);
		state.vsmm.draggingTabId = null;
		clearVsmmDragVisuals();
		if (res.changed) {
			state.vsmm.layout = res.root;
			state.vsmm.activePaneId = res.paneId;
			state.vsmm.activeTabId = draggedId;
			renderVsmmWorkspace();
			syncVsmmActiveNoteRef();
		}
	});

	for (let i = 0; i < pane.tabIds.length; i++) {
		const tab = getVsmmTabById(pane.tabIds[i]);
		if (!tab) continue;
		const isTabActive = pane.activeTabId === tab.tabId;
		const el = document.createElement('div');
		el.className = 'term-tab' + (isTabActive ? ' active' : '');
		el.draggable = true;
		el.dataset.tabId = tab.tabId;
		el.title = `${tab.note.name} — 드래그로 이동·분할 / 더블클릭으로 창모드 분리`;

		const badge = document.createElement('span');
		badge.className = 'format-badge';
		badge.textContent = tab.note.format === 'text' ? 'TXT' : 'MD';

		const titleSpan = document.createElement('span');
		titleSpan.textContent = tab.note.name;

		const dirtyDot = document.createElement('span');
		dirtyDot.className = 'tab-dirty';
		dirtyDot.textContent = '●';
		dirtyDot.hidden = !tab.dirty;
		tab.dirtyDotEl = dirtyDot;

		const closeBtn = document.createElement('button');
		closeBtn.type = 'button';
		closeBtn.className = 'close-x';
		closeBtn.title = '닫기';
		closeBtn.textContent = '×';
		closeBtn.addEventListener('click', e => {
			e.stopPropagation();
			void closeVsmmTab(tab.tabId);
		});

		el.append(badge, titleSpan, dirtyDot, closeBtn);
		el.addEventListener('click', e => {
			if (e.detail >= 2) return;
			setActiveVsmmTab(tab.tabId, pane.id);
		});
		el.addEventListener('dblclick', e => {
			e.stopPropagation();
			void openVsmmFloatingWindow(tab.note.id);
		});
		el.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			openVsmmTabContextMenu(tab, pane, e.clientX, e.clientY);
		});
		el.addEventListener('dragstart', e => {
			state.vsmm.draggingTabId = tab.tabId;
			el.classList.add('dragging');
			qs('#vsmm-panes-root')?.classList.add('tab-dragging');
			if (e.dataTransfer) {
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('text/x-htools-vsmm-tab', tab.tabId);
				e.dataTransfer.setData('text/plain', tab.note.name);
			}
		});
		el.addEventListener('dragend', () => {
			state.vsmm.draggingTabId = null;
			clearVsmmDragVisuals();
		});
		el.addEventListener('dragover', e => {
			if (!state.vsmm.draggingTabId || state.vsmm.draggingTabId === tab.tabId) return;
			e.preventDefault();
			e.stopPropagation();
			strip.classList.remove('drop-end');
			const r = el.getBoundingClientRect();
			const before = (e.clientX - r.left) < r.width / 2;
			el.classList.toggle('drop-before', before);
			el.classList.toggle('drop-after', !before);
		});
		el.addEventListener('dragleave', () => el.classList.remove('drop-before', 'drop-after'));
		el.addEventListener('drop', e => {
			const draggedId = state.vsmm.draggingTabId || e.dataTransfer?.getData('text/x-htools-vsmm-tab');
			if (!draggedId || draggedId === tab.tabId) return;
			e.preventDefault();
			e.stopPropagation();
			const r = el.getBoundingClientRect();
			const before = (e.clientX - r.left) < r.width / 2;
			const targetIndex = before ? i : i + 1;
			const res = reorderOrMoveTab(state.vsmm.layout, draggedId, pane.id, targetIndex);
			state.vsmm.draggingTabId = null;
			clearVsmmDragVisuals();
			if (res.changed) {
				state.vsmm.layout = res.root;
				state.vsmm.activePaneId = res.paneId;
				state.vsmm.activeTabId = draggedId;
				renderVsmmWorkspace();
				syncVsmmActiveNoteRef();
			}
		});
		strip.append(el);
	}

	const actions = document.createElement('div');
	actions.className = 'editor-tab-actions';
	if (activeTab) {
		if (activeTab.note.format !== 'text') {
			const linkBtn = document.createElement('button');
			linkBtn.type = 'button';
			linkBtn.className = 'icon-btn';
			linkBtn.title = '노트 링크 삽입 (Ctrl+Shift+L)';
			linkBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.75 9.25 9.25 6.75"/><path d="M5.5 7.5 4 9a2.47 2.47 0 0 0 3.5 3.5L9 11"/><path d="M10.5 8.5 12 7a2.47 2.47 0 0 0-3.5-3.5L7 5"/></svg>';
			linkBtn.addEventListener('click', () => openNoteLinkPickerModal(activeTab.bn));
			actions.append(linkBtn);
		}
		if (pane.tabIds.length > 1) {
			const splitBtn = document.createElement('button');
			splitBtn.type = 'button';
			splitBtn.className = 'icon-btn';
			splitBtn.title = '오른쪽으로 화면 분할';
			splitBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M8 2.5v11"/></svg>';
			splitBtn.addEventListener('click', () => splitVsmmTab(activeTab.tabId, 'right'));
			actions.append(splitBtn);
		}
		const popBtn = document.createElement('button');
		popBtn.type = 'button';
		popBtn.className = 'icon-btn';
		popBtn.title = '창모드로 분리 (메인 패널에서 분리)';
		popBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.75" width="12" height="10.5" rx="1.5"/><path d="M2 5.75h12"/><rect x="5.75" y="7.25" width="6.25" height="4" rx="0.75"/></svg>';
		popBtn.addEventListener('click', () => void openVsmmFloatingWindow(activeTab.note.id));
		actions.append(popBtn);

		const reloadBtn = document.createElement('button');
		reloadBtn.type = 'button';
		reloadBtn.className = 'icon-btn';
		reloadBtn.title = '새로 읽어오기';
		reloadBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.35-3.42"/><path d="M13 3.25v2.75h-2.75"/></svg>';
		reloadBtn.addEventListener('click', () => void reloadVsmmNote(activeTab.note.id));
		actions.append(reloadBtn);

		const saveBtn = document.createElement('button');
		saveBtn.type = 'button';
		saveBtn.className = 'icon-btn vsmm-save-icon' + (activeTab.dirty ? ' dirty' : '');
		saveBtn.title = '저장 (Ctrl+S)';
		saveBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M3.25 2.5h7.8l2.45 2.45v7.8a.75.75 0 0 1-.75.75h-9.5a.75.75 0 0 1-.75-.75v-9.5a.75.75 0 0 1 .75-.75Z"/><path d="M5.25 2.5v3.25h5V2.5"/><path d="M5 13.5V9.25h6v4.25"/></svg>';
		saveBtn.addEventListener('click', () => void saveVsmmTab(activeTab, false));
		activeTab.saveBtnEl = saveBtn;
		actions.append(saveBtn);
	}
	tabsBar.append(strip, actions);

	const bodyEl = document.createElement('div');
	bodyEl.className = 'vssh-pane-body';
	if (activeTab?.stageEl) {
		bodyEl.append(activeTab.stageEl);
	}

	// Drag-and-drop split overlay (identical to VSsh)
	const dropLayer = document.createElement('div');
	dropLayer.className = 'vssh-drop-layer';
	let previewEl: any = null;
	let currentZone: any = null;
	const zoneLabels: Record<string, any> = { left: '왼쪽으로 분할', right: '오른쪽으로 분할', top: '위로 분할', bottom: '아래로 분할', center: '이 영역으로 이동' };
	dropLayer.addEventListener('dragover', e => {
		const draggedId = state.vsmm.draggingTabId;
		if (!draggedId) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		const r = dropLayer.getBoundingClientRect();
		const relX = (e.clientX - r.left) / Math.max(1, r.width);
		const relY = (e.clientY - r.top) / Math.max(1, r.height);
		let zone = computeDropZone(relX, relY);
		const srcPane = findPaneContainingTab(state.vsmm.layout, draggedId);
		if (srcPane?.id === pane.id && srcPane.tabIds.length <= 1) zone = 'center';
		if (zone !== currentZone) {
			currentZone = zone;
			if (!previewEl) {
				previewEl = document.createElement('div');
				previewEl.className = 'vssh-drop-preview';
				dropLayer.append(previewEl);
			}
			previewEl.dataset.zone = zone;
			previewEl.textContent = zoneLabels[zone] || '';
		}
	});
	dropLayer.addEventListener('dragleave', e => {
		if (e.target === dropLayer) {
			currentZone = null;
			previewEl?.remove();
			previewEl = null;
		}
	});
	dropLayer.addEventListener('drop', e => {
		const draggedId = state.vsmm.draggingTabId || e.dataTransfer?.getData('text/x-htools-vsmm-tab');
		const zone = currentZone;
		currentZone = null;
		previewEl?.remove();
		previewEl = null;
		state.vsmm.draggingTabId = null;
		clearVsmmDragVisuals();
		if (!draggedId || !zone) return;
		e.preventDefault();
		e.stopPropagation();
		let res;
		if (zone === 'center') {
			res = reorderOrMoveTab(state.vsmm.layout, draggedId, pane.id, pane.tabIds.length);
		} else {
			res = splitPaneWithTab(state.vsmm.layout, draggedId, pane.id, zone);
		}
		if (res.changed) {
			state.vsmm.layout = res.root;
			state.vsmm.activePaneId = res.paneId;
			state.vsmm.activeTabId = draggedId;
			renderVsmmWorkspace();
			syncVsmmActiveNoteRef();
		}
	});
	bodyEl.append(dropLayer);

	paneEl.append(tabsBar, bodyEl);
	return paneEl;
}

export function renderVsmmWorkspace() {
	const rootEl = qs('#vsmm-panes-root');
	const emptyEl = qs('#vsmm-empty');
	const emptyBar = qs('#vsmm-empty-tabs-bar');
	if (!rootEl || !emptyEl || !emptyBar) return;

	if (!state.vsmm.tabs.length || !state.vsmm.layout) {
		rootEl.hidden = true;
		rootEl.replaceChildren();
		emptyEl.hidden = false;
		emptyBar.hidden = false;
		return;
	}

	emptyEl.hidden = true;
	emptyBar.hidden = true;
	rootEl.hidden = false;
	const dom = buildVsmmLayoutDom(state.vsmm.layout);
	rootEl.replaceChildren(dom);
}
