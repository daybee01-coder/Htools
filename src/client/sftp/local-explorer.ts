import { qs, qsa } from '../core/dom.ts';
import { loadLocalJson, state } from '../core/state.ts';
import { formatSize } from '../core/text.ts';
import { getActiveSftpSession, getCurrentSftpPath } from './remote-explorer.ts';
import { downloadRemotePathsToLocalDir, uploadLocalPathsToRemoteDir } from './transfer.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { openConfirmModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi } from '../vssh/local-bridge.ts';
import { addTabToPane } from '../layout/pane-layout.ts';
import { createRemoteFileStageElement } from '../vssh/remote-file.ts';
import { activateSshTab, renderVsshWorkspace } from '../vssh/workspace.ts';
import type { FileEntry } from '../types.ts';

// ── Local PC File Explorer (Left Pane of SFTP Dual Panel via 127.0.0.1 Agent) ─
export function isLocalSftpPaneShown() {
	const pane = qs('#sftp-local-pane');
	return Boolean(pane && !pane.hidden && state.localBridge.token);
}

export function joinHostPath(dir: string, name: string, isWindows: boolean) {
	const sep = isWindows ? '\\' : '/';
	const trimmed = String(dir || '').replace(/[\\/]+$/, '');
	if (!trimmed) return isWindows ? `${name}` : `/${name}`;
	return `${trimmed}${sep}${name}`;
}

export function basenameHostPath(fullPath: string) {
	const clean = String(fullPath || '').replace(/[\\/]+$/, '');
	const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
	return idx === -1 ? clean : clean.slice(idx + 1);
}

export function syncLocalSftpPaneVisibility(loadIfShown = false) {
	const pane = qs('#sftp-local-pane');
	const splitter = qs('#sftp-dual-splitter');
	const toggleBtn = qs('#sftp-toggle-local');
	const hasBridge = Boolean(state.localBridge.token);
	const canShow = hasBridge && state.vssh.localPaneVisible && window.innerWidth > 768;
	if (pane) pane.hidden = !canShow;
	if (splitter) splitter.hidden = !canShow;
	if (toggleBtn) {
		toggleBtn.classList.toggle('active', canShow);
		toggleBtn.title = hasBridge
			? (canShow ? '내 PC 로컬 탐색기 숨기기' : '내 PC 로컬 탐색기 표시')
			: '내 PC 로컬 탐색기 (로컬 브리지 연결 필요)';
	}
	if (canShow && loadIfShown) {
		void loadLocalFsDir(state.vssh.localPath || '.');
	}
}

export function getSortedVisibleLocalEntries() {
	const visible = state.vssh.sftpShowHidden
		? [...state.vssh.localEntries]
		: state.vssh.localEntries.filter(e => !e.name.startsWith('.'));
	const { by, direction } = state.vssh.localSort;
	const dir = direction === 'desc' ? -1 : 1;
	visible.sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		if (by === 'size') return (a.size - b.size) * dir;
		if (by === 'mtime') return ((a.mtime || 0) - (b.mtime || 0)) * dir;
		return a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' }) * dir;
	});
	return visible;
}

export async function loadLocalFsDir(rawPath: string, options: Record<string, any> = {}) {
	if (!state.localBridge.token) return;
	const listEl = qs('#local-fs-list');
	if (!listEl) return;
	if (!options.silent) {
		listEl.innerHTML = '<p class="muted pad-sm">불러오는 중...</p>';
	}
	try {
		const data = await bridgeApi(`/api/local-fs/list?path=${encodeURIComponent(rawPath || '.')}`);
		state.vssh.localPath = data.path;
		state.vssh.localParentPath = data.parentPath || null;
		state.vssh.localIsWindows = Boolean(data.isWindows);
		state.vssh.localEntries = data.entries || [];
		qs('#local-fs-path').value = data.path;

		if (options.selectPath) {
			state.vssh.localSelectedPaths = new Set([options.selectPath]);
			state.vssh.localLastSelectedPath = options.selectPath;
		} else {
			const valid = new Set(state.vssh.localEntries.map(e => e.path));
			for (const p of [...state.vssh.localSelectedPaths]) {
				if (!valid.has(p)) state.vssh.localSelectedPaths.delete(p);
			}
		}
		if (options.renamePath) {
			state.vssh.localRenamingPath = options.renamePath;
		}
		renderLocalFsEntries();
		if (options.selectPath) {
			const row = qs(`.sftp-row[data-path="${CSS.escape(options.selectPath)}"]`, listEl);
			row?.scrollIntoView({ block: 'nearest' });
		}
	} catch (err) {
		listEl.innerHTML = `<p class="form-error pad-sm">${err.message}</p>`;
	}
}

export function beginLocalFsInlineRename(entry: FileEntry) {
	state.vssh.localSelectedPaths = new Set([entry.path]);
	state.vssh.localLastSelectedPath = entry.path;
	state.vssh.localRenamingPath = entry.path;
	renderLocalFsEntries();
}

export async function createLocalFsFolderInline() {
	if (!state.localBridge.token) return;
	const existing = new Set(state.vssh.localEntries.map(e => e.name));
	let candidate = '새 폴더';
	let n = 2;
	while (existing.has(candidate)) {
		candidate = `새 폴더 (${n++})`;
	}
	const createdPath = joinHostPath(state.vssh.localPath, candidate, state.vssh.localIsWindows);
	try {
		const res = await bridgeApi('/api/local-fs/mkdir', { method: 'POST', body: { path: createdPath } });
		const actual = res.path || createdPath;
		await loadLocalFsDir(state.vssh.localPath, { selectPath: actual, renamePath: actual, silent: true });
	} catch (err) {
		toast(err.message);
	}
}

export async function deleteLocalFsEntries(entries: FileEntry[]) {
	if (!state.localBridge.token || !entries.length) return;
	const message = entries.length === 1
		? `내 PC의 “${entries[0].name}” 항목을 삭제할까요?`
		: `내 PC의 선택한 ${entries.length}개 항목을 삭제할까요?`;
	const ok = await openConfirmModal({ title: '로컬 파일 삭제', message, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	for (const entry of entries) {
		await bridgeApi('/api/local-fs/delete', { method: 'POST', body: { path: entry.path } });
	}
	state.vssh.localSelectedPaths.clear();
	await loadLocalFsDir(state.vssh.localPath);
}

async function moveLocalFsEntriesToDir(sourcePaths: string[], targetDir: string) {
	let moved = 0;
	for (const oldPath of sourcePaths) {
		const name = basenameHostPath(oldPath);
		const newPath = joinHostPath(targetDir, name, state.vssh.localIsWindows);
		if (oldPath === newPath) continue;
		await bridgeApi('/api/local-fs/rename', { method: 'POST', body: { oldPath, newPath } });
		moved++;
	}
	if (moved > 0) {
		state.vssh.localSelectedPaths.clear();
		toast(`로컬에서 ${moved}개 항목을 이동했습니다.`);
		await loadLocalFsDir(state.vssh.localPath);
	}
}

export async function openLocalFileInMainPanel(entry: FileEntry) {
	const existing = state.vssh.tabs.find(t => t.kind === 'file' && t.isLocalHost && t.remotePath === entry.path);
	if (existing) {
		activateSshTab(existing.tabId);
		return;
	}
	try {
		const { content } = await bridgeApi(`/api/local-fs/read-text?path=${encodeURIComponent(entry.path)}`);
		const tabId = `localfile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const tab = {
			tabId,
			kind: 'file',
			isLocalHost: true,
			sessionId: 'local-host',
			sessionTitle: '내 PC',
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

export function renderLocalFsEntries() {
	const listEl = qs('#local-fs-list');
	if (!listEl) return;
	listEl.replaceChildren();
	const currentDir = state.vssh.localPath;
	const parentDir = state.vssh.localParentPath;
	const visible = getSortedVisibleLocalEntries();

	if (parentDir) {
		const upRow = document.createElement('div');
		upRow.className = 'sftp-row';
		upRow.innerHTML = `<div class="sftp-name"><span class="tree-icon">${SVG_ICONS.folder}</span><span>..</span></div><span class="muted"></span><span class="muted"></span>`;
		upRow.addEventListener('dblclick', () => void loadLocalFsDir(parentDir));
		upRow.addEventListener('dragover', e => {
			if (state.vssh.localDraggingPaths.length || state.vssh.sftpDraggingPaths.length) {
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
				if (state.vssh.sftpDraggingPaths.length) {
					const ctx = getActiveSftpSession();
					const paths = [...state.vssh.sftpDraggingPaths];
					state.vssh.sftpDraggingPaths = [];
					await downloadRemotePathsToLocalDir(ctx, paths, parentDir);
				} else if (state.vssh.localDraggingPaths.length) {
					const paths = [...state.vssh.localDraggingPaths];
					state.vssh.localDraggingPaths = [];
					await moveLocalFsEntriesToDir(paths, parentDir);
				}
			} catch (err) {
				toast(err.message);
			}
		});
		listEl.append(upRow);
	}

	for (let i = 0; i < visible.length; i++) {
		const entry = visible[i];
		const isSelected = state.vssh.localSelectedPaths.has(entry.path);
		const isRenaming = state.vssh.localRenamingPath === entry.path;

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
				state.vssh.localRenamingPath = null;
				if (!save || !next || next === entry.name) {
					renderLocalFsEntries();
					qs('#local-fs-list').focus();
					return;
				}
				if (/[\\/]/.test(next) || next === '.' || next === '..') {
					toast('유효하지 않은 이름입니다.');
					renderLocalFsEntries();
					return;
				}
				const newPath = joinHostPath(currentDir, next, state.vssh.localIsWindows);
				try {
					await bridgeApi('/api/local-fs/rename', { method: 'POST', body: { oldPath: entry.path, newPath } });
					await loadLocalFsDir(currentDir, { selectPath: newPath, silent: true });
				} catch (err) {
					toast(err.message);
					renderLocalFsEntries();
				}
				qs('#local-fs-list').focus();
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

		const timeText = entry.mtime ? new Date(entry.mtime).toLocaleString('ko-KR') : '';
		const timeEl = document.createElement('span');
		timeEl.className = 'muted';
		timeEl.textContent = timeText;
		timeEl.title = timeText;

		row.append(nameEl, sizeEl, timeEl);

		if (!isRenaming) {
			row.addEventListener('click', e => {
				if (e.shiftKey && state.vssh.localLastSelectedPath) {
					const lastIdx = visible.findIndex(v => v.path === state.vssh.localLastSelectedPath);
					if (lastIdx !== -1) {
						const [from, to] = lastIdx < i ? [lastIdx, i] : [i, lastIdx];
						if (!(e.ctrlKey || e.metaKey)) state.vssh.localSelectedPaths.clear();
						for (let k = from; k <= to; k++) state.vssh.localSelectedPaths.add(visible[k].path);
					}
				} else if (e.ctrlKey || e.metaKey) {
					if (state.vssh.localSelectedPaths.has(entry.path)) state.vssh.localSelectedPaths.delete(entry.path);
					else state.vssh.localSelectedPaths.add(entry.path);
					state.vssh.localLastSelectedPath = entry.path;
				} else {
					state.vssh.localSelectedPaths = new Set([entry.path]);
					state.vssh.localLastSelectedPath = entry.path;
				}
				renderLocalFsEntries();
				qs('#local-fs-list').focus();
			});
			row.addEventListener('dblclick', () => {
				if (entry.isDirectory) void loadLocalFsDir(entry.path);
				else void openLocalFileInMainPanel(entry);
			});
			row.addEventListener('dragstart', e => {
				const selected = state.vssh.localSelectedPaths.has(entry.path)
					? [...state.vssh.localSelectedPaths]
					: [entry.path];
				state.vssh.localDraggingPaths = selected;
				e.dataTransfer?.setData('text/plain', selected.join('\n'));
				if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
			});
			row.addEventListener('dragend', () => {
				state.vssh.localDraggingPaths = [];
			});
			if (entry.isDirectory) {
				row.addEventListener('dragover', e => {
					const hasInternal = state.vssh.localDraggingPaths.length > 0 && !state.vssh.localDraggingPaths.includes(entry.path);
					const hasRemote = state.vssh.sftpDraggingPaths.length > 0;
					if (hasInternal || hasRemote) {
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
						if (state.vssh.sftpDraggingPaths.length) {
							const ctx = getActiveSftpSession();
							const paths = [...state.vssh.sftpDraggingPaths];
							state.vssh.sftpDraggingPaths = [];
							await downloadRemotePathsToLocalDir(ctx, paths, entry.path);
						} else if (state.vssh.localDraggingPaths.length) {
							const paths = [...state.vssh.localDraggingPaths];
							state.vssh.localDraggingPaths = [];
							await moveLocalFsEntriesToDir(paths, entry.path);
						}
					} catch (err) {
						toast(err.message);
					}
				});
			}
			row.addEventListener('contextmenu', e => {
				e.preventDefault();
				e.stopPropagation();
				if (!state.vssh.localSelectedPaths.has(entry.path)) {
					state.vssh.localSelectedPaths = new Set([entry.path]);
					state.vssh.localLastSelectedPath = entry.path;
					renderLocalFsEntries();
				}
				const selectedEntries = visible.filter(v => state.vssh.localSelectedPaths.has(v.path));
				const multi = selectedEntries.length > 1;
				const ctx = getActiveSftpSession();
				const menuItems = [];
				if (!multi) {
					if (entry.isDirectory) {
						menuItems.push({ label: '열기', onClick: (): any => void loadLocalFsDir(entry.path) });
					} else {
						menuItems.push({ label: '편집기로 열기', onClick: (): any => void openLocalFileInMainPanel(entry) });
					}
				}
				if (ctx) {
					menuItems.push({
						label: multi ? `선택한 ${selectedEntries.length}개 원격으로 업로드` : '원격으로 업로드',
						onClick: (): any => void uploadLocalPathsToRemoteDir(ctx, selectedEntries.map(x => x.path), getCurrentSftpPath(ctx.sessionId))
					});
				}
				menuItems.push(
					'divider',
					{ label: 'OS 파일 탐색기에서 열기', onClick: (): any => void bridgeApi('/api/local-fs/open-explorer', { method: 'POST', body: { path: entry.path, select: !entry.isDirectory } }).catch(err => toast(err.message)) },
					{ label: '새 폴더', onClick: (): any => void createLocalFsFolderInline() }
				);
				if (!multi) {
					menuItems.push({ label: '이름 바꾸기', shortcut: 'F2', onClick: () => beginLocalFsInlineRename(entry) });
				}
				menuItems.push(
					{ label: multi ? `선택한 ${selectedEntries.length}개 삭제` : '삭제', shortcut: 'Del', danger: true, onClick: (): any => void deleteLocalFsEntries(selectedEntries) },
					'divider',
					{ label: '새로고침', shortcut: 'F5', onClick: (): any => void loadLocalFsDir(currentDir) }
				);
				showContextMenu(e.clientX, e.clientY, menuItems);
			});
		}
		listEl.append(row);
	}
	if (!visible.length && !parentDir) {
		listEl.innerHTML = '<p class="muted pad-sm">빈 디렉터리입니다.</p>';
	}
}

export function initLocalFsColumnResizers() {
	const wrap = qs('#local-fs-table-wrap');
	if (!wrap) return;
	const defaults: Record<string, any> = { name: 'minmax(140px, 1fr)', size: '86px', mtime: '154px' };
	const mins: Record<string, any> = { name: 88, size: 48, mtime: 80 };
	const saved = loadLocalJson('htools.localFs.colWidths', {});
	for (const key of Object.keys(defaults)) {
		if (Number.isFinite(saved[key]) && saved[key] >= mins[key]) {
			wrap.style.setProperty(`--local-col-${key}`, `${Math.round(saved[key])}px`);
		}
	}
	qsa('[data-local-resize]').forEach(handle => {
		const key = handle.dataset.localResize;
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
			wrap.style.setProperty(`--local-col-${key}`, `${nextW}px`);
			saved[key] = nextW;
			localStorage.setItem('htools.localFs.colWidths', JSON.stringify(saved));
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
			wrap.style.setProperty(`--local-col-${key}`, defaults[key]);
			delete saved[key];
			localStorage.setItem('htools.localFs.colWidths', JSON.stringify(saved));
		});
	});
}

export function initSftpDualSplitter() {
	const splitter = qs('#sftp-dual-splitter');
	const container = qs('#sftp-dual-container');
	const localPane = qs('#sftp-local-pane');
	const remotePane = qs('#sftp-remote-pane');
	if (!splitter || !container || !localPane || !remotePane) return;
	const savedPct = Number(localStorage.getItem('htools.sftp.dualRatio'));
	if (Number.isFinite(savedPct) && savedPct >= 20 && savedPct <= 80) {
		localPane.style.flex = `${savedPct} 1 0`;
		remotePane.style.flex = `${100 - savedPct} 1 0`;
	}
	let pointerId: any = null;
	splitter.addEventListener('pointerdown', (e: PointerEvent) => {
		if (e.button !== 0) return;
		e.preventDefault();
		pointerId = e.pointerId;
		splitter.classList.add('dragging');
		splitter.setPointerCapture(pointerId);
	});
	splitter.addEventListener('pointermove', (e: PointerEvent) => {
		if (pointerId !== e.pointerId) return;
		const rect = container.getBoundingClientRect();
		if (rect.width <= 0) return;
		const pct = Math.max(20, Math.min(80, ((e.clientX - rect.left) / rect.width) * 100));
		localPane.style.flex = `${pct} 1 0`;
		remotePane.style.flex = `${100 - pct} 1 0`;
		localStorage.setItem('htools.sftp.dualRatio', String(Math.round(pct)));
	});
	const done = (e: any) => {
		if (pointerId !== e.pointerId) return;
		pointerId = null;
		splitter.classList.remove('dragging');
		if (splitter.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
	};
	splitter.addEventListener('pointerup', done);
	splitter.addEventListener('pointercancel', done);
	splitter.addEventListener('dblclick', () => {
		localPane.style.flex = '50 1 0';
		remotePane.style.flex = '50 1 0';
		localStorage.removeItem('htools.sftp.dualRatio');
	});
}
