import type { PaneNode } from '../types.ts';
/* Pure VSsh multi-pane split layout, broadcast sync state, and clipboard image paste helpers */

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

// ── Broadcast / Sync Input State Helpers ──────────────────────────────────

/**
 * Shift+Click on an SSH tab:
 * - If already broadcast-active -> deactivate it.
 * - If not broadcast-active -> activate it; if no tabs were broadcast-active yet and
 *   another SSH tab is currently focused, activate both so the user can immediately type
 *   into either and affect both.
 */
export function toggleBroadcastShiftClick(broadcastSet: Set<string>, clickedTabId: string, currentActiveSshTabId: string | null = null) {
	const next = new Set(broadcastSet);
	if (!clickedTabId) return next;
	if (next.has(clickedTabId)) {
		next.delete(clickedTabId);
		return next;
	}
	if (next.size === 0 && currentActiveSshTabId && currentActiveSshTabId !== clickedTabId) {
		next.add(currentActiveSshTabId);
	}
	next.add(clickedTabId);
	return next;
}

export function enableBroadcastTab(broadcastSet: Set<string>, tabId: string) {
	const next = new Set(broadcastSet);
	if (tabId) next.add(tabId);
	return next;
}

export function disableBroadcastTab(broadcastSet: Set<string>, tabId: string) {
	const next = new Set(broadcastSet);
	next.delete(tabId);
	return next;
}

export function enableAllBroadcastTabs(sshTabIds: string[]) {
	return new Set(sshTabIds);
}

export function disableAllBroadcastTabs() {
	return new Set<string>();
}

/**
 * Resolves which SSH tab IDs should receive terminal input originating from sourceTabId.
 * - If sourceTabId is in broadcastSet -> every SSH tab currently in broadcastSet receives input.
 * - Otherwise -> only sourceTabId receives input.
 */
export function getBroadcastTargetTabIds(broadcastSet: Set<string>, sourceTabId: string, allSshTabIds: string[]) {
	if (!sourceTabId) return [];
	if (broadcastSet.has(sourceTabId)) {
		return allSshTabIds.filter((id: string) => broadcastSet.has(id));
	}
	return allSshTabIds.includes(sourceTabId) ? [sourceTabId] : [];
}

// ── Clipboard Image Paste Helpers ─────────────────────────────────────────

const IMAGE_MIME_EXTENSIONS: Record<string, any> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/jpg': 'jpg',
	'image/webp': 'webp',
	'image/gif': 'gif',
	'image/bmp': 'bmp',
	'image/svg+xml': 'svg',
	'image/tiff': 'tiff'
};

export function extensionForImageMime(mime: string) {
	const clean = String(mime || '').split(';')[0].trim().toLowerCase();
	return IMAGE_MIME_EXTENSIONS[clean] || 'png';
}

export function buildClipboardImageFileName(mime: string, date = new Date(), randomSuffix: string | null = null) {
	const pad = (n: number) => String(n).padStart(2, '0');
	const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
	const rand = randomSuffix || Math.random().toString(36).slice(2, 6);
	const ext = extensionForImageMime(mime);
	return `htools-clip-${stamp}-${rand}.${ext}`;
}

export function sanitizeDroppedFileName(name: string, fallbackMime = 'image/png', date = new Date()) {
	const base = String(name || '').split(/[\\/]/).pop() || '';
	const safe = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
	if (!safe || safe.length > 80) {
		return buildClipboardImageFileName(fallbackMime, date);
	}
	const pad = (n: number) => String(n).padStart(2, '0');
	const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
	return `htools-${stamp}-${safe}`;
}

/**
 * Decides whether a clipboard payload with an image should be treated as an image paste
 * (avoiding false positives like Excel cell copies that include both table text and a PNG snapshot).
 */
export function shouldTreatAsImagePaste(hasImage: boolean, plainText: string, imageFileName = '') {
	if (!hasImage) return false;
	const trimmed = String(plainText || '').trim();
	if (!trimmed) return true;
	const baseName = String(imageFileName || '').trim();
	return Boolean(baseName && trimmed === baseName);
}

/**
 * Formats pasted text/path for a terminal PTY, honoring DEC bracketed paste mode (?2004h)
 * so AI CLIs (Claude Code, Codex CLI, Gemini CLI) recognize pasted image file paths cleanly.
 */
export function formatTerminalPastePayload(text: string, bracketedPasteMode = false) {
	const normalized = String(text ?? '').replace(/\r?\n/g, '\r');
	return bracketedPasteMode ? `\x1b[200~${normalized}\x1b[201~` : normalized;
}

const MOUSE_MODES = new Set(['9', '1000', '1001', '1002', '1003', '1005', '1006', '1015', '1016']);
const WHEEL_TRACKING_MODES = new Set(['1000', '1002', '1003']);
const MOUSE_ENCODING_MODES = new Set(['1005', '1006', '1015', '1016']);

/** Turns off every mouse reporting mode and encoding that a program may have set. */
export const DISABLE_MOUSE_MODES = `\x1b[?${[...MOUSE_MODES].join(';')}l`;

/**
 * Removes requests for mouse reporting from terminal output, so that a drag always selects text.
 * Other modes in the same sequence are kept. A sequence split across chunks is held until it is complete.
 * `acceptsWheel` tells whether the program currently asks for wheel events in the SGR encoding.
 */
export function createMouseReportingFilter() {
	let pending = '';
	let tracking = false;
	let encoding = '';
	const filter = (data: any) => {
		let text = pending + data;
		pending = /\x1b(?:\[(?:\?[\d;]*)?)?$/.exec(text)?.[0] ?? '';
		text = text.slice(0, text.length - pending.length);
		return text.replace(/\x1bc|\x1b\[\?(?<modes>[\d;]*)(?<final>[hl])/g, (sequence, params, final) => {
			if (sequence === '\x1bc') {
				tracking = false;
				encoding = '';
				return sequence;
			}
			const modes = params.split(';');
			for (const mode of modes) {
				if (WHEEL_TRACKING_MODES.has(mode)) tracking = final === 'h';
				else if (MOUSE_ENCODING_MODES.has(mode)) encoding = final === 'h' ? mode : '';
			}
			const kept = modes.filter((mode: string) => !MOUSE_MODES.has(mode));
			if (kept.length === modes.length) return sequence;
			return kept.length ? `\x1b[?${kept.join(';')}${final}` : '';
		});
	};
	return Object.assign(filter, { acceptsWheel: () => tracking && encoding === '1006' });
}

/**
 * Sends wheel movement to the program as SGR mouse reports while `isEnabled` returns true.
 * Otherwise the terminal handles the wheel: it scrolls, or sends arrow keys on the alternate screen.
 */
export function forwardWheelToProgram(
	container: HTMLElement,
	term: { cols: number; rows: number },
	isEnabled: () => boolean,
	send: (data: string) => void
) {
	let remainder = 0;
	container.addEventListener('wheel', event => {
		if (!event.deltaY || event.shiftKey || event.ctrlKey || event.metaKey || !isEnabled()) return;
		const screen = container.querySelector('.xterm-screen, canvas')?.getBoundingClientRect();
		if (!screen?.width || !screen.height) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL) {
			// A trackpad sends many small deltas. Report once per line, slowed down as in xterm.js.
			const lines = event.deltaY / (screen.height / term.rows) * (Math.abs(event.deltaY) < 50 ? 0.3 : 1);
			remainder = Math.sign(remainder) === -Math.sign(lines) ? lines : remainder + lines;
			if (Math.abs(remainder) < 1) return;
			remainder %= 1;
		}
		const cell = (offset: number, size: number, count: number) => Math.min(count, Math.max(1, Math.floor(offset / size * count) + 1));
		const column = cell(event.clientX - screen.left, screen.width, term.cols);
		const row = cell(event.clientY - screen.top, screen.height, term.rows);
		send(`\x1b[<${event.deltaY < 0 ? 64 : 65};${column};${row}M`);
	}, { capture: true, passive: false });
}
