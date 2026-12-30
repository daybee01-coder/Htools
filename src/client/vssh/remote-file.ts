import { api } from '../core/api.ts';
import { state } from '../core/state.ts';
import { isLocalSftpPaneShown, loadLocalFsDir } from '../sftp/local-explorer.ts';
import { getActiveSftpSession, getCurrentSftpPath, loadSftpDir } from '../sftp/remote-explorer.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi, prepareLocalBridgeSshSession } from './local-bridge.ts';
import { updateVsshPaneTabBars } from './workspace.ts';

export function createRemoteFileStageElement(tab: any) {
	const stage = document.createElement('div');
	stage.className = 'vssh-file-stage';
	const bar = document.createElement('div');
	bar.className = 'remote-file-bar';
	const pathSpan = document.createElement('span');
	pathSpan.className = 'muted';
	pathSpan.textContent = `${tab.sessionTitle} : ${tab.remotePath}`;
	const rightRow = document.createElement('div');
	rightRow.className = 'btn-row';
	const dirtyDot = document.createElement('span');
	dirtyDot.className = 'dirty-dot';
	dirtyDot.textContent = '● 저장 안 됨';
	dirtyDot.hidden = !tab.dirty;
	const saveBtn = document.createElement('button');
	saveBtn.type = 'button';
	saveBtn.className = 'btn small primary';
	saveBtn.textContent = '저장 (Ctrl+S)';
	saveBtn.addEventListener('click', () => void saveRemoteFileTab(tab));
	rightRow.append(dirtyDot, saveBtn);
	bar.append(pathSpan, rightRow);

	const ta = document.createElement('textarea');
	ta.className = 'code-textarea';
	ta.spellcheck = false;
	ta.value = tab.content;
	ta.addEventListener('input', () => {
		tab.content = ta.value;
		tab.dirty = tab.content !== tab.savedContent;
		dirtyDot.hidden = !tab.dirty;
		updateVsshPaneTabBars();
	});
	ta.addEventListener('keydown', e => {
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
			e.preventDefault();
			void saveRemoteFileTab(tab);
		} else if (e.key === 'Tab') {
			e.preventDefault();
			const start = ta.selectionStart;
			const end = ta.selectionEnd;
			ta.value = `${ta.value.slice(0, start)}\t${ta.value.slice(end)}`;
			ta.selectionStart = ta.selectionEnd = start + 1;
			ta.dispatchEvent(new Event('input'));
		}
	});
	stage.append(bar, ta);
	tab.fileStageEl = stage;
	tab.fileTextareaEl = ta;
	tab.fileDirtyEl = dirtyDot;
	return stage;
}

export async function saveRemoteFileTab(tab: any) {
	if (!tab || tab.kind !== 'file') return true;
	if (tab.fileTextareaEl) {
		tab.content = tab.fileTextareaEl.value;
	}
	try {
		if (tab.isLocalHost) {
			await bridgeApi('/api/local-fs/write-text', {
				method: 'POST',
				body: { path: tab.remotePath, content: tab.content }
			});
		} else if (tab.isLocalWsl) {
			await bridgeApi('/api/fs/write-text', {
				method: 'POST',
				body: { target: tab.wslTarget, path: tab.remotePath, content: tab.content }
			});
		} else if (tab.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(tab.sessionId);
			await bridgeApi('/api/ssh/sftp/write-text', {
				method: 'POST',
				body: { session, path: tab.remotePath, content: tab.content }
			});
		} else {
			await api('/api/vssh/sftp/write-text', {
				method: 'POST',
				body: { sessionId: tab.sessionId, path: tab.remotePath, content: tab.content }
			});
		}
		tab.savedContent = tab.content;
		tab.dirty = false;
		if (tab.fileDirtyEl) tab.fileDirtyEl.hidden = true;
		updateVsshPaneTabBars();
		toast(`저장했습니다: ${tab.title}`);
		if (tab.isLocalHost && state.vssh.sftpVisible && isLocalSftpPaneShown()) {
			void loadLocalFsDir(state.vssh.localPath, { silent: true });
		} else {
			const ctx = getActiveSftpSession();
			if (state.vssh.sftpVisible && ctx?.sessionId === tab.sessionId) {
				void loadSftpDir(getCurrentSftpPath(tab.sessionId));
			}
		}
		return true;
	} catch (err) {
		toast(`파일 저장 실패: ${err.message}`);
		return false;
	}
}
