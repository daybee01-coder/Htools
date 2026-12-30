import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import {
	isLocalSftpPaneShown,
	loadLocalFsDir,
	renderLocalFsEntries,
	syncLocalSftpPaneVisibility
} from '../sftp/local-explorer.ts';
import {
	createSftpFolderInline,
	loadSftpDir,
	parentPosixPath,
	renderSftpEntries,
	setSftpPanelVisible
} from '../sftp/remote-explorer.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { openLocalBridgeSetupModal } from './local-bridge.ts';
import { openSshSessionModal } from './session-modal.ts';
import { getVsshTabById, sendInputToTerminalTab } from './terminal.ts';
import { pasteClipboardIntoTerminalTab } from './terminal-paste.ts';
import {
	loadVsshTree,
	moveVsshTreeItem,
	pasteSshSession,
	promptNewSshFolder,
	renderVsshTree
} from './tree.ts';
import { syncLocalWslSessionsIntoTree } from './wsl.ts';

export function wireVsshEvents() {
	// ── VSsh, Remote File Editor & SFTP Explorer events ───────────────────
	qs('#vssh-add-session').addEventListener('click', () => openSshSessionModal(null, state.vssh.selectedFolderId || null));
	qs('#vssh-empty-add').addEventListener('click', () => openSshSessionModal(null, state.vssh.selectedFolderId || null));
	qs('#vssh-add-folder').addEventListener('click', (): any => void promptNewSshFolder(state.vssh.selectedFolderId || null));
	qs('#vssh-refresh-tree').addEventListener('click', (): any => void loadVsshTree().then(() => syncLocalWslSessionsIntoTree()));
	qs('#vssh-search').addEventListener('input', (e: any) => { state.vssh.search = e.target.value; renderVsshTree(); });
	const vsshTreeEl = qs('#vssh-tree');
	vsshTreeEl.addEventListener('click', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('.tree-row')) return;
		if (state.vssh.selectedFolderId || state.vssh.selectedSessionId) {
			state.vssh.selectedFolderId = null;
			state.vssh.selectedSessionId = null;
			renderVsshTree();
		}
	});
	const vsshRootDropZones = [vsshTreeEl, qs('#view-vssh .sidebar-title-bar')].filter(Boolean);
	for (const zone of vsshRootDropZones) {
		zone.addEventListener('dragover', (e: DragEvent) => {
			if (!state.vssh.draggingTreeItem) return;
			if (zone === vsshTreeEl && e.target instanceof Element && e.target.closest('.tree-row[data-vssh-folder-id]')) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = 'move';
			qsa('#view-vssh .drop-target').forEach(el => { if (el !== zone) el.classList.remove('drop-target'); });
			zone.classList.add('drop-target');
		});
		zone.addEventListener('dragleave', (e: DragEvent) => {
			if (e.target === zone) zone.classList.remove('drop-target');
		});
		zone.addEventListener('drop', (e: DragEvent) => {
			if (!state.vssh.draggingTreeItem) return;
			if (zone === vsshTreeEl && e.target instanceof Element && e.target.closest('.tree-row[data-vssh-folder-id]')) return;
			e.preventDefault();
			const dragging = state.vssh.draggingTreeItem;
			state.vssh.draggingTreeItem = null;
			qsa('#view-vssh .drop-target').forEach(el => el.classList.remove('drop-target'));
			void moveVsshTreeItem(dragging, null);
		});
	}
	vsshTreeEl.addEventListener('contextmenu', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('.tree-row')) return;
		e.preventDefault();
		e.stopPropagation();
		const items: any[] = [
			{ label: '새 세션 추가', onClick: () => openSshSessionModal() },
			{ label: '새 폴더', onClick: (): any => void promptNewSshFolder(null) }
		];
		if (state.vssh.clipboard?.session) items.push({ label: '세션 붙여넣기', onClick: (): any => void pasteSshSession(null) });
		items.push('divider', { label: '세션 목록 새로고침', onClick: (): any => void loadVsshTree() });
		showContextMenu(e.clientX, e.clientY, items);
	});
	qs('#sftp-close-panel').addEventListener('click', () => setSftpPanelVisible(false));
	qsa('#vssh-mobile-keys [data-seq]').forEach(btn => {
		btn.addEventListener('click', () => {
			const tab = getVsshTabById(state.vssh.activeTabId);
			if (!tab || tab.kind !== 'ssh') return;
			const seq = btn.dataset.seq.replace(/\\x([0-9a-fA-F]{2})/g, (_m: string, h: any) => String.fromCharCode(parseInt(h, 16))).replace(/\\t/g, '\t');
			sendInputToTerminalTab(tab, seq);
			tab.term?.focus();
		});
	});
	qs('#vssh-paste-btn').addEventListener('click', async () => {
		const tab = getVsshTabById(state.vssh.activeTabId);
		if (!tab || tab.kind !== 'ssh') return;
		await pasteClipboardIntoTerminalTab(tab);
		tab.term?.focus();
	});
	qs('#sftp-toggle-local').addEventListener('click', () => {
		if (!state.localBridge.token) {
			openLocalBridgeSetupModal('내 PC 로컬 탐색기를 열려면 로컬 브리지(127.0.0.1:3081)를 먼저 연결하세요.', {
				openWslAfter: false,
				onConnected: () => {
					state.vssh.localPaneVisible = true;
					localStorage.setItem('htools.sftp.localVisible', '1');
					syncLocalSftpPaneVisibility(true);
				}
			});
			return;
		}
		state.vssh.localPaneVisible = !state.vssh.localPaneVisible;
		localStorage.setItem('htools.sftp.localVisible', state.vssh.localPaneVisible ? '1' : '0');
		syncLocalSftpPaneVisibility(true);
	});
	qs('#sftp-toggle-hidden').addEventListener('click', (e: MouseEvent) => {
		state.vssh.sftpShowHidden = !state.vssh.sftpShowHidden;
		(e.currentTarget as HTMLElement).classList.toggle('active', state.vssh.sftpShowHidden);
		renderSftpEntries();
		if (isLocalSftpPaneShown()) renderLocalFsEntries();
	});
	qs('#sftp-up').addEventListener('click', () => {
		const cur = qs('#sftp-path').value || '/';
		void loadSftpDir(parentPosixPath(cur));
	});
	qs('#sftp-path').addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Enter') void loadSftpDir(qs('#sftp-path').value); });
	qs('#sftp-refresh').addEventListener('click', () => {
		void loadSftpDir(qs('#sftp-path').value);
		if (isLocalSftpPaneShown()) void loadLocalFsDir(state.vssh.localPath);
	});
	qs('#sftp-mkdir').addEventListener('click', (): any => void createSftpFolderInline());
}
