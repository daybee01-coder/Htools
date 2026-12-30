import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { createLocalFsFolderInline, loadLocalFsDir, renderLocalFsEntries } from './local-explorer.ts';
import {
	createSftpFolderInline,
	getActiveSftpSession,
	getCurrentSftpPath,
	loadSftpDir,
	renderSftpEntries,
	uploadFilesToRemoteDir
} from './remote-explorer.ts';
import { downloadRemotePathsToLocalDir, uploadLocalPathsToRemoteDir } from './transfer.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi } from '../vssh/local-bridge.ts';

export function wireLocalExplorerEvents() {
	// Local PC Explorer events
	qs('#local-fs-up').addEventListener('click', () => {
		if (state.vssh.localParentPath) void loadLocalFsDir(state.vssh.localParentPath);
	});
	qs('#local-fs-path').addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Enter') void loadLocalFsDir(qs('#local-fs-path').value); });
	qs('#local-fs-mkdir').addEventListener('click', (): any => void createLocalFsFolderInline());
	qs('#local-fs-refresh').addEventListener('click', (): any => void loadLocalFsDir(state.vssh.localPath));
	qs('#local-fs-open-explorer').addEventListener('click', () => {
		const targetPath = qs('#local-fs-path').value.trim() || state.vssh.localPath || '.';
		void bridgeApi('/api/local-fs/open-explorer', { method: 'POST', body: { path: targetPath } }).catch(err => toast(err.message));
	});
	qsa('#local-fs-cols [data-local-sort]').forEach(col => {
		col.addEventListener('click', () => {
			const by = col.dataset.localSort;
			if (state.vssh.localSort.by === by) {
				state.vssh.localSort.direction = state.vssh.localSort.direction === 'asc' ? 'desc' : 'asc';
			} else {
				state.vssh.localSort = { by, direction: 'asc' };
			}
			renderLocalFsEntries();
		});
	});
	qs('#local-fs-list').addEventListener('dragover', (e: DragEvent) => {
		if (state.vssh.sftpDraggingPaths.length) {
			e.preventDefault();
			qs('#local-fs-list').classList.add('drop-target');
		}
	});
	qs('#local-fs-list').addEventListener('dragleave', (e: DragEvent) => {
		if (e.target === qs('#local-fs-list')) qs('#local-fs-list').classList.remove('drop-target');
	});
	qs('#local-fs-list').addEventListener('drop', async (e: DragEvent) => {
		qs('#local-fs-list').classList.remove('drop-target');
		if (!state.vssh.sftpDraggingPaths.length) return;
		e.preventDefault();
		const ctx = getActiveSftpSession();
		const paths = [...state.vssh.sftpDraggingPaths];
		state.vssh.sftpDraggingPaths = [];
		await downloadRemotePathsToLocalDir(ctx, paths, state.vssh.localPath);
	});
	qs('#local-fs-list').addEventListener('contextmenu', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('.sftp-row')) return;
		e.preventDefault();
		e.stopPropagation();
		showContextMenu(e.clientX, e.clientY, [
			{ label: 'OS 파일 탐색기에서 열기', onClick: (): any => void bridgeApi('/api/local-fs/open-explorer', { method: 'POST', body: { path: state.vssh.localPath || '.' } }).catch(err => toast(err.message)) },
			{ label: '새 폴더', onClick: (): any => void createLocalFsFolderInline() },
			{ label: '새로고침', shortcut: 'F5', onClick: (): any => void loadLocalFsDir(state.vssh.localPath) }
		]);
	});
	qsa('#sftp-cols [data-sftp-sort]').forEach(col => {
		col.addEventListener('click', () => {
			const by = col.dataset.sftpSort;
			if (state.vssh.sftpSort.by === by) {
				state.vssh.sftpSort.direction = state.vssh.sftpSort.direction === 'asc' ? 'desc' : 'asc';
			} else {
				state.vssh.sftpSort = { by, direction: 'asc' };
			}
			renderSftpEntries();
		});
	});
	qs('#sftp-list').addEventListener('dragover', (e: DragEvent) => {
		if (state.vssh.localDraggingPaths.length || e.dataTransfer?.types?.includes('Files')) {
			e.preventDefault();
			qs('#sftp-list').classList.add('drop-target');
		}
	});
	qs('#sftp-list').addEventListener('dragleave', (e: DragEvent) => {
		if (e.target === qs('#sftp-list')) qs('#sftp-list').classList.remove('drop-target');
	});
	qs('#sftp-list').addEventListener('drop', async (e: DragEvent) => {
		qs('#sftp-list').classList.remove('drop-target');
		const ctx = getActiveSftpSession();
		if (!ctx) return;
		if (state.vssh.localDraggingPaths.length) {
			e.preventDefault();
			const localPaths = [...state.vssh.localDraggingPaths];
			state.vssh.localDraggingPaths = [];
			await uploadLocalPathsToRemoteDir(ctx, localPaths, getCurrentSftpPath(ctx.sessionId));
			return;
		}
		if (!e.dataTransfer?.files?.length) return;
		e.preventDefault();
		try {
			await uploadFilesToRemoteDir(ctx, getCurrentSftpPath(ctx.sessionId), e.dataTransfer.files);
		} catch (err) {
			toast(err.message);
		}
	});
	qs('#sftp-list').addEventListener('contextmenu', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('.sftp-row')) return;
		e.preventDefault();
		e.stopPropagation();
		showContextMenu(e.clientX, e.clientY, [
			{ label: '새 폴더', onClick: (): any => void createSftpFolderInline() },
			{ label: '새로고침', shortcut: 'F5', onClick: (): any => void loadSftpDir(qs('#sftp-path').value) }
		]);
	});
	qs('#sftp-upload-input').addEventListener('change', async (e: any) => {
		const ctx = getActiveSftpSession();
		const files = e.target.files;
		if (!ctx || !files?.length) return;
		try {
			await uploadFilesToRemoteDir(ctx, getCurrentSftpPath(ctx.sessionId), files);
		} catch (err) {
			toast(err.message);
		} finally {
			e.target.value = '';
		}
	});
}
