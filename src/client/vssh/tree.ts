import { api } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { loadLocalJson, state } from '../core/state.ts';
import { closeDrawer } from '../layout/drawer.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { openConfirmModal, openPromptModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { openSshSessionModal } from './session-modal.ts';
import { connectSshSession } from './terminal.ts';

export async function loadVsshTree() {
	const data = await api('/api/vssh/tree');
	state.vssh.folders = data.folders || [];
	state.vssh.sessions = data.sessions || [];
	if (state.vssh.selectedFolderId && !state.vssh.folders.some(f => f.id === state.vssh.selectedFolderId)) {
		state.vssh.selectedFolderId = null;
	}
	renderVsshTree();
}

function isVsshFolderDescendant(folderId: string | null, targetFolderId: string) {
	if (!folderId || !targetFolderId) return false;
	let cur = state.vssh.folders.find(f => f.id === targetFolderId);
	const seen = new Set();
	while (cur) {
		if (cur.id === folderId) return true;
		if (seen.has(cur.id)) break;
		seen.add(cur.id);
		cur = cur.parentId ? state.vssh.folders.find(f => f.id === cur.parentId) : null;
	}
	return false;
}

export async function moveVsshTreeItem(item: any, targetParentId: string | null) {
	if (!item || !item.id) return;
	const dest = targetParentId || null;
	if (dest && state.vssh.collapsedFolders.has(dest)) {
		state.vssh.collapsedFolders.delete(dest);
		localStorage.setItem('htools.vssh.collapsedFolders', JSON.stringify([...state.vssh.collapsedFolders]));
	}
	if (item.type === 'session') {
		const session = state.vssh.sessions.find(s => s.id === item.id);
		if (!session || (session.parentId || null) === dest) return;
		try {
			await api(`/api/vssh/sessions/${encodeURIComponent(item.id)}/move`, { method: 'POST', body: { parentId: dest } });
			await loadVsshTree();
			const destName = dest ? (state.vssh.folders.find(f => f.id === dest)?.name || '폴더') : '최상위';
			toast(`“${session.sessionName}” 세션을 ${destName}(으)로 이동했습니다.`);
		} catch (err) {
			toast(err.message);
		}
		return;
	}
	if (item.type === 'folder') {
		const folder = state.vssh.folders.find(f => f.id === item.id);
		if (!folder || (folder.parentId || null) === dest) return;
		if (dest === folder.id || isVsshFolderDescendant(folder.id, dest)) {
			toast('폴더를 자기 자신이나 하위 폴더로 이동할 수 없습니다.');
			return;
		}
		try {
			await api(`/api/vssh/folders/${encodeURIComponent(item.id)}/move`, { method: 'POST', body: { parentId: dest } });
			await loadVsshTree();
			const destName = dest ? (state.vssh.folders.find(f => f.id === dest)?.name || '폴더') : '최상위';
			toast(`“${folder.name}” 폴더를 ${destName}(으)로 이동했습니다.`);
		} catch (err) {
			toast(err.message);
		}
	}
}

export function renderVsshTree() {
	const host = qs('#vssh-tree');
	host.replaceChildren();
	const q = state.vssh.search.trim().toLowerCase();

	const clearDropHighlights = () => {
		qsa('#view-vssh .drop-target').forEach(el => el.classList.remove('drop-target'));
	};

	const countFolderItems = (folderId: string | null) => {
		let count = state.vssh.sessions.filter(s => (s.parentId || null) === folderId).length;
		for (const child of state.vssh.folders.filter(f => (f.parentId || null) === folderId)) {
			count += countFolderItems(child.id);
		}
		return count;
	};

	const renderFolder = (parentId: string | null, depth: number) => {
		const folders = state.vssh.folders.filter(f => (f.parentId || null) === parentId);
		const sessions = state.vssh.sessions.filter(s => (s.parentId || null) === parentId && (!q || s.sessionName.toLowerCase().includes(q) || s.hostName.toLowerCase().includes(q)));

		for (const folder of folders) {
			const collapsed = !q && state.vssh.collapsedFolders.has(folder.id);
			const row = document.createElement('div');
			row.className = 'tree-row' + (state.vssh.selectedFolderId === folder.id ? ' active' : '');
			row.draggable = true;
			row.dataset.vsshFolderId = folder.id;
			row.style.paddingLeft = `${depth * 14 + 6}px`;
			const itemCount = countFolderItems(folder.id);
			row.innerHTML = `<span class="tree-icon" style="width:12px">${collapsed ? SVG_ICONS.chevronClosed : SVG_ICONS.chevronOpen}</span><span class="tree-icon">${SVG_ICONS.folder}</span><span class="tree-name"></span><span class="tree-sub">${itemCount || ''}</span><button type="button" class="tree-action-btn">${SVG_ICONS.more}</button>`;
			qs('.tree-name', row).textContent = folder.name;
			row.addEventListener('click', () => {
				state.vssh.selectedFolderId = folder.id;
				state.vssh.selectedSessionId = null;
				if (state.vssh.collapsedFolders.has(folder.id)) state.vssh.collapsedFolders.delete(folder.id);
				else state.vssh.collapsedFolders.add(folder.id);
				localStorage.setItem('htools.vssh.collapsedFolders', JSON.stringify([...state.vssh.collapsedFolders]));
				renderVsshTree();
			});
			row.addEventListener('dragstart', e => {
				state.vssh.draggingTreeItem = { type: 'folder', id: folder.id };
				row.classList.add('dragging');
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('text/plain', `vssh-folder:${folder.id}`);
			});
			row.addEventListener('dragend', () => {
				state.vssh.draggingTreeItem = null;
				row.classList.remove('dragging');
				clearDropHighlights();
			});
			row.addEventListener('dragover', e => {
				const dragging = state.vssh.draggingTreeItem;
				if (!dragging) return;
				if (dragging.type === 'folder' && (dragging.id === folder.id || isVsshFolderDescendant(dragging.id, folder.id))) return;
				e.preventDefault();
				e.stopPropagation();
				e.dataTransfer.dropEffect = 'move';
				clearDropHighlights();
				row.classList.add('drop-target');
			});
			row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
			row.addEventListener('drop', e => {
				const dragging = state.vssh.draggingTreeItem;
				if (!dragging) return;
				e.preventDefault();
				e.stopPropagation();
				state.vssh.draggingTreeItem = null;
				clearDropHighlights();
				void moveVsshTreeItem(dragging, folder.id);
			});
			const openFolderMenu = (x: number, y: number) => {
				const items: any[] = [
					{ label: '새 세션 추가', onClick: () => openSshSessionModal(null, folder.id) },
					{ label: '새 폴더', onClick: (): any => void promptNewSshFolder(folder.id) },
					{ label: '폴더 이름 변경', onClick: (): any => void promptRenameSshFolder(folder) }
				];
				if (state.vssh.clipboard?.session) {
					items.push({ label: '세션 붙여넣기', onClick: (): any => void pasteSshSession(folder.id) });
				}
				items.push('divider', { label: '폴더 삭제', danger: true, onClick: (): any => void deleteSshFolder(folder) });
				showContextMenu(x, y, items);
			};
			qs('.tree-action-btn', row).addEventListener('click', (e: MouseEvent) => {
				e.stopPropagation();
				const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
				openFolderMenu(r.left, r.bottom + 4);
			});
			row.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); openFolderMenu(e.clientX, e.clientY); });
			host.append(row);
			if (!collapsed) {
				renderFolder(folder.id, depth + 1);
			}
		}

		for (const s of sessions) {
			const isWsl = s.sessionType === 'wsl';
			const row = document.createElement('div');
			row.className = 'tree-row' + (state.vssh.selectedSessionId === s.id ? ' active' : '');
			row.draggable = true;
			row.dataset.vsshSessionId = s.id;
			row.style.paddingLeft = `${depth * 14 + 8}px`;
			const badgeHtml = isWsl
				? '<span class="format-badge" title="내 PC 로컬 WSL 터미널">WSL</span>'
				: (s.useLocalBridge ? '<span class="format-badge" title="내 PC 로컬 브리지(127.0.0.1)에서 직접 연결">로컬</span>' : '');
			row.innerHTML = `<span class="tree-icon">${SVG_ICONS.terminal}</span><span class="tree-name"></span>${badgeHtml}<span class="tree-sub"></span><button type="button" class="tree-action-btn">${SVG_ICONS.more}</button>`;
			qs('.tree-name', row).textContent = s.sessionName;
			qs('.tree-sub', row).textContent = isWsl ? (s.wslTarget || 'WSL') : `${s.userName}@${s.hostName}`;
			row.addEventListener('dragstart', e => {
				state.vssh.draggingTreeItem = { type: 'session', id: s.id };
				row.classList.add('dragging');
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('text/plain', `vssh-session:${s.id}`);
			});
			row.addEventListener('dragend', () => {
				state.vssh.draggingTreeItem = null;
				row.classList.remove('dragging');
				clearDropHighlights();
			});
			// Single-click selects; double-click connects
			row.addEventListener('click', () => {
				state.vssh.selectedSessionId = s.id;
				state.vssh.selectedFolderId = null;
				renderVsshTree();
			});
			row.addEventListener('dblclick', () => {
				state.vssh.selectedSessionId = s.id;
				state.vssh.selectedFolderId = null;
				closeDrawer();
				connectSshSession(s);
			});
			const openSessionMenu = (x: number, y: number) => {
				state.vssh.selectedSessionId = s.id;
				renderVsshTree();
				showContextMenu(x, y, [
					{ label: '연결', onClick: () => { closeDrawer(); connectSshSession(s); } },
					{ label: '세션 편집', onClick: () => openSshSessionModal(s) },
					'divider',
					{ label: '세션 복사', onClick: () => { state.vssh.clipboard = { mode: 'copy', session: s }; toast('세션을 복사했습니다.'); } },
					{ label: '세션 잘라내기', onClick: () => { state.vssh.clipboard = { mode: 'cut', session: s }; toast('세션을 잘라냈습니다.'); } },
					'divider',
					{ label: '세션 삭제', danger: true, onClick: (): any => void deleteSshSession(s) }
				]);
			};
			qs('.tree-action-btn', row).addEventListener('click', (e: MouseEvent) => {
				e.stopPropagation();
				const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
				openSessionMenu(r.left, r.bottom + 4);
			});
			row.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); openSessionMenu(e.clientX, e.clientY); });
			host.append(row);
		}
	};

	renderFolder(null, 0);
	if (!host.children.length) {
		const p = document.createElement('p');
		p.className = 'muted pad-sm';
		p.textContent = '등록된 SSH 세션이 없습니다.';
		host.append(p);
	}
}

export async function promptNewSshFolder(parentId: string | null = null) {
	const name = await openPromptModal({ title: '새 폴더', label: '폴더 이름', placeholder: '운영 서버' });
	if (!name) return;
	await api('/api/vssh/folders', { method: 'POST', body: { name, parentId } });
	await loadVsshTree();
}

async function promptRenameSshFolder(folder: any) {
	const name = await openPromptModal({ title: '폴더 이름 변경', label: '새 폴더 이름', value: folder.name });
	if (!name || name === folder.name) return;
	await api(`/api/vssh/folders/${encodeURIComponent(folder.id)}`, { method: 'PUT', body: { name } });
	await loadVsshTree();
}

async function deleteSshFolder(folder: any) {
	const ok = await openConfirmModal({ title: '폴더 삭제', message: `“${folder.name}” 폴더와 하위 세션을 삭제할까요?`, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	await api(`/api/vssh/folders/${encodeURIComponent(folder.id)}`, { method: 'DELETE' });
	await loadVsshTree();
}

async function deleteSshSession(s: any) {
	const ok = await openConfirmModal({ title: '세션 삭제', message: `“${s.sessionName}” 세션을 삭제할까요?`, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	if (s.sessionType === 'wsl' && s.wslTarget) {
		const dismissed = new Set(loadLocalJson('htools.vssh.dismissedWslTargets', []));
		dismissed.add(s.wslTarget);
		localStorage.setItem('htools.vssh.dismissedWslTargets', JSON.stringify([...dismissed]));
	}
	await api(`/api/vssh/sessions/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
	await loadVsshTree();
}

export async function pasteSshSession(parentId: string | null) {
	const clip = state.vssh.clipboard;
	if (!clip?.session) return;
	const s = clip.session;
	if (clip.mode === 'cut') {
		await api(`/api/vssh/sessions/${encodeURIComponent(s.id)}`, { method: 'PUT', body: { ...s, parentId } });
		state.vssh.clipboard = null;
	} else {
		await api('/api/vssh/sessions', { method: 'POST', body: { ...s, sessionName: `${s.sessionName} 복사본`, parentId } });
	}
	await loadVsshTree();
}
