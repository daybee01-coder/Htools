import type { PaneNode } from '../types.ts';
/* Shared split layout and tab movement for VSMM and VSsh. */

let nextNodeSeq = 1;

export function createPaneNode(id: string, tabIds: string[] = [], activeTabId: string | null = null): PaneNode {
	const tabs = [...tabIds];
	const active = activeTabId && tabs.includes(activeTabId) ? activeTabId : (tabs[0] ?? null);
	return {
		type: 'pane',
		id: id || `pane-${nextNodeSeq++}`,
		tabIds: tabs,
		activeTabId: active
	};
}

export function createSplitNode(direction: string, first: any, second: any, sizes = [50, 50], id: string = null) {
	return {
		type: 'split',
		id: id || `split-${nextNodeSeq++}`,
		direction: direction === 'vertical' ? 'vertical' : 'horizontal',
		sizes: [Number(sizes[0]) || 50, Number(sizes[1]) || 50],
		children: [first, second]
	};
}

export function getAllPanes(node: any, out: PaneNode[] = []): PaneNode[] {
	if (!node) return out;
	if (node.type === 'pane') {
		out.push(node);
	} else if (node.type === 'split' && Array.isArray(node.children)) {
		for (const child of node.children) getAllPanes(child, out);
	}
	return out;
}

export function findPaneById(node: any, paneId: string | null): PaneNode | null {
	if (!node || !paneId) return null;
	if (node.type === 'pane') return node.id === paneId ? node : null;
	if (node.type === 'split') {
		return findPaneById(node.children[0], paneId) || findPaneById(node.children[1], paneId);
	}
	return null;
}

export function findPaneContainingTab(node: any, tabId: string): PaneNode | null {
	if (!node || !tabId) return null;
	if (node.type === 'pane') return node.tabIds.includes(tabId) ? node : null;
	if (node.type === 'split') {
		return findPaneContainingTab(node.children[0], tabId) || findPaneContainingTab(node.children[1], tabId);
	}
	return null;
}

/**
 * Returns the leaf pane positioned at the top-right corner of the layout tree
 * (used to host the broadcast badge).
 */
export function getTopRightPane(node: any) {
	if (!node) return null;
	if (node.type === 'pane') return node;
	if (node.direction === 'horizontal') {
		return getTopRightPane(node.children[1]);
	}
	return getTopRightPane(node.children[0]);
}

function pruneEmptyPanes(node: any) {
	if (!node) return null;
	if (node.type === 'pane') {
		return node.tabIds.length > 0 ? node : null;
	}
	const left: any = pruneEmptyPanes(node.children[0]);
	const right: any = pruneEmptyPanes(node.children[1]);
	if (!left && !right) return null;
	if (!left) return right;
	if (!right) return left;
	node.children = [left, right];
	return node;
}

function replaceNodeById(root: any, targetId: string, replacement: any) {
	if (!root) return replacement;
	if (root.id === targetId) return replacement;
	if (root.type === 'split') {
		root.children = [
			replaceNodeById(root.children[0], targetId, replacement),
			replaceNodeById(root.children[1], targetId, replacement)
		];
	}
	return root;
}

export function addTabToPane(root: any, targetPaneId: string | null, tabId: string) {
	if (!root) {
		const pane = createPaneNode(targetPaneId || undefined, [tabId], tabId);
		return { root: pane, paneId: pane.id };
	}
	const existing = findPaneContainingTab(root, tabId);
	if (existing) {
		existing.activeTabId = tabId;
		return { root, paneId: existing.id };
	}
	const pane = findPaneById(root, targetPaneId) || getAllPanes(root)[0];
	pane.tabIds.push(tabId);
	pane.activeTabId = tabId;
	return { root, paneId: pane.id };
}

export function removeTabFromLayout(root: any, tabId: string) {
	if (!root) return { root: null, nextActivePaneId: null, nextActiveTabId: null };
	const pane = findPaneContainingTab(root, tabId);
	if (!pane) {
		const first = getAllPanes(root)[0] || null;
		return { root, nextActivePaneId: first?.id ?? null, nextActiveTabId: first?.activeTabId ?? null };
	}
	const idx = pane.tabIds.indexOf(tabId);
	pane.tabIds.splice(idx, 1);
	if (pane.activeTabId === tabId) {
		pane.activeTabId = pane.tabIds[idx] ?? pane.tabIds[idx - 1] ?? null;
	}
	const pruned = pruneEmptyPanes(root);
	if (!pruned) {
		return { root: null, nextActivePaneId: null, nextActiveTabId: null };
	}
	const survivingPane = findPaneById(pruned, pane.id) || getAllPanes(pruned)[0];
	return {
		root: pruned,
		nextActivePaneId: survivingPane.id,
		nextActiveTabId: survivingPane.activeTabId ?? survivingPane.tabIds[0] ?? null
	};
}

/**
 * Reorders a tab within its current pane or moves it into another pane at targetIndex.
 * Automatically collapses the source pane if it becomes empty.
 */
export function reorderOrMoveTab(root: any, tabId: string, targetPaneId: string | null, targetIndex: number) {
	if (!root || !tabId) return { root, paneId: null, changed: false };
	const sourcePane = findPaneContainingTab(root, tabId);
	const targetPane = findPaneById(root, targetPaneId);
	if (!sourcePane || !targetPane) return { root, paneId: sourcePane?.id ?? null, changed: false };

	const oldIdx = sourcePane.tabIds.indexOf(tabId);
	if (sourcePane.id === targetPane.id) {
		let insertAt = Number.isInteger(targetIndex) ? targetIndex : sourcePane.tabIds.length;
		if (insertAt > oldIdx) insertAt -= 1;
		insertAt = Math.max(0, Math.min(sourcePane.tabIds.length - 1, insertAt));
		if (insertAt === oldIdx) {
			return { root, paneId: sourcePane.id, changed: false };
		}
		sourcePane.tabIds.splice(oldIdx, 1);
		sourcePane.tabIds.splice(insertAt, 0, tabId);
		sourcePane.activeTabId = tabId;
		return { root, paneId: sourcePane.id, changed: true };
	}

	sourcePane.tabIds.splice(oldIdx, 1);
	if (sourcePane.activeTabId === tabId) {
		sourcePane.activeTabId = sourcePane.tabIds[oldIdx] ?? sourcePane.tabIds[oldIdx - 1] ?? null;
	}
	const clamped = Math.max(0, Math.min(targetPane.tabIds.length, Number.isInteger(targetIndex) ? targetIndex : targetPane.tabIds.length));
	targetPane.tabIds.splice(clamped, 0, tabId);
	targetPane.activeTabId = tabId;

	const pruned = pruneEmptyPanes(root);
	return { root: pruned, paneId: targetPane.id, changed: true };
}

/**
 * Splits targetPane into two panes along position ('left' | 'right' | 'top' | 'bottom')
 * placing tabId in the newly created pane. No-op if splitting a single-tab pane with itself.
 */
export function splitPaneWithTab(root: any, tabId: string, targetPaneId: string | null, position: string) {
	if (!root || !tabId || !['left', 'right', 'top', 'bottom'].includes(position)) {
		return { root, paneId: null, changed: false };
	}
	const sourcePane = findPaneContainingTab(root, tabId);
	const targetPane = findPaneById(root, targetPaneId);
	if (!sourcePane || !targetPane) return { root, paneId: sourcePane?.id ?? null, changed: false };
	if (sourcePane.id === targetPane.id && sourcePane.tabIds.length <= 1) {
		return { root, paneId: sourcePane.id, changed: false };
	}

	const oldIdx = sourcePane.tabIds.indexOf(tabId);
	sourcePane.tabIds.splice(oldIdx, 1);
	if (sourcePane.activeTabId === tabId) {
		sourcePane.activeTabId = sourcePane.tabIds[oldIdx] ?? sourcePane.tabIds[oldIdx - 1] ?? null;
	}

	const newPane = createPaneNode(null, [tabId], tabId);
	const direction = (position === 'left' || position === 'right') ? 'horizontal' : 'vertical';
	const putFirst = position === 'left' || position === 'top';
	const splitNode = createSplitNode(
		direction,
		putFirst ? newPane : targetPane,
		putFirst ? targetPane : newPane,
		[50, 50]
	);

	let nextRoot = replaceNodeById(root, targetPane.id, splitNode);
	nextRoot = pruneEmptyPanes(nextRoot);
	return { root: nextRoot, paneId: newPane.id, changed: true };
}

/**
 * Computes drop zone from normalized cursor coordinates (0..1) inside a pane body.
 */
export function computeDropZone(relX: number, relY: number, edgeThreshold = 0.28) {
	const x = Math.max(0, Math.min(1, Number(relX) || 0));
	const y = Math.max(0, Math.min(1, Number(relY) || 0));
	const distLeft = x;
	const distRight = 1 - x;
	const distTop = y;
	const distBottom = 1 - y;
	const minDist = Math.min(distLeft, distRight, distTop, distBottom);
	if (minDist > edgeThreshold) return 'center';
	if (minDist === distLeft) return 'left';
	if (minDist === distRight) return 'right';
	if (minDist === distTop) return 'top';
	return 'bottom';
}
