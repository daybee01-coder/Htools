import { api } from '../core/api.ts';
import { state } from '../core/state.ts';
import { DB_SESSION_STORAGE_KEY, setDbSessionRestored } from '../dbconn/session-state.ts';
import { setSftpPanelVisible } from '../sftp/remote-explorer.ts';
import { bridgeApi, prepareLocalBridgeSshSession } from './local-bridge.ts';
import { addTabToPane, findPaneContainingTab, getAllPanes } from './pane-layout.ts';
import { createRemoteFileStageElement } from './remote-file.ts';
import { openSshSocketForTab } from './terminal.ts';
import { activateSshTab, renderVsshWorkspace } from './workspace.ts';

export const VSSH_SESSION_STORAGE_KEY = 'htools.vssh.sessionState';

export function persistVsshSessionState() {
	try {
		if (!state.vssh.tabs.length) {
			sessionStorage.removeItem(VSSH_SESSION_STORAGE_KEY);
		sessionStorage.removeItem(DB_SESSION_STORAGE_KEY);
		state.dbconn.connectedProfileIds.clear();
		state.dbconn.catalogs.clear();
		state.dbconn.expandedProfiles.clear();
		state.dbconn.activeProfileId = null;
		setDbSessionRestored(false);
			return;
		}
		const payload = {
			tabs: state.vssh.tabs.map(t => ({
				tabId: t.tabId,
				kind: t.kind,
				isLocalHost: Boolean(t.isLocalHost),
				isLocalWsl: Boolean(t.isLocalWsl),
				useLocalBridge: Boolean(t.useLocalBridge),
				wslTarget: t.wslTarget || null,
				sessionId: t.sessionId,
				sessionTitle: t.sessionTitle || t.title,
				title: t.title,
				remotePath: t.remotePath || null
			})),
			layout: state.vssh.layout,
			activePaneId: state.vssh.activePaneId,
			activeTabId: state.vssh.activeTabId,
			broadcastTabIds: [...state.vssh.broadcastTabIds],
			sftpVisible: state.vssh.sftpVisible,
			sftpPaths: [...state.vssh.sftpPathBySession.entries()]
		};
		sessionStorage.setItem(VSSH_SESSION_STORAGE_KEY, JSON.stringify(payload));
	} catch { /* ignore storage quota errors */ }
}

export function connectPendingRestoredWslTabs() {
	if (!state.localBridge.token) return;
	for (const tab of state.vssh.tabs) {
		if (tab.kind === 'ssh' && (tab.isLocalWsl || tab.useLocalBridge) && tab._awaitingBridge) {
			tab._awaitingBridge = false;
			openSshSocketForTab(tab);
		}
	}
}

export async function restoreVsshSessionState() {
	if (state.vssh.tabs.length) return;
	let saved = null;
	try {
		const raw = sessionStorage.getItem(VSSH_SESSION_STORAGE_KEY);
		if (raw) saved = JSON.parse(raw);
	} catch { /* ignore */ }
	if (!saved || !Array.isArray(saved.tabs) || !saved.tabs.length) return;

	if (Array.isArray(saved.sftpPaths)) {
		for (const [sid, p] of saved.sftpPaths) {
			if (typeof sid === 'string' && typeof p === 'string') {
				state.vssh.sftpPathBySession.set(sid, p);
			}
		}
	}

	const validSessionIds = new Set(state.vssh.sessions.map(s => s.id));
	const restoredTabs: any[] = [];
	for (const item of saved.tabs) {
		if (!item || typeof item.tabId !== 'string') continue;
		if (item.kind === 'ssh') {
			if (!item.isLocalWsl && !validSessionIds.has(item.sessionId)) continue;
			const liveSession = state.vssh.sessions.find(s => s.id === item.sessionId);
			const useLocalBridge = Boolean(item.useLocalBridge ?? liveSession?.useLocalBridge);
			const tab = {
				tabId: item.tabId,
				kind: 'ssh',
				isLocalWsl: Boolean(item.isLocalWsl),
				useLocalBridge,
				wslTarget: item.wslTarget || null,
				sessionId: item.sessionId,
				sessionTitle: item.sessionTitle || item.title,
				title: item.title,
				ws: null as any,
				term: null as any,
				fitAddon: null as any,
				container: null as any,
				stageEl: null as any,
				statusBarEl: null as any,
				status: '세션 복구 중...',
				connected: false,
				_awaitingBridge: Boolean((item.isLocalWsl || useLocalBridge) && !state.localBridge.token)
			};
			restoredTabs.push(tab);
		} else if (item.kind === 'file' && item.remotePath) {
			if (!item.isLocalHost && !item.isLocalWsl && !validSessionIds.has(item.sessionId)) continue;
			if (item.isLocalHost && !state.localBridge.token) continue;
			const liveSession = state.vssh.sessions.find(s => s.id === item.sessionId);
			const useLocalBridge = Boolean(item.useLocalBridge ?? liveSession?.useLocalBridge);
			try {
				let content = '';
				if (item.isLocalHost) {
					({ content } = await bridgeApi(`/api/local-fs/read-text?path=${encodeURIComponent(item.remotePath)}`));
				} else if (item.isLocalWsl) {
					if (state.localBridge.token) {
						({ content } = await bridgeApi(`/api/fs/read-text?target=${encodeURIComponent(item.wslTarget)}&path=${encodeURIComponent(item.remotePath)}`));
					}
				} else if (useLocalBridge) {
					if (state.localBridge.token) {
						const { session } = await prepareLocalBridgeSshSession(item.sessionId);
						({ content } = await bridgeApi('/api/ssh/sftp/read-text', { method: 'POST', body: { session, path: item.remotePath } }));
					}
				} else {
					({ content } = await api(`/api/vssh/sftp/read-text?sessionId=${encodeURIComponent(item.sessionId)}&path=${encodeURIComponent(item.remotePath)}`));
				}
				const tab = {
					tabId: item.tabId,
					kind: 'file',
					isLocalHost: Boolean(item.isLocalHost),
					isLocalWsl: Boolean(item.isLocalWsl),
					useLocalBridge,
					wslTarget: item.wslTarget || null,
					sessionId: item.sessionId,
					sessionTitle: item.sessionTitle || item.title,
					title: item.title,
					remotePath: item.remotePath,
					savedContent: content,
					content,
					dirty: false,
					fileStageEl: null as any,
					fileTextareaEl: null as any,
					fileDirtyEl: null as any
				};
				createRemoteFileStageElement(tab);
				restoredTabs.push(tab);
			} catch { /* skip unreadable remote file */ }
		}
	}

	if (!restoredTabs.length) {
		sessionStorage.removeItem(VSSH_SESSION_STORAGE_KEY);
		sessionStorage.removeItem(DB_SESSION_STORAGE_KEY);
		state.dbconn.connectedProfileIds.clear();
		state.dbconn.catalogs.clear();
		state.dbconn.expandedProfiles.clear();
		state.dbconn.activeProfileId = null;
		setDbSessionRestored(false);
		return;
	}

	state.vssh.tabs = restoredTabs;
	const restoredIdSet = new Set(restoredTabs.map(t => t.tabId));

	// Restore layout tree if valid; otherwise place tabs into a single pane
	let layoutValid = false;
	if (saved.layout) {
		const panes = getAllPanes(saved.layout);
		for (const p of panes) {
			p.tabIds = (p.tabIds || []).filter((id: string) => restoredIdSet.has(id));
			if (!p.tabIds.includes(p.activeTabId)) p.activeTabId = p.tabIds[0] || null;
		}
		const placed = new Set(panes.flatMap(p => p.tabIds));
		if (panes.length && panes.every(p => p.tabIds.length > 0) && placed.size === restoredTabs.length) {
			state.vssh.layout = saved.layout;
			layoutValid = true;
		}
	}
	if (!layoutValid) {
		state.vssh.layout = null;
		for (const t of restoredTabs) {
			const added = addTabToPane(state.vssh.layout, state.vssh.activePaneId, t.tabId);
			state.vssh.layout = added.root;
			state.vssh.activePaneId = added.paneId;
		}
	}

	state.vssh.broadcastTabIds = new Set(
		(saved.broadcastTabIds || []).filter((id: string) => restoredIdSet.has(id))
	);

	for (const tab of restoredTabs) {
		if (tab.kind === 'ssh' && !tab._awaitingBridge) {
			openSshSocketForTab(tab);
		}
	}

	const targetTabId = restoredIdSet.has(saved.activeTabId) ? saved.activeTabId : restoredTabs[0].tabId;
	const targetPane = findPaneContainingTab(state.vssh.layout, targetTabId) || getAllPanes(state.vssh.layout)[0];
	state.vssh.activePaneId = targetPane?.id || null;
	state.vssh.activeTabId = targetTabId;

	renderVsshWorkspace();
	activateSshTab(targetTabId, state.vssh.activePaneId);
	if (saved.sftpVisible) {
		setSftpPanelVisible(true);
	}
	persistVsshSessionState();
}
