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
	clearVsmmDragVisuals,
	createDropLayer,
	getDraggedTabId,
	TAB_DRAG_TYPE
} from './pane-drop.ts';
import type { TabMove } from './pane-drop.ts';
import { createPaneSplitter } from './pane-splitter.ts';
import { reorderOrMoveTab } from '../layout/pane-layout.ts';
import type { PaneNode } from '../types.ts';

const ACTION_ICONS = {
	link: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.75 9.25 9.25 6.75"/><path d="M5.5 7.5 4 9a2.47 2.47 0 0 0 3.5 3.5L9 11"/><path d="M10.5 8.5 12 7a2.47 2.47 0 0 0-3.5-3.5L7 5"/></svg>',
	split: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M8 2.5v11"/></svg>',
	popOut: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.75" width="12" height="10.5" rx="1.5"/><path d="M2 5.75h12"/><rect x="5.75" y="7.25" width="6.25" height="4" rx="0.75"/></svg>',
	reload: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.35-3.42"/><path d="M13 3.25v2.75h-2.75"/></svg>',
	save: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M3.25 2.5h7.8l2.45 2.45v7.8a.75.75 0 0 1-.75.75h-9.5a.75.75 0 0 1-.75-.75v-9.5a.75.75 0 0 1 .75-.75Z"/><path d="M5.25 2.5v3.25h5V2.5"/><path d="M5 13.5V9.25h6v4.25"/></svg>'
};

/** 탭을 옮긴 레이아웃을 적용하고 옮긴 탭을 활성화한다. */
function applyTabMove(move: TabMove, tabId: string) {
	if (!move.changed) return;
	state.vsmm.layout = move.root;
	state.vsmm.activePaneId = move.paneId;
	state.vsmm.activeTabId = tabId;
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
}

/** 칸을 활성화한다. 다시 그리면 누르고 있던 탭이나 버튼이 사라져 클릭이 무시되므로 표시만 바꾼다. */
function focusVsmmPane(pane: PaneNode) {
	state.vsmm.activePaneId = pane.id;
	state.vsmm.activeTabId = pane.activeTabId;
	const tab = getVsmmTabById(pane.activeTabId);
	if (tab) state.vsmm.selectedId = tab.note.id;
	qsa('#vsmm-panes-root .vssh-pane').forEach(el => el.classList.toggle('focused', el.dataset.paneId === pane.id));
	syncVsmmActiveNoteRef();
}

function dropTabIntoStrip(tabId: string, pane: PaneNode, targetIndex: number) {
	const move = reorderOrMoveTab(state.vsmm.layout, tabId, pane.id, targetIndex);
	state.vsmm.draggingTabId = null;
	clearVsmmDragVisuals();
	applyTabMove(move, tabId);
}

function buildLayout(node: any): HTMLElement {
	if (!node) return document.createElement('div');
	return node.type === 'split' ? buildSplit(node) : buildPane(node);
}

function buildSplit(node: any) {
	const container = document.createElement('div');
	container.className = `vssh-split-container ${node.direction}`;
	const firstSlot = createSplitSlot(node.sizes[0]);
	const secondSlot = createSplitSlot(node.sizes[1]);
	firstSlot.append(buildLayout(node.children[0]));
	const splitter = createPaneSplitter(node, container, firstSlot, secondSlot);
	secondSlot.append(buildLayout(node.children[1]));
	container.append(firstSlot, splitter, secondSlot);
	return container;
}

function createSplitSlot(size: number) {
	const slot = document.createElement('div');
	slot.className = 'vssh-split-slot';
	slot.style.flex = `${size} 1 0`;
	return slot;
}

function buildPane(pane: PaneNode) {
	const activeTab = getVsmmTabById(pane.activeTabId) || getVsmmTabById(pane.tabIds[0]);
	if (activeTab) pane.activeTabId = activeTab.tabId;

	const paneEl = document.createElement('div');
	paneEl.className = 'vssh-pane' + (pane.id === state.vsmm.activePaneId ? ' focused' : '');
	paneEl.dataset.paneId = pane.id;
	paneEl.addEventListener('mousedown', () => {
		if (state.vsmm.activePaneId !== pane.id && pane.activeTabId) focusVsmmPane(pane);
	});

	const tabsBar = document.createElement('div');
	tabsBar.className = 'vssh-pane-tabs-bar';
	tabsBar.append(buildTabStrip(pane), buildPaneActions(pane, activeTab));

	const bodyEl = document.createElement('div');
	bodyEl.className = 'vssh-pane-body';
	if (activeTab?.stageEl) {
		bodyEl.append(activeTab.stageEl);
	}
	bodyEl.append(createDropLayer(pane, applyTabMove));

	paneEl.append(tabsBar, bodyEl);
	return paneEl;
}

function buildTabStrip(pane: PaneNode) {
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
		const draggedId = getDraggedTabId(e);
		if (!draggedId) return;
		e.preventDefault();
		e.stopPropagation();
		dropTabIntoStrip(draggedId, pane, pane.tabIds.length);
	});

	pane.tabIds.forEach((tabId, index) => {
		const tab = getVsmmTabById(tabId);
		if (tab) strip.append(buildTab(tab, pane, index, strip));
	});
	return strip;
}

function buildTab(tab: any, pane: PaneNode, index: number, strip: HTMLElement) {
	const el = document.createElement('div');
	el.className = 'term-tab' + (pane.activeTabId === tab.tabId ? ' active' : '');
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
	wireTabDrag(el, tab, pane, index, strip);
	return el;
}

/** 탭을 끌 수 있게 하고, 다른 탭을 이 탭의 앞이나 뒤에 놓을 수 있게 한다. */
function wireTabDrag(el: HTMLElement, tab: any, pane: PaneNode, index: number, strip: HTMLElement) {
	const isBeforeMiddle = (e: DragEvent) => {
		const r = el.getBoundingClientRect();
		return (e.clientX - r.left) < r.width / 2;
	};
	el.addEventListener('dragstart', e => {
		state.vsmm.draggingTabId = tab.tabId;
		el.classList.add('dragging');
		qs('#vsmm-panes-root')?.classList.add('tab-dragging');
		if (e.dataTransfer) {
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData(TAB_DRAG_TYPE, tab.tabId);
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
		const before = isBeforeMiddle(e);
		el.classList.toggle('drop-before', before);
		el.classList.toggle('drop-after', !before);
	});
	el.addEventListener('dragleave', () => el.classList.remove('drop-before', 'drop-after'));
	el.addEventListener('drop', e => {
		const draggedId = getDraggedTabId(e);
		if (!draggedId) return;
		e.preventDefault();
		e.stopPropagation();
		dropTabIntoStrip(draggedId, pane, isBeforeMiddle(e) ? index : index + 1);
	});
}

function buildPaneActions(pane: PaneNode, activeTab: any) {
	const actions = document.createElement('div');
	actions.className = 'editor-tab-actions';
	if (!activeTab) return actions;

	if (activeTab.note.format !== 'text') {
		actions.append(createActionButton('노트 링크 삽입 (Ctrl+Shift+L)', ACTION_ICONS.link, () => openNoteLinkPickerModal(activeTab.bn)));
	}
	if (pane.tabIds.length > 1) {
		actions.append(createActionButton('오른쪽으로 화면 분할', ACTION_ICONS.split, () => splitVsmmTab(activeTab.tabId, 'right')));
	}
	const saveBtn = createActionButton('저장 (Ctrl+S)', ACTION_ICONS.save, () => void saveVsmmTab(activeTab, false));
	saveBtn.classList.add('vsmm-save-icon');
	if (activeTab.dirty) saveBtn.classList.add('dirty');
	activeTab.saveBtnEl = saveBtn;
	actions.append(
		createActionButton('창모드로 분리 (메인 패널에서 분리)', ACTION_ICONS.popOut, () => void openVsmmFloatingWindow(activeTab.note.id)),
		createActionButton('새로 읽어오기', ACTION_ICONS.reload, () => void reloadVsmmNote(activeTab.note.id)),
		saveBtn
	);
	return actions;
}

function createActionButton(title: string, icon: string, onClick: () => void) {
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'icon-btn';
	button.title = title;
	button.innerHTML = icon;
	button.addEventListener('click', onClick);
	return button;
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
	const dom = buildLayout(state.vsmm.layout);
	rootEl.replaceChildren(dom);
}
