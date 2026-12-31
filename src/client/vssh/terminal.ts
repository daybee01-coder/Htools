import { copyTextToClipboard } from '../core/clipboard.ts';
import { state } from '../core/state.ts';
import { addTabToPane, findPaneContainingTab, getAllPanes } from '../layout/pane-layout.ts';
import { setSftpPanelVisible } from '../sftp/remote-explorer.ts';
import { toast } from '../ui/toast.ts';
import { openLocalBridgeSetupModal, prepareLocalBridgeSshSession } from './local-bridge.ts';
import {
	createMouseReportingFilter,
	formatTerminalPastePayload,
	forwardWheelToProgram,
	getBroadcastTargetTabIds,
	shouldTreatAsImagePaste
} from './terminal-helpers.ts';
import { createGhosttyImeAddon, ghostty, usesBracketedPaste } from './terminal-engine.ts';
import { createTerminalImeAddon } from './terminal-ime.ts';
import {
	extractImageFromDataTransfer,
	pasteClipboardIntoTerminalTab,
	pasteImageBlobIntoTerminalTab,
	readClipboardPayload
} from './terminal-paste.ts';
import { getEffectiveTerminalFontFamily, getTerminalTheme, terminalPrefs } from './terminal-theme.ts';
import { activateSshTab, focusVsshPane, renderVsshWorkspace } from './workspace.ts';
import { connectLocalWslTarget } from './wsl.ts';
import type { SshSession, WorkspaceTab } from '../types.ts';

export function fitActiveSshTerminal() {
	const panes = getAllPanes(state.vssh.layout);
	if (!panes.length) return;
	requestAnimationFrame(() => {
		for (const pane of panes) {
			const tab = state.vssh.tabs.find(t => t.tabId === pane.activeTabId);
			if (tab?.kind === 'ssh' && tab.opened && tab.fitAddon && tab.container?.isConnected) {
				try {
					tab.fitAddon.fit();
					tab.term?.refresh?.(0, Math.max(0, tab.term.rows - 1));
				} catch { /* ignore */ }
			}
		}
	});
}

export function getVsshTabById(tabId: string) {
	return state.vssh.tabs.find(t => t.tabId === tabId) || null;
}

export function getAllSshTerminalTabIds() {
	return state.vssh.tabs.filter(t => t.kind === 'ssh').map(t => t.tabId);
}

export function getBroadcastTargetTabs(sourceTab: WorkspaceTab) {
	if (!sourceTab || sourceTab.kind !== 'ssh') return [];
	const targetIds = getBroadcastTargetTabIds(
		state.vssh.broadcastTabIds,
		sourceTab.tabId,
		getAllSshTerminalTabIds()
	);
	return targetIds
		.map((id: string) => getVsshTabById(id))
		.filter((t: any) => t && t.kind === 'ssh' && t.ws?.readyState === 1);
}

export function sendInputToTerminalTab(sourceTab: WorkspaceTab, data: any, broadcast = true) {
	if (!sourceTab || !data) return;
	const targets = broadcast ? getBroadcastTargetTabs(sourceTab) : [sourceTab];
	for (const target of targets) {
		if (target.ws?.readyState !== 1) continue;
		try {
			target.ws.send(JSON.stringify({ type: 'input', data }));
		} catch { /* ignore */ }
	}
}

export function pasteTextIntoTerminalTab(sourceTab: WorkspaceTab, text: string) {
	if (!sourceTab || !text) return;
	const targets = getBroadcastTargetTabs(sourceTab);
	for (const target of targets) {
		const bracketedPasteMode = usesBracketedPaste(target);
		const payload = formatTerminalPastePayload(text, bracketedPasteMode);
		try {
			target.ws.send(JSON.stringify({ type: 'input', data: payload }));
		} catch { /* ignore */ }
	}
}

export function connectSshSession(session: SshSession) {
	if (session.sessionType === 'wsl') {
		if (!state.localBridge.token) {
			openLocalBridgeSetupModal('로컬 WSL에 연결하려면 로컬 브리지(127.0.0.1:3081)를 먼저 연결하세요.', {
				openWslAfter: false,
				onConnected: () => connectSshSession(session)
			});
			return;
		}
		connectLocalWslTarget({ id: session.wslTarget || session.hostName, name: session.sessionName });
		return;
	}
	if (session.useLocalBridge && !state.localBridge.token) {
		openLocalBridgeSetupModal('내 PC(로컬 브리지 127.0.0.1) 접속 옵션이 켜진 세션입니다. 에이전트를 먼저 연결하세요.', {
			openWslAfter: false,
			onConnected: () => connectSshSession(session)
		});
		return;
	}
	const tabId = `ssh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
	const tab = {
		tabId,
		kind: 'ssh',
		useLocalBridge: Boolean(session.useLocalBridge),
		sessionId: session.id,
		sessionTitle: session.sessionName,
		title: session.sessionName,
		ws: null as any,
		term: null as any,
		fitAddon: null as any,
		container: null as any,
		stageEl: null as any,
		statusBarEl: null as any,
		status: session.useLocalBridge ? '로컬 브리지(127.0.0.1) 연결 준비 중...' : '연결 준비 중...',
		connected: false
	};
	state.vssh.tabs.push(tab);
	const added = addTabToPane(state.vssh.layout, state.vssh.activePaneId, tabId);
	state.vssh.layout = added.root;
	state.vssh.activePaneId = added.paneId;
	openSshSocketForTab(tab);
	renderVsshWorkspace();
	activateSshTab(tabId, added.paneId);
	setSftpPanelVisible(true);
}

export function syncSshTabStatusBar(tab: any) {
	if (!tab?.statusBarEl) return;
	tab.statusBarEl.textContent = `${tab.title} — ${tab.status}`;
	tab.statusBarEl.hidden = Boolean(tab.connected);
}

function ensureTerminalInstanceForTab(tab: any) {
	if (tab.term) return;
	const stageEl = document.createElement('div');
	stageEl.className = 'vssh-terminal-stage';
	const statusBarEl = document.createElement('div');
	statusBarEl.className = 'status-strip';
	statusBarEl.hidden = true;
	const xtermHost = document.createElement('div');
	xtermHost.className = 'xterm-host';
	const container = document.createElement('div');
	container.style.width = '100%';
	container.style.height = '100%';
	xtermHost.append(container);
	stageEl.append(statusBarEl, xtermHost);

	tab.stageEl = stageEl;
	tab.statusBarEl = statusBarEl;
	tab.container = container;

	const theme = getTerminalTheme();
	container.style.background = theme.background;
	container.dataset.terminal = ghostty ? 'ghostty' : 'xterm';
	const TerminalCtor = ghostty?.Terminal ?? window.Terminal;
	const FitAddonCtor = ghostty?.FitAddon ?? window.FitAddon?.FitAddon;
	const term = new TerminalCtor({
		cursorBlink: true,
		cursorStyle: 'block',
		fontSize: window.innerWidth <= 768 ? Math.min(13, terminalPrefs.fontSize) : terminalPrefs.fontSize,
		lineHeight: terminalPrefs.lineHeight,
		fontFamily: getEffectiveTerminalFontFamily(),
		fontWeight: 'normal',
		fontWeightBold: 'bold',
		minimumContrastRatio: terminalPrefs.minimumContrastRatio,
		scrollback: 50000,
		// Codex requests key release events through this protocol, which puts escape
		// sequences between Korean syllables in xterm.js. Shift+Enter does not need it.
		vtExtensions: { kittyKeyboard: Boolean(ghostty) },
		theme
	});
	const fitAddon = FitAddonCtor ? new FitAddonCtor() : null;
	if (fitAddon) term.loadAddon(fitAddon);
	term.onData((data: any) => {
		// Reply to keyboard protocol queries only on the connection that sent them.
		sendInputToTerminalTab(tab, data, !/^\x1b\[\?\d+u$/.test(data));
	});
	term.onResize(({ cols, rows }: { cols: number; rows: number }) => {
		if (tab.ws?.readyState === 1) {
			tab.ws.send(JSON.stringify({ type: 'resize', cols, rows }));
		}
	});
	// Drag-select copies immediately (both onSelectionChange + trusted mouseup gesture)
	term.onSelectionChange(() => {
		const sel = term.getSelection();
		if (sel) void copyTextToClipboard(sel);
	});
	container.addEventListener('mouseup', () => {
		const sel = term.getSelection();
		if (sel) void copyTextToClipboard(sel);
	});
	// Register before the terminal opens. Ghostty Web listens for the wheel on the same element.
	forwardWheelToProgram(
		container,
		term,
		() => !terminalPrefs.mouseReporting && Boolean(tab.mouseFilter?.acceptsWheel()),
		data => sendInputToTerminalTab(tab, data, false)
	);
	const sendNewline = () => {
		// Use bracketed paste where supported. Otherwise encode Shift+Enter as CSI u.
		for (const target of getBroadcastTargetTabs(tab)) {
			const data = usesBracketedPaste(target) ? formatTerminalPastePayload('\n', true) : '\x1b[13;2u';
			sendInputToTerminalTab(target, data, false);
		}
	};
	const ime = ghostty ? createGhosttyImeAddon(sendNewline) : createTerminalImeAddon(sendNewline);
	// Ctrl+C copies when text is selected; Ctrl+V lets native paste fire (images + text even on HTTP); Ctrl+Shift+V reads clipboard API
	const allowTerminalKey = (e: any) => {
		if (e.type !== 'keydown') return !ime.composing;
		const enter = e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.keyCode === 13;
		if (enter) {
			return true;
		}
		const mod = e.ctrlKey || e.metaKey;
		const key = e.key.toLowerCase();
		if (mod && !e.shiftKey && !e.altKey && key === 'c' && term.hasSelection()) {
			void copyTextToClipboard(term.getSelection());
			term.clearSelection();
			return false;
		}
		if (mod && !e.shiftKey && !e.altKey && key === 'v') {
			const triggerAt = Date.now();
			setTimeout(() => {
				if ((tab._lastPasteHandledAt || 0) < triggerAt) {
					void pasteClipboardIntoTerminalTab(tab);
				}
			}, 60);
			return false;
		}
		if (mod && e.shiftKey && !e.altKey && key === 'v') {
			e.preventDefault();
			void pasteClipboardIntoTerminalTab(tab);
			return false;
		}
		if (e.altKey && !mod && !e.shiftKey && key === 'v') {
			e.preventDefault();
			void readClipboardPayload().then(payload => {
				if (payload?.kind === 'image') {
					void pasteImageBlobIntoTerminalTab(tab, payload.blob);
				} else {
					sendInputToTerminalTab(tab, '\x1bv');
				}
			});
			return false;
		}
		// Let the browser finish the composition. A shortcut such as Win+Shift+S
		// can otherwise make xterm send the text before the native compositionend.
		return !ime.composing && !e.isComposing;
	};
	// Ghostty treats true as handled and prevents default, including native paste.
	if (ghostty) {
		container.addEventListener('keydown', event => {
			if (!ime.composing && !event.isComposing && !allowTerminalKey(event)) event.stopImmediatePropagation();
		}, true);
	} else {
		term.attachCustomKeyEventHandler(allowTerminalKey);
	}
	tab.terminalImeAddon = ime;
	container.addEventListener('paste', e => {
		tab._lastPasteHandledAt = Date.now();
		const dt = e.clipboardData;
		if (!dt) return;
		const plainText = dt.getData('text/plain') || '';
		const imageFile = extractImageFromDataTransfer(dt);
		e.preventDefault();
		e.stopImmediatePropagation();
		if (shouldTreatAsImagePaste(Boolean(imageFile), plainText, imageFile?.name || '')) {
			void pasteImageBlobIntoTerminalTab(tab, imageFile);
		} else if (plainText) {
			pasteTextIntoTerminalTab(tab, plainText);
		}
	}, true);
	container.addEventListener('contextmenu', async e => {
		e.preventDefault();
		e.stopPropagation();
		const pane = findPaneContainingTab(state.vssh.layout, tab.tabId);
		if (pane) focusVsshPane(pane.id);
		await pasteClipboardIntoTerminalTab(tab);
		term.focus();
	});
	tab.term = term;
	tab.fitAddon = fitAddon;
}

function attachSshWebSocketEvents(tab: any, ws: WebSocket) {
	tab.ws = ws;
	tab.connected = false;
	syncSshTabStatusBar(tab);

	ws.addEventListener('open', () => {
		if (tab.term) ws.send(JSON.stringify({ type: 'resize', cols: tab.term.cols, rows: tab.term.rows }));
	});
	ws.addEventListener('message', (event: any) => {
		let msg;
		try { msg = JSON.parse(event.data); } catch { return; }
		if (msg.type === 'output' && tab.term) {
			// Programs such as tmux and Claude Code request mouse reporting, which stops drag selection.
			// The filter always runs, because it also tracks whether the program wants wheel events.
			tab.mouseFilter ??= createMouseReportingFilter();
			const filtered = tab.mouseFilter(msg.data);
			const data = terminalPrefs.mouseReporting ? msg.data : filtered;
			// Ghostty Web throws a RangeError when it is given an empty string.
			if (!data) return;
			if (ghostty && !tab.opened) {
				(tab.pendingOutput ??= []).push(data);
			} else {
				tab.term.write(data);
			}
		} else if (msg.type === 'status') {
			tab.status = msg.message || msg.state;
			tab.connected = msg.state === 'connected';
			syncSshTabStatusBar(tab);
		}
	});
	ws.addEventListener('close', () => {
		if (tab.ws !== ws) return;
		tab.connected = false;
		tab.status = '연결 종료됨';
		syncSshTabStatusBar(tab);
	});
}

export function openSshSocketForTab(tab: any, options: Record<string, any> = {}) {
	if (tab.ws) {
		try { tab.ws.close(); } catch { /* ignore */ }
	}
	ensureTerminalInstanceForTab(tab);
	const reconnectFlag = options.reconnect ? '&reconnect=1' : '';
	if (options.reconnect) tab.mouseFilter = undefined;
	if (options.reconnect && tab.term) {
		try { tab.term.reset(); } catch { /* ignore */ }
	}

	if (tab.isLocalWsl) {
		const base = new URL(state.localBridge.url || 'http://127.0.0.1:3081');
		const wsProto = base.protocol === 'https:' ? 'wss:' : 'ws:';
		const wsUrl = `${wsProto}//${base.host}/ws/wsl?target=${encodeURIComponent(tab.wslTarget || 'local')}&terminalId=${encodeURIComponent(tab.tabId)}&token=${encodeURIComponent(state.localBridge.token || '')}${reconnectFlag}`;
		attachSshWebSocketEvents(tab, new WebSocket(wsUrl));
		return;
	}

	if (tab.useLocalBridge) {
		tab.status = '로컬 브리지(127.0.0.1) 연결 준비 중...';
		tab.connected = false;
		syncSshTabStatusBar(tab);
		void prepareLocalBridgeSshSession(tab.sessionId).then(({ ticketId }) => {
			const base = new URL(state.localBridge.url || 'http://127.0.0.1:3081');
			const wsProto = base.protocol === 'https:' ? 'wss:' : 'ws:';
			const wsUrl = `${wsProto}//${base.host}/ws/ssh?ticketId=${encodeURIComponent(ticketId)}&terminalId=${encodeURIComponent(tab.tabId)}&token=${encodeURIComponent(state.localBridge.token || '')}${reconnectFlag}`;
			attachSshWebSocketEvents(tab, new WebSocket(wsUrl));
		}).catch(err => {
			tab.connected = false;
			tab.status = `로컬 브리지 오류: ${err.message}`;
			syncSshTabStatusBar(tab);
			toast(tab.status);
		});
		return;
	}

	const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
	const wsUrl = `${proto}//${location.host}/ws/ssh?sessionId=${encodeURIComponent(tab.sessionId)}&terminalId=${encodeURIComponent(tab.tabId)}${reconnectFlag}`;
	attachSshWebSocketEvents(tab, new WebSocket(wsUrl));
}
