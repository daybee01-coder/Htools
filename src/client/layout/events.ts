import { enterApp, showAuthScreen } from '../auth/auth.ts';
import { api, setUnauthorizedHandler } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { isLightThemeActive } from '../core/theme.ts';
import { closeSqlAutocomplete } from '../dbconn/autocomplete.ts';
import { renderActiveResultTab, setDbResultsVisible } from '../dbconn/results.ts';
import { getActiveSqlTab } from '../dbconn/sql-tabs.ts';
import { closeStatusbarPickerMenu } from '../dbconn/statusbar.ts';
import { closeDrawer } from './drawer.ts';
import { activeTab, setTabSwitchHandlers, switchTab, syncLayoutControls } from './navigation.ts';
import { attachHorizontalSplitter, initSidebarSplitters } from './splitters.ts';
import { applyTheme } from './theme.ts';
import { loadSettingsInfo } from '../settings/settings.ts';
import {
	beginLocalFsInlineRename,
	deleteLocalFsEntries,
	getSortedVisibleLocalEntries,
	initLocalFsColumnResizers,
	initSftpDualSplitter,
	loadLocalFsDir,
	openLocalFileInMainPanel,
	renderLocalFsEntries
} from '../sftp/local-explorer.ts';
import {
	beginSftpInlineRename,
	deleteSftpEntries,
	getActiveSftpSession,
	getCurrentSftpPath,
	getSortedVisibleSftpEntries,
	initSftpColumnResizers,
	loadSftpDir,
	openRemoteFileInMainPanel,
	parentPosixPath,
	renderSftpEntries,
	setSftpPanelVisible
} from '../sftp/remote-explorer.ts';
import { hideContextMenu } from '../ui/context-menu.ts';
import { applyModalPosition, closeModal, initModalDragging } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { clampVsmmFloatingWindows } from '../vsmm/floating-windows.ts';
import { checkVsmmExternalChangesOnFocus, deleteVsmmNote } from '../vsmm/note-tabs.ts';
import { openRemindedVsmmNote, refreshVsmmReminders, vsmmReminderChannel } from '../vsmm/reminders.ts';
import {
	beginVsmmInline,
	duplicateVsmmNotes,
	loadVsmmTree,
	pasteVsmmNotes,
	renderVsmmTree
} from '../vsmm/tree.ts';
import { bridgeApi } from '../vssh/local-bridge.ts';
import { VSSH_SESSION_STORAGE_KEY } from '../vssh/session-state.ts';
import { connectSshSession, fitActiveSshTerminal } from '../vssh/terminal.ts';
import { renderVsshWorkspace } from '../vssh/workspace.ts';

function toggleDrawer() {
	const sidebar = qs(`.sidebar[data-drawer="${activeTab}"]`);
	if (!sidebar) return;
	const open = !sidebar.classList.contains('drawer-open');
	closeDrawer();
	if (open) {
		sidebar.classList.add('drawer-open');
		const backdrop = qs('#drawer-backdrop');
		backdrop.hidden = false;
		backdrop.classList.add('open');
	}
}

function toggleSidebar() {
	if (!qs(`.sidebar[data-drawer="${activeTab}"]`)) return;
	if (window.innerWidth <= 768) {
		toggleDrawer();
		return;
	}
	state.layout.sidebarVisible = !state.layout.sidebarVisible;
	syncLayoutControls();
	fitActiveSshTerminal();
}

function toggleBottomPanel() {
	if (activeTab === 'vssh') {
		if (!state.vssh.tabs.length) {
			toast('먼저 SSH 세션에 연결하세요.');
			return;
		}
		setSftpPanelVisible(!state.vssh.sftpVisible);
	} else if (activeTab === 'dbconn') {
		setDbResultsVisible(!state.dbconn.resultsVisible);
	}
}

export function wireShellEvents() {
	// 부팅과 첫 API 호출 전에 등록해야 한다.
	setUnauthorizedHandler(() => showAuthScreen(state.auth.initialized));
	setTabSwitchHandlers({
		leaveDbconn() {
			closeSqlAutocomplete();
			closeStatusbarPickerMenu();
		},
		enterVssh: fitActiveSshTerminal,
		enterSettings: () => void loadSettingsInfo()
	});

	// Suppress browser right-click menu outside text inputs; each pane supplies its own internal menu
	document.addEventListener('contextmenu', e => {
		const target = e.target instanceof Element ? e.target : null;
		if (target && target.matches('input, textarea, select')) {
			return;
		}
		e.preventDefault();
	});

	// Auth form
	qs('#auth-form').addEventListener('submit', async (e: any) => {
		e.preventDefault();
		const pw = qs('#auth-password').value;
		const confirmPw = qs('#auth-confirm').value;
		const errEl = qs('#auth-error');
		errEl.hidden = true;
		if (!state.auth.initialized && pw !== confirmPw) {
			errEl.textContent = '마스터 암호가 서로 일치하지 않습니다.';
			errEl.hidden = false;
			return;
		}
		try {
			await api(state.auth.initialized ? '/api/auth/unlock' : '/api/auth/setup', {
				method: 'POST',
				body: { masterPassword: pw }
			});
			await enterApp();
		} catch (err) {
			errEl.textContent = err.message;
			errEl.hidden = false;
		}
	});

	// Navigation & theme & lock
	qsa('[data-tab]').forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
	qs('#btn-drawer-toggle').addEventListener('click', toggleDrawer);
	qs('#drawer-backdrop').addEventListener('click', closeDrawer);
	const toggleTheme = () => applyTheme(isLightThemeActive() ? 'dark' : 'light');
	qs('#btn-theme').addEventListener('click', toggleTheme);
	qs('#btn-theme-mobile').addEventListener('click', toggleTheme);

	const doLock = async () => {
		await api('/api/auth/lock', { method: 'POST' }).catch((): undefined => undefined);
		if (state.localBridge.token) {
			await bridgeApi('/api/wsl/close', { method: 'POST', body: {} }).catch((): undefined => undefined);
			await bridgeApi('/api/ssh/close', { method: 'POST', body: {} }).catch((): undefined => undefined);
		}
		state.vssh.tabs.forEach(t => {
			try { t.ws?.close(); } catch { /* ignore */ }
			try { t.term?.dispose(); } catch { /* ignore */ }
		});
		state.vssh.tabs = [];
		state.vssh.layout = null;
		state.vssh.activePaneId = null;
		state.vssh.activeTabId = null;
		state.vssh.broadcastTabIds.clear();
		try { sessionStorage.removeItem(VSSH_SESSION_STORAGE_KEY); } catch { /* ignore */ }
		renderVsshWorkspace();
		showAuthScreen(true);
	};
	qs('#btn-lock').addEventListener('click', doLock);
	qs('#btn-lock-mobile').addEventListener('click', doLock);

	// Top-right layout controls (Sidebar toggle Ctrl+B, Bottom Panel toggle Ctrl+J)
	qsa('[data-layout-toggle="sidebar"]').forEach(btn => btn.addEventListener('click', toggleSidebar));
	qsa('[data-layout-toggle="panel"]').forEach(btn => btn.addEventListener('click', toggleBottomPanel));
	navigator.windowControlsOverlay?.addEventListener?.('geometrychange', () => {
		fitActiveSshTerminal();
		clampVsmmFloatingWindows();
	});

	// Splitters (Sidebar width + Bottom panel heights + Favorites section)
	initSidebarSplitters();
	initSftpColumnResizers();
	initLocalFsColumnResizers();
	initSftpDualSplitter();
	attachHorizontalSplitter(qs('#vsmm-fav-splitter'), qs('#vsmm-fav-section'), qs('#vsmm-sections'), { fromBottom: false, minPx: 54, defaultPx: 110, storageKey: 'htools.vsmm.favHeight' });
	attachHorizontalSplitter(qs('#vssh-panel-splitter'), qs('#vssh-sftp-panel'), qs('#vssh-split'), { fromBottom: true, minPx: 100, defaultPx: 260, storageKey: 'htools.vssh.panelHeight', onResize: fitActiveSshTerminal });
	attachHorizontalSplitter(qs('#db-panel-splitter'), qs('#db-results-panel'), qs('#db-split'), { fromBottom: true, minPx: 100, defaultPx: 260, storageKey: 'htools.dbconn.panelHeight' });

	// Automatically refit xterm on any container size change (eliminates bottom black gap)
	if (typeof ResizeObserver !== 'undefined') {
		const termRo = new ResizeObserver(() => fitActiveSshTerminal());
		termRo.observe(qs('#vssh-panes-root'));
	}

	// Focus-out -> Focus-in VSMM external change check (only triggers on real server rev change)
	window.addEventListener('pagehide', () => {
		const tab = getActiveSqlTab();
		if (tab?.dirty && tab.id) {
			tab.sql = qs('#db-sql').value;
			try {
				fetch(`/api/dbconn/sql-files/${encodeURIComponent(tab.id)}`, {
					method: 'PUT',
					credentials: 'include',
					keepalive: true,
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ sql: tab.sql, title: tab.title, profileId: tab.profileId ?? null })
				}).catch((): undefined => undefined);
			} catch { /* ignore */ }
		}
	});
	window.addEventListener('blur', () => { state.vsmm.wasBlurred = true; });
	window.addEventListener('focus', () => {
		void refreshVsmmReminders();
		if (state.vsmm.wasBlurred) {
			state.vsmm.wasBlurred = false;
			void checkVsmmExternalChangesOnFocus();
		}
	});
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden) void refreshVsmmReminders();
		if (document.hidden) state.vsmm.wasBlurred = true;
		else if (state.vsmm.wasBlurred) {
			state.vsmm.wasBlurred = false;
			void checkVsmmExternalChangesOnFocus();
		}
	});
	vsmmReminderChannel?.addEventListener('message', () => void refreshVsmmReminders());
	navigator.serviceWorker?.addEventListener('message', event => {
		if (event.data?.type === 'vsmm-reminder-open' && typeof event.data.uid === 'string') {
			if (state.auth.unlocked) {
				void openRemindedVsmmNote(event.data.uid);
			} else {
				const url = new URL(location.href);
				url.searchParams.set('reminder', event.data.uid);
				history.replaceState(history.state, '', url);
			}
		}
	});

	// Modal (draggable, never closes on outside click) & Context menu dismiss + Esc close
	initModalDragging();
	qs('#modal-close').addEventListener('click', closeModal);
	document.addEventListener('click', hideContextMenu);
	window.addEventListener('resize', () => {
		fitActiveSshTerminal();
		if (!qs('#modal-backdrop').hidden) applyModalPosition();
	});

	// Global keyboard shortcuts
	window.addEventListener('keydown', e => {
		if (e.key === 'Escape') {
			if (!qs('#context-menu').hidden) { hideContextMenu(); return; }
			if (!qs('#modal-backdrop').hidden) { qs('#modal-close').click(); return; }
		}
		const target = e.target instanceof Element ? e.target : null;
		const inEditable = target && (target.matches('input, textarea, select') || Boolean(target.closest('[contenteditable="true"]')));

		if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
			if (e.key.toLowerCase() === 'b' && !inEditable) { e.preventDefault(); toggleSidebar(); return; }
			if (e.key.toLowerCase() === 'j' && !inEditable) { e.preventDefault(); toggleBottomPanel(); return; }
		}
		if (inEditable) return;

		if (activeTab === 'vsmm' && !state.vsmm.inlineEdit) {
			const selId = state.vsmm.selectedId || state.vsmm.activeNote?.id;
			const item = selId ? state.vsmm.noteById.get(selId) : null;
			if (e.key === 'F2' && item) { e.preventDefault(); beginVsmmInline('rename', item.id); }
			else if (e.key === 'Delete' && item) { e.preventDefault(); void deleteVsmmNote(item); }
			else if (e.key === 'F5') { e.preventDefault(); void loadVsmmTree(); }
			else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && item) { e.preventDefault(); void duplicateVsmmNotes([item.id]); }
			else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && item) { e.preventDefault(); state.vsmm.clipboard = { mode: 'copy', ids: [item.id] }; renderVsmmTree(); }
			else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && item) { e.preventDefault(); state.vsmm.clipboard = { mode: 'cut', ids: [item.id] }; renderVsmmTree(); }
			else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && state.vsmm.clipboard) { e.preventDefault(); void pasteVsmmNotes(e.shiftKey ? null : (item?.id ?? null)); }
		} else if (activeTab === 'vssh' && document.activeElement === qs('#vssh-tree')) {
			if (e.key === 'Enter' && state.vssh.selectedSessionId) {
				const s = state.vssh.sessions.find(x => x.id === state.vssh.selectedSessionId);
				if (s) { e.preventDefault(); connectSshSession(s); }
			}
		} else if (activeTab === 'vssh' && state.vssh.sftpVisible && document.activeElement === qs('#sftp-list') && !state.vssh.sftpRenamingPath) {
			const visible = getSortedVisibleSftpEntries();
			const selectedEntries = visible.filter(v => state.vssh.sftpSelectedPaths.has(v.path));
			const ctx = getActiveSftpSession();
			if (e.key === 'F5') { e.preventDefault(); void loadSftpDir(qs('#sftp-path').value); }
			else if (e.key === 'Backspace' && ctx) { e.preventDefault(); void loadSftpDir(parentPosixPath(getCurrentSftpPath(ctx.sessionId))); }
			else if (e.key === 'F2' && selectedEntries.length === 1) { e.preventDefault(); beginSftpInlineRename(selectedEntries[0]); }
			else if (e.key === 'Delete' && selectedEntries.length) { e.preventDefault(); void deleteSftpEntries(selectedEntries); }
			else if (e.key === 'Enter' && selectedEntries.length === 1 && ctx) {
				e.preventDefault();
				const item = selectedEntries[0];
				if (item.isDirectory) void loadSftpDir(item.path);
				else void openRemoteFileInMainPanel(ctx, item);
			} else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
				e.preventDefault();
				state.vssh.sftpSelectedPaths = new Set(visible.map(v => v.path));
				renderSftpEntries();
			}
		} else if (activeTab === 'vssh' && state.vssh.sftpVisible && document.activeElement === qs('#local-fs-list') && !state.vssh.localRenamingPath) {
			const visible = getSortedVisibleLocalEntries();
			const selectedEntries = visible.filter(v => state.vssh.localSelectedPaths.has(v.path));
			if (e.key === 'F5') { e.preventDefault(); void loadLocalFsDir(state.vssh.localPath); }
			else if (e.key === 'Backspace' && state.vssh.localParentPath) { e.preventDefault(); void loadLocalFsDir(state.vssh.localParentPath); }
			else if (e.key === 'F2' && selectedEntries.length === 1) { e.preventDefault(); beginLocalFsInlineRename(selectedEntries[0]); }
			else if (e.key === 'Delete' && selectedEntries.length) { e.preventDefault(); void deleteLocalFsEntries(selectedEntries); }
			else if (e.key === 'Enter' && selectedEntries.length === 1) {
				e.preventDefault();
				const item = selectedEntries[0];
				if (item.isDirectory) void loadLocalFsDir(item.path);
				else void openLocalFileInMainPanel(item);
			} else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
				e.preventDefault();
				state.vssh.localSelectedPaths = new Set(visible.map(v => v.path));
				renderLocalFsEntries();
			}
		} else if (activeTab === 'dbconn' && document.activeElement === qs('#db-result-wrap')) {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
				e.preventDefault();
				const tab = state.dbconn.resultTabs.find(t => t.id === state.dbconn.activeResultTabId);
				if (tab?.result?.rows) {
					tab.selectedRows = new Set(tab.result.rows.map((_: any, i: number) => i));
					renderActiveResultTab();
				}
			}
		}
	});
}
