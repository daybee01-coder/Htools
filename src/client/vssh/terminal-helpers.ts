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
