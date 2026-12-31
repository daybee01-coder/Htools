import { api } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { loadLocalJson, state } from '../core/state.ts';
import { formatSize } from '../core/text.ts';
import { syncLayoutControls } from '../layout/navigation.ts';
import { isLocalSftpPaneShown, syncLocalSftpPaneVisibility } from './local-explorer.ts';
import { downloadRemotePathsToLocalDir, uploadLocalPathsToRemoteDir } from './transfer.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { openConfirmModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi, downloadViaFetch, prepareLocalBridgeSshSession } from '../vssh/local-bridge.ts';
import { addTabToPane } from '../layout/pane-layout.ts';
import { createRemoteFileStageElement } from '../vssh/remote-file.ts';
import { persistVsshSessionState } from '../vssh/session-state.ts';
import { fitActiveSshTerminal } from '../vssh/terminal.ts';
import { activateSshTab, renderVsshWorkspace } from '../vssh/workspace.ts';
import type { FileEntry } from '../types.ts';

export function getActiveSftpSession() {
	const active = state.vssh.tabs.find(t => t.tabId === state.vssh.activeTabId) || state.vssh.tabs[0] || null;
	if (!active) return null;
	return {
		sessionId: active.sessionId,
		sessionTitle: active.sessionTitle || active.title,
		isLocalWsl: Boolean(active.isLocalWsl),
		useLocalBridge: Boolean(active.useLocalBridge),
		wslTarget: active.wslTarget || null
	};
}

export function getCurrentSftpPath(sessionId: string) {
	return state.vssh.sftpPathBySession.get(sessionId) || '.';
}

export function setSftpPanelVisible(visible: boolean) {
	const hasTab = state.vssh.tabs.length > 0;
	const show = Boolean(visible && hasTab);
	state.vssh.sftpVisible = show;
	qs('#vssh-sftp-panel').hidden = !show;
	qs('#vssh-panel-splitter').hidden = !show;
	syncLayoutControls();
	if (show) {
		const ctx = getActiveSftpSession();
		if (ctx) {
			qs('#sftp-session-label').textContent = `— ${ctx.sessionTitle}`;
			void loadSftpDir(getCurrentSftpPath(ctx.sessionId));
		}
		syncLocalSftpPaneVisibility(true);
	}
	persistVsshSessionState();
	fitActiveSshTerminal();
}

export async function loadSftpDir(remotePath: string, options: Record<string, any> = {}) {
	const ctx = getActiveSftpSession();
	if (!ctx) return;
	const listEl = qs('#sftp-list');
	if (!options.silent) {
		listEl.innerHTML = '<p class="muted pad-sm">불러오는 중...</p>';
	}
	try {
		let data;
		if (ctx.isLocalWsl) {
			data = await bridgeApi(`/api/fs/list?target=${encodeURIComponent(ctx.wslTarget)}&path=${encodeURIComponent(remotePath || '.')}`);
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			data = await bridgeApi('/api/ssh/sftp/list', { method: 'POST', body: { session, path: remotePath || '.' } });
		} else {
			data = await api(`/api/vssh/sftp/list?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(remotePath || '.')}`);
		}
		state.vssh.sftpPathBySession.set(ctx.sessionId, data.path);
		persistVsshSessionState();
		qs('#sftp-path').value = data.path;
		state.vssh.sftpEntries = data.entries || [];
		if (options.selectPath) {
			state.vssh.sftpSelectedPaths = new Set([options.selectPath]);
			state.vssh.sftpLastSelectedPath = options.selectPath;
		} else {
			// Retain only paths still present
			const valid = new Set(state.vssh.sftpEntries.map(e => e.path));
			for (const p of [...state.vssh.sftpSelectedPaths]) {
				if (!valid.has(p)) state.vssh.sftpSelectedPaths.delete(p);
			}
		}
		if (options.renamePath) {
			state.vssh.sftpRenamingPath = options.renamePath;
		}
		renderSftpEntries();
		if (options.selectPath) {
			const row = qs(`.sftp-row[data-path="${CSS.escape(options.selectPath)}"]`, listEl);
			row?.scrollIntoView({ block: 'nearest' });
		}
	} catch (err) {
		listEl.innerHTML = `<p class="form-error pad-sm">${err.message}</p>`;
	}
}

export function getSortedVisibleSftpEntries() {
	const visible = state.vssh.sftpShowHidden
		? [...state.vssh.sftpEntries]
		: state.vssh.sftpEntries.filter(e => !e.name.startsWith('.'));
	const { by, direction } = state.vssh.sftpSort;
	const dir = direction === 'desc' ? -1 : 1;
	visible.sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		if (by === 'size') return (a.size - b.size) * dir;
		if (by === 'mtime') return ((a.mtime || 0) - (b.mtime || 0)) * dir;
		if (by === 'mode') return a.mode.localeCompare(b.mode) * dir;
		return a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' }) * dir;
	});
	return visible;
}

export function joinPosixPath(dir: string, name: string) {
	return dir === '/' ? `/${name}` : `${dir.replace(/\/+$/, '')}/${name}`;
}

export function parentPosixPath(path: string) {
	if (!path || path === '/') return '/';
	const clean = path.replace(/\/+$/, '');
	const idx = clean.lastIndexOf('/');
	return idx <= 0 ? '/' : clean.slice(0, idx);
}

export async function uploadFilesToRemoteDir(ctx: any, targetDir: string, fileList: any) {
	const files = Array.from<File>(fileList || []);
	if (!files.length) return;
	for (const file of files) {
		const buf = await file.arrayBuffer();
		const dest = joinPosixPath(targetDir, file.name);
		let res;
		if (ctx.isLocalWsl) {
			const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
			res = await fetch(`${base}/api/fs/upload?target=${encodeURIComponent(ctx.wslTarget)}&path=${encodeURIComponent(dest)}`, {
				method: 'POST',
				headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' },
				body: buf
			});
		} else if (ctx.useLocalBridge) {
			await prepareLocalBridgeSshSession(ctx.sessionId);
			const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
			res = await fetch(`${base}/api/ssh/sftp/upload?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(dest)}`, {
				method: 'POST',
				headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' },
				body: buf
			});
		} else {
			res = await fetch(`/api/vssh/sftp/upload?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(dest)}`, {
				method: 'POST',
				credentials: 'include',
				body: buf
			});
		}
		if (!res.ok) {
			const err = await res.json().catch(() => ({ error: `업로드 실패 (${res.status})` }));
			throw new Error(err.error || '업로드 실패');
		}
	}
	toast(`${files.length}개 파일 업로드를 완료했습니다.`);
	await loadSftpDir(getCurrentSftpPath(ctx.sessionId));
}

async function moveSftpEntriesToDir(ctx: any, sourcePaths: string[], targetDir: string) {
	let moved = 0;
	for (const oldPath of sourcePaths) {
		const name = oldPath.slice(oldPath.lastIndexOf('/') + 1);
		const newPath = joinPosixPath(targetDir, name);
		if (oldPath === newPath || newPath.startsWith(`${oldPath}/`)) continue;
		if (ctx.isLocalWsl) {
			await bridgeApi('/api/fs/rename', { method: 'POST', body: { target: ctx.wslTarget, oldPath, newPath } });
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			await bridgeApi('/api/ssh/sftp/rename', { method: 'POST', body: { session, oldPath, newPath } });
		} else {
			await api('/api/vssh/sftp/rename', { method: 'POST', body: { sessionId: ctx.sessionId, oldPath, newPath } });
		}
		moved++;
	}
	if (moved > 0) {
		state.vssh.sftpSelectedPaths.clear();
		toast(`${moved}개 항목을 이동했습니다.`);
		await loadSftpDir(getCurrentSftpPath(ctx.sessionId));
	}
}

export function beginSftpInlineRename(entry: FileEntry) {
	state.vssh.sftpSelectedPaths = new Set([entry.path]);
	state.vssh.sftpLastSelectedPath = entry.path;
	state.vssh.sftpRenamingPath = entry.path;
	renderSftpEntries();
}

export function renderSftpEntries() {
	const ctx = getActiveSftpSession();
	const listEl = qs('#sftp-list');
	listEl.replaceChildren();
	if (!ctx) return;

	const currentDir = getCurrentSftpPath(ctx.sessionId);
	const visible = getSortedVisibleSftpEntries();

	// Windows Explorer-style ".." parent folder row (double-click up & drop target to move to parent)
	if (currentDir && currentDir !== '/' && currentDir !== '.') {
		const parentDir = parentPosixPath(currentDir);
		const upRow = document.createElement('div');
		upRow.className = 'sftp-row';
		upRow.innerHTML = `<div class="sftp-name"><span class="tree-icon">${SVG_ICONS.folder}</span><span>..</span></div><span class="muted"></span><span class="muted"></span><span class="muted"></span>`;
		upRow.addEventListener('dblclick', () => void loadSftpDir(parentDir));
		upRow.addEventListener('dragover', e => {
			if (state.vssh.sftpDraggingPaths.length || state.vssh.localDraggingPaths.length || e.dataTransfer?.types?.includes('Files')) {
				e.preventDefault();
				upRow.classList.add('drop-target');
			}
		});
		upRow.addEventListener('dragleave', () => upRow.classList.remove('drop-target'));
		upRow.addEventListener('drop', async e => {
			upRow.classList.remove('drop-target');
			e.preventDefault();
			e.stopPropagation();
			try {
				if (state.vssh.localDraggingPaths.length) {
					const localPaths = [...state.vssh.localDraggingPaths];
					state.vssh.localDraggingPaths = [];
					await uploadLocalPathsToRemoteDir(ctx, localPaths, parentDir);
				} else if (e.dataTransfer?.files?.length) {
					await uploadFilesToRemoteDir(ctx, parentDir, e.dataTransfer.files);
				} else if (state.vssh.sftpDraggingPaths.length) {
					const paths = [...state.vssh.sftpDraggingPaths];
					state.vssh.sftpDraggingPaths = [];
					await moveSftpEntriesToDir(ctx, paths, parentDir);
				}
			} catch (err) {
				toast(err.message);
			}
		});
		listEl.append(upRow);
	}

	for (let i = 0; i < visible.length; i++) {
		const entry = visible[i];
		const isSelected = state.vssh.sftpSelectedPaths.has(entry.path);
		const isRenaming = state.vssh.sftpRenamingPath === entry.path;

		const row = document.createElement('div');
		row.className = 'sftp-row' + (isSelected ? ' selected' : '');
		row.dataset.path = entry.path;
		row.draggable = !isRenaming;

		const nameEl = document.createElement('div');
		nameEl.className = 'sftp-name';
		const iconSpan = document.createElement('span');
		iconSpan.className = 'tree-icon';
		iconSpan.innerHTML = entry.isDirectory ? SVG_ICONS.folder : SVG_ICONS.file;
		nameEl.append(iconSpan);

		if (isRenaming) {
			const input = document.createElement('input');
			input.type = 'text';
			input.className = 'sftp-inline-input';
			input.value = entry.name;
			let finished = false;
			const commit = async (save: any) => {
				if (finished) return;
				finished = true;
				const next = input.value.trim();
				state.vssh.sftpRenamingPath = null;
				if (!save || !next || next === entry.name) {
					renderSftpEntries();
					qs('#sftp-list').focus();
					return;
				}
				if (/[\\/]/.test(next) || next === '.' || next === '..') {
					toast('유효하지 않은 이름입니다.');
					renderSftpEntries();
					return;
				}
				const newPath = joinPosixPath(parentPosixPath(entry.path), next);
				try {
					if (ctx.isLocalWsl) {
						await bridgeApi('/api/fs/rename', { method: 'POST', body: { target: ctx.wslTarget, oldPath: entry.path, newPath } });
					} else if (ctx.useLocalBridge) {
						const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
						await bridgeApi('/api/ssh/sftp/rename', { method: 'POST', body: { session, oldPath: entry.path, newPath } });
					} else {
						await api('/api/vssh/sftp/rename', { method: 'POST', body: { sessionId: ctx.sessionId, oldPath: entry.path, newPath } });
					}
					await loadSftpDir(currentDir, { selectPath: newPath, silent: true });
				} catch (err) {
					toast(err.message);
					renderSftpEntries();
				}
				qs('#sftp-list').focus();
			};
			input.addEventListener('click', e => e.stopPropagation());
			input.addEventListener('dblclick', e => e.stopPropagation());
			input.addEventListener('keydown', e => {
				e.stopPropagation();
				if (e.key === 'Enter') { e.preventDefault(); void commit(true); }
				else if (e.key === 'Escape') { e.preventDefault(); void commit(false); }
			});
			input.addEventListener('blur', () => void commit(true));
			nameEl.append(input);
			requestAnimationFrame(() => {
				input.focus();
				const dotIdx = !entry.isDirectory ? entry.name.lastIndexOf('.') : -1;
				if (dotIdx > 0) input.setSelectionRange(0, dotIdx);
				else input.select();
			});
		} else {
			const labelSpan = document.createElement('span');
			labelSpan.className = 'sftp-name-text';
			labelSpan.textContent = entry.name;
			labelSpan.title = entry.name;
			nameEl.append(labelSpan);
		}

		const sizeText = entry.isDirectory ? '-' : formatSize(entry.size);
		const sizeEl = document.createElement('span');
		sizeEl.className = 'muted';
		sizeEl.textContent = sizeText;
		sizeEl.title = sizeText;

		const modeEl = document.createElement('span');
		modeEl.className = 'muted';
		modeEl.textContent = entry.mode;
		modeEl.title = entry.mode;

		const timeText = entry.mtime ? new Date(entry.mtime).toLocaleString('ko-KR') : '';
		const timeEl = document.createElement('span');
		timeEl.className = 'muted';
		timeEl.textContent = timeText;
		timeEl.title = timeText;

		row.append(nameEl, sizeEl, modeEl, timeEl);

		if (!isRenaming) {
			row.addEventListener('click', e => {
				if (e.shiftKey && state.vssh.sftpLastSelectedPath) {
					const lastIdx = visible.findIndex(v => v.path === state.vssh.sftpLastSelectedPath);
					if (lastIdx !== -1) {
						const [from, to] = lastIdx < i ? [lastIdx, i] : [i, lastIdx];
						if (!(e.ctrlKey || e.metaKey)) state.vssh.sftpSelectedPaths.clear();
						for (let k = from; k <= to; k++) state.vssh.sftpSelectedPaths.add(visible[k].path);
					}
				} else if (e.ctrlKey || e.metaKey) {
					if (state.vssh.sftpSelectedPaths.has(entry.path)) state.vssh.sftpSelectedPaths.delete(entry.path);
					else state.vssh.sftpSelectedPaths.add(entry.path);
					state.vssh.sftpLastSelectedPath = entry.path;
				} else {
					state.vssh.sftpSelectedPaths = new Set([entry.path]);
					state.vssh.sftpLastSelectedPath = entry.path;
				}
				renderSftpEntries();
				qs('#sftp-list').focus();
			});
			row.addEventListener('dblclick', () => {
				if (entry.isDirectory) void loadSftpDir(entry.path);
				else void openRemoteFileInMainPanel(ctx, entry);
			});
			row.addEventListener('dragstart', e => {
				const selected = state.vssh.sftpSelectedPaths.has(entry.path)
					? [...state.vssh.sftpSelectedPaths]
					: [entry.path];
				state.vssh.sftpDraggingPaths = selected;
				e.dataTransfer?.setData('text/plain', selected.join('\n'));
				if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
			});
			row.addEventListener('dragend', () => {
				state.vssh.sftpDraggingPaths = [];
			});
			if (entry.isDirectory) {
				row.addEventListener('dragover', e => {
					const hasInternal = state.vssh.sftpDraggingPaths.length > 0 && !state.vssh.sftpDraggingPaths.includes(entry.path);
					const hasLocal = state.vssh.localDraggingPaths.length > 0;
					const hasExternal = e.dataTransfer?.types?.includes('Files');
					if (hasInternal || hasLocal || hasExternal) {
						e.preventDefault();
						e.stopPropagation();
						row.classList.add('drop-target');
					}
				});
				row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
				row.addEventListener('drop', async e => {
					row.classList.remove('drop-target');
					e.preventDefault();
					e.stopPropagation();
					try {
						if (state.vssh.localDraggingPaths.length) {
							const localPaths = [...state.vssh.localDraggingPaths];
							state.vssh.localDraggingPaths = [];
							await uploadLocalPathsToRemoteDir(ctx, localPaths, entry.path);
						} else if (e.dataTransfer?.files?.length) {
							await uploadFilesToRemoteDir(ctx, entry.path, e.dataTransfer.files);
						} else if (state.vssh.sftpDraggingPaths.length) {
							const paths = [...state.vssh.sftpDraggingPaths];
							state.vssh.sftpDraggingPaths = [];
							await moveSftpEntriesToDir(ctx, paths, entry.path);
						}
					} catch (err) {
						toast(err.message);
					}
				});
			}
			row.addEventListener('contextmenu', e => {
				e.preventDefault();
				e.stopPropagation();
				if (!state.vssh.sftpSelectedPaths.has(entry.path)) {
					state.vssh.sftpSelectedPaths = new Set([entry.path]);
					state.vssh.sftpLastSelectedPath = entry.path;
					renderSftpEntries();
				}
				const selectedEntries = visible.filter(v => state.vssh.sftpSelectedPaths.has(v.path));
				const multi = selectedEntries.length > 1;
				const menuItems = [];
				if (!multi) {
					if (entry.isDirectory) {
						menuItems.push({ label: '열기', onClick: (): any => void loadSftpDir(entry.path) });
					} else {
						menuItems.push(
							{ label: '편집기로 열기', onClick: (): any => void openRemoteFileInMainPanel(ctx, entry) },
							{
								label: '다운로드',
								onClick: () => {
									if (ctx.isLocalWsl) {
										const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
										void downloadViaFetch(
											`${base}/api/fs/download?target=${encodeURIComponent(ctx.wslTarget)}&path=${encodeURIComponent(entry.path)}`,
											entry.name,
											{ 'X-Htools-Agent-Token': state.localBridge.token || '' }
										);
									} else if (ctx.useLocalBridge) {
										void prepareLocalBridgeSshSession(ctx.sessionId).then(({ session }) => {
											const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
											return downloadViaFetch(
												`${base}/api/ssh/sftp/download`,
												entry.name,
												{ 'Content-Type': 'application/json', 'X-Htools-Agent-Token': state.localBridge.token || '' },
												{ method: 'POST', body: JSON.stringify({ session, path: entry.path }) }
											);
										}).catch(err => toast(err.message));
									} else {
										void downloadViaFetch(
											`/api/vssh/sftp/download?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(entry.path)}`,
											entry.name
										);
									}
								}
							}
						);
					}
					menuItems.push('divider');
				}
				if (isLocalSftpPaneShown()) {
					menuItems.push(
						{
							label: multi ? `선택한 ${selectedEntries.length}개 로컬로 다운로드` : '로컬 패널로 다운로드',
							onClick: (): any => void downloadRemotePathsToLocalDir(ctx, selectedEntries.map(x => x.path), state.vssh.localPath)
						},
						'divider'
					);
				}
				menuItems.push({ label: '새 폴더', onClick: (): any => void createSftpFolderInline() });
				if (!multi) {
					menuItems.push({ label: '이름 바꾸기', shortcut: 'F2', onClick: () => beginSftpInlineRename(entry) });
				}
				menuItems.push(
					{ label: multi ? `선택한 ${selectedEntries.length}개 삭제` : '삭제', shortcut: 'Del', danger: true, onClick: (): any => void deleteSftpEntries(selectedEntries) },
					'divider',
					{ label: '새로고침', shortcut: 'F5', onClick: (): any => void loadSftpDir(currentDir) }
				);
				showContextMenu(e.clientX, e.clientY, menuItems);
			});
		}
		listEl.append(row);
	}
	if (!visible.length && (!currentDir || currentDir === '/' || currentDir === '.')) {
		listEl.innerHTML = '<p class="muted pad-sm">빈 디렉터리입니다.</p>';
	}
}

export function initSftpColumnResizers() {
	const wrap = qs('#sftp-table-wrap');
	if (!wrap) return;
	const defaults: Record<string, any> = { name: 'minmax(140px, 1fr)', size: '86px', mode: '74px', mtime: '154px' };
	const mins: Record<string, any> = { name: 88, size: 48, mode: 52, mtime: 80 };
	const saved = loadLocalJson('htools.sftp.colWidths', {});
	for (const key of Object.keys(defaults)) {
		if (Number.isFinite(saved[key]) && saved[key] >= mins[key]) {
			wrap.style.setProperty(`--sftp-col-${key}`, `${Math.round(saved[key])}px`);
		}
	}

	qsa('[data-sftp-resize]').forEach(handle => {
		const key = handle.dataset.sftpResize;
		let startX = 0;
		let startW = 100;
		let pointerId: any = null;

		handle.addEventListener('click', (e: MouseEvent) => e.stopPropagation());
		handle.addEventListener('pointerdown', (e: PointerEvent) => {
			if (e.button !== 0) return;
			e.preventDefault();
			e.stopPropagation();
			const head = handle.parentElement;
			if (!head) return;
			pointerId = e.pointerId;
			startX = e.clientX;
			startW = head.getBoundingClientRect().width;
			handle.classList.add('dragging');
			handle.setPointerCapture(pointerId);
		});
		handle.addEventListener('pointermove', (e: PointerEvent) => {
			if (pointerId !== e.pointerId) return;
			const nextW = Math.round(Math.min(2000, Math.max(mins[key], startW + (e.clientX - startX))));
			wrap.style.setProperty(`--sftp-col-${key}`, `${nextW}px`);
			saved[key] = nextW;
			localStorage.setItem('htools.sftp.colWidths', JSON.stringify(saved));
		});
		const done = (e: any) => {
			if (pointerId !== e.pointerId) return;
			pointerId = null;
			handle.classList.remove('dragging');
			if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
		};
		handle.addEventListener('pointerup', done);
		handle.addEventListener('pointercancel', done);
		handle.addEventListener('dblclick', (e: MouseEvent) => {
			e.stopPropagation();
			wrap.style.setProperty(`--sftp-col-${key}`, defaults[key]);
			delete saved[key];
			localStorage.setItem('htools.sftp.colWidths', JSON.stringify(saved));
		});
	});
}

/**
 * Windows Explorer-style inline new folder: immediately creates "새 폴더" (or "새 폴더 (2)"),
 * refreshes list, selects it, and opens inline rename right inside the panel.
 */
export async function createSftpFolderInline() {
	const ctx = getActiveSftpSession();
	if (!ctx) return;
	const currentDir = getCurrentSftpPath(ctx.sessionId);
	const existing = new Set(state.vssh.sftpEntries.map(e => e.name));
	let candidate = '새 폴더';
	let n = 2;
	while (existing.has(candidate)) {
		candidate = `새 폴더 (${n++})`;
	}
	const createdPath = joinPosixPath(currentDir === '.' ? '/' : currentDir, candidate);
	try {
		if (ctx.isLocalWsl) {
			await bridgeApi('/api/fs/mkdir', { method: 'POST', body: { target: ctx.wslTarget, path: createdPath } });
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			await bridgeApi('/api/ssh/sftp/mkdir', { method: 'POST', body: { session, path: createdPath } });
		} else {
			await api('/api/vssh/sftp/mkdir', { method: 'POST', body: { sessionId: ctx.sessionId, path: createdPath } });
		}
		await loadSftpDir(currentDir, { selectPath: createdPath, renamePath: createdPath, silent: true });
	} catch (err) {
		toast(err.message);
	}
}

export async function deleteSftpEntries(entries: FileEntry[]) {
	const ctx = getActiveSftpSession();
	if (!ctx || !entries.length) return;
	const message = entries.length === 1
		? `“${entries[0].name}” 항목을 삭제할까요?`
		: `선택한 ${entries.length}개 항목을 삭제할까요?`;
	const ok = await openConfirmModal({ title: '삭제', message, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	for (const entry of entries) {
		if (ctx.isLocalWsl) {
			await bridgeApi('/api/fs/delete', { method: 'POST', body: { target: ctx.wslTarget, path: entry.path } });
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			await bridgeApi('/api/ssh/sftp/delete', { method: 'POST', body: { session, path: entry.path, isDirectory: entry.isDirectory } });
		} else {
			await api('/api/vssh/sftp/delete', { method: 'POST', body: { sessionId: ctx.sessionId, path: entry.path, isDirectory: entry.isDirectory } });
		}
	}
	state.vssh.sftpSelectedPaths.clear();
	await loadSftpDir(getCurrentSftpPath(ctx.sessionId));
}

/**
 * Opens a remote SFTP / local WSL file as an editor tab inside the VSsh main panel (NOT a modal).
 * Closing with unsaved edits asks whether to save & upload back.
 */
export async function openRemoteFileInMainPanel(ctx: any, entry: FileEntry) {
	const existing = state.vssh.tabs.find(t => t.kind === 'file' && t.sessionId === ctx.sessionId && t.remotePath === entry.path);
	if (existing) {
		activateSshTab(existing.tabId);
		return;
	}
	try {
		let content = '';
		if (ctx.isLocalWsl) {
			({ content } = await bridgeApi(`/api/fs/read-text?target=${encodeURIComponent(ctx.wslTarget)}&path=${encodeURIComponent(entry.path)}`));
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			({ content } = await bridgeApi('/api/ssh/sftp/read-text', { method: 'POST', body: { session, path: entry.path } }));
		} else {
			({ content } = await api(`/api/vssh/sftp/read-text?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(entry.path)}`));
		}
		const tabId = `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const tab = {
			tabId,
			kind: 'file',
			isLocalWsl: Boolean(ctx.isLocalWsl),
			useLocalBridge: Boolean(ctx.useLocalBridge),
			wslTarget: ctx.wslTarget || null,
			sessionId: ctx.sessionId,
			sessionTitle: ctx.sessionTitle,
			title: entry.name,
			remotePath: entry.path,
			savedContent: content,
			content,
			dirty: false,
			fileStageEl: null as any,
			fileTextareaEl: null as any,
			fileDirtyEl: null as any
		};
		createRemoteFileStageElement(tab);
		state.vssh.tabs.push(tab);
		const added = addTabToPane(state.vssh.layout, state.vssh.activePaneId, tabId);
		state.vssh.layout = added.root;
		state.vssh.activePaneId = added.paneId;
		renderVsshWorkspace();
		activateSshTab(tabId, added.paneId);
	} catch (err) {
		toast(err.message);
	}
}
