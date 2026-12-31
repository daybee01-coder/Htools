import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import {
	computeDropZone,
	findPaneContainingTab,
	reorderOrMoveTab,
	splitPaneWithTab
} from '../layout/pane-layout.ts';
import type { PaneNode } from '../types.ts';

/** 탭을 옮긴 결과. changed가 false이면 레이아웃이 그대로다. */
export type TabMove = ReturnType<typeof reorderOrMoveTab>;

export const TAB_DRAG_TYPE = 'text/x-htools-vsmm-tab';

const ZONE_LABELS: Record<string, string> = { left: '왼쪽으로 분할', right: '오른쪽으로 분할', top: '위로 분할', bottom: '아래로 분할', center: '이 영역으로 이동' };

export function getDraggedTabId(e: DragEvent) {
	return state.vsmm.draggingTabId || e.dataTransfer?.getData(TAB_DRAG_TYPE);
}

export function clearVsmmDragVisuals() {
	qs('#vsmm-panes-root')?.classList.remove('tab-dragging');
	qsa('#vsmm-panes-root .term-tab.dragging, #vsmm-panes-root .term-tab.drop-before, #vsmm-panes-root .term-tab.drop-after').forEach(el => {
		el.classList.remove('dragging', 'drop-before', 'drop-after');
	});
	qsa('#vsmm-panes-root .tab-strip.drop-end').forEach(el => el.classList.remove('drop-end'));
	qsa('#vsmm-panes-root .vssh-drop-preview').forEach(el => el.remove());
}

/** 칸 본문을 덮어 탭을 받는 영역을 만든다. 가운데는 이 칸으로 이동, 가장자리는 분할이며 결과는 onMove로 넘긴다. */
export function createDropLayer(pane: PaneNode, onMove: (move: TabMove, tabId: string) => void) {
	const dropLayer = document.createElement('div');
	dropLayer.className = 'vssh-drop-layer';
	let previewEl: HTMLElement | null = null;
	let currentZone: string | null = null;

	const showPreview = (zone: string) => {
		if (zone === currentZone) return;
		currentZone = zone;
		if (!previewEl) {
			previewEl = document.createElement('div');
			previewEl.className = 'vssh-drop-preview';
			dropLayer.append(previewEl);
		}
		previewEl.dataset.zone = zone;
		previewEl.textContent = ZONE_LABELS[zone] || '';
	};
	const clearPreview = () => {
		currentZone = null;
		previewEl?.remove();
		previewEl = null;
	};
	const zoneAt = (e: DragEvent, draggedId: string) => {
		const r = dropLayer.getBoundingClientRect();
		const relX = (e.clientX - r.left) / Math.max(1, r.width);
		const relY = (e.clientY - r.top) / Math.max(1, r.height);
		const srcPane = findPaneContainingTab(state.vsmm.layout, draggedId);
		if (srcPane?.id === pane.id && srcPane.tabIds.length <= 1) return 'center';
		return computeDropZone(relX, relY);
	};

	dropLayer.addEventListener('dragover', e => {
		const draggedId = state.vsmm.draggingTabId;
		if (!draggedId) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		showPreview(zoneAt(e, draggedId));
	});
	dropLayer.addEventListener('dragleave', e => {
		if (e.target === dropLayer) clearPreview();
	});
	dropLayer.addEventListener('drop', e => {
		const draggedId = getDraggedTabId(e);
		const zone = currentZone;
		clearPreview();
		state.vsmm.draggingTabId = null;
		clearVsmmDragVisuals();
		if (!draggedId || !zone) return;
		e.preventDefault();
		e.stopPropagation();
		const move = zone === 'center'
			? reorderOrMoveTab(state.vsmm.layout, draggedId, pane.id, pane.tabIds.length)
			: splitPaneWithTab(state.vsmm.layout, draggedId, pane.id, zone);
		onMove(move, draggedId);
	});
	return dropLayer;
}
