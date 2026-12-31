import { api } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { closeDrawer } from '../layout/drawer.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { toast } from '../ui/toast.ts';
import { openConverterPage } from './converter.ts';
import {
	openVsmmFloatingWindow,
	restoreVsmmFloatingWindow,
	saveVsmmFloatingWindow,
	syncVsmmFloatingWindowAfterRename
} from './floating-windows.ts';
import {
	convertVsmmFormat,
	deleteVsmmNote,
	getVsmmTabByNoteId,
	openVsmmNote,
	openVsmmNoteInSplit,
	reloadVsmmNote,
	saveVsmmTab,
	syncVsmmTabAfterRename,
	toggleVsmmFavorite
} from './note-tabs.ts';
import type { InlineNoteEdit, NoteItem } from '../types.ts';

// ═══════════════════════════════════════════════════════════════════════════
// VSMM MODULE (Template Converter Page + Fixed Focus Check)
// ═══════════════════════════════════════════════════════════════════════════
function indexVsmmTree(items: NoteItem[]) {
	for (const item of items) {
		state.vsmm.noteById.set(item.id, item);
		if (item.children?.length) indexVsmmTree(item.children);
	}
}

export async function loadVsmmTree() {
	const { by, direction } = state.vsmm.sort;
	const data = await api(`/api/vsmm/tree?by=${encodeURIComponent(by)}&direction=${encodeURIComponent(direction)}`);
	state.vsmm.notes = data.notes || [];
	state.vsmm.favorites = data.favorites || [];
	state.vsmm.noteById.clear();
	indexVsmmTree(state.vsmm.notes);
	if (state.vsmm.inlineEdit) {
		qsa('#vsmm-tree .tree-row, #vsmm-favorites .tree-row').forEach(el => {
			el.classList.toggle('active', el.dataset.id === state.vsmm.selectedId);
		});
	} else {
		renderVsmmTree();
	}
}

export function defaultTimestampName(format = 'markdown') {
	const now = new Date();
	const pad = (n: any) => String(n).padStart(2, '0');
	const ext = format === 'text' ? '.txt' : '.md';
	return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${ext}`;
}

export function beginVsmmInline(action: string, id = '', format = 'markdown') {
	if (action === 'rename') {
		const item = state.vsmm.noteById.get(id);
		if (!item) return;
		state.vsmm.inlineEdit = { action: 'rename', id, name: item.name, originalName: item.name, format: item.format, originalFormat: item.format, createdAt: Date.now() };
	} else if (action === 'newChildNote') {
		if (!state.vsmm.noteById.has(id)) {
			beginVsmmInline('newNote', '', format);
			return;
		}
		state.vsmm.expanded.add(id);
		state.vsmm.inlineEdit = { action: 'newChildNote', id, name: defaultTimestampName(format), originalName: '', format, originalFormat: format, createdAt: Date.now() };
	} else {
		state.vsmm.inlineEdit = { action: 'newNote', id: '', name: defaultTimestampName(format), originalName: '', format, originalFormat: format, createdAt: Date.now() };
	}
	renderVsmmTree();
	const focusInlineInput = (selectAll: boolean) => {
		const input = qs('.tree-inline-form input');
		if (!input) return;
		input.scrollIntoView({ block: 'nearest' });
		input.focus();
		if (selectAll) {
			const dot = input.value.lastIndexOf('.');
			if (dot > 0 && action !== 'rename') input.setSelectionRange(0, dot);
			else input.select();
		}
	};
	focusInlineInput(true);
	requestAnimationFrame(() => {
		const input = qs('.tree-inline-form input');
		if (input && document.activeElement !== input) {
			focusInlineInput(true);
		}
	});
}

export async function flushActiveVsmmBeforeRename(targetId: string) {
	const floatWin = state.vsmm.floatingWindows.find(w => w.note.id === targetId);
	if (floatWin) {
		clearTimeout(floatWin.autoSaveTimer);
		floatWin.autoSaveTimer = null;
		if (floatWin.savingPromise) {
			await floatWin.savingPromise.catch((): undefined => undefined);
		}
		while (floatWin.dirty && !floatWin.closed) {
			await saveVsmmFloatingWindow(floatWin, true);
		}
	}
	const tab = getVsmmTabByNoteId(targetId);
	if (tab) {
		clearTimeout(tab.autoSaveTimer);
		tab.autoSaveTimer = null;
		if (tab.savingPromise) {
			await tab.savingPromise.catch((): undefined => undefined);
		}
		while (tab.dirty && !tab.closed) {
			await saveVsmmTab(tab, true);
		}
	}
}

function buildVsmmInlineRow(edit: InlineNoteEdit, depth: number) {
	const form = document.createElement('form');
	form.className = 'tree-inline-form';
	form.style.paddingLeft = `${depth * 14 + 14}px`;

	const input = document.createElement('input');
	input.type = 'text';
	input.value = edit.name;
	input.autocomplete = 'off';

	const toggle = document.createElement('button');
	toggle.type = 'button';
	toggle.className = 'vsmm-quick-format-btn';
	const syncToggle = () => { toggle.textContent = edit.format === 'text' ? 'TXT' : 'MD'; };
	syncToggle();
	toggle.addEventListener('mousedown', e => e.preventDefault());
	toggle.addEventListener('click', () => {
		edit.format = edit.format === 'text' ? 'markdown' : 'text';
		if (edit.action !== 'rename' || /\.(?:md|txt|vsmm)$/i.test(input.value)) {
			const stem = input.value.replace(/(?:\.vsmm\.md|\.vsmm|\.md|\.txt)$/i, '');
			input.value = `${stem}${edit.format === 'text' ? '.txt' : '.md'}`;
			edit.name = input.value;
		}
		syncToggle();
		input.focus();
	});

	let submitted = false;
	let isComposing = false;
	const blurReadyAt = (edit.createdAt || Date.now()) + 220;

	const cancel = () => {
		if (submitted || state.vsmm.inlineEdit !== edit) return;
		submitted = true;
		state.vsmm.inlineEdit = null;
		renderVsmmTree();
	};

	const commit = async () => {
		if (submitted || state.vsmm.inlineEdit !== edit) return;
		submitted = true;
		const val = input.value.trim();
		const inferredFormat = val.toLowerCase().endsWith('.txt') ? 'text' : (val.toLowerCase().endsWith('.md') || val.toLowerCase().endsWith('.vsmm') ? 'markdown' : edit.format);
		state.vsmm.inlineEdit = null;
		if (!val || (edit.action === 'rename' && val === edit.originalName && inferredFormat === edit.originalFormat)) {
			renderVsmmTree();
			return;
		}
		try {
			if (edit.action === 'rename') {
				await flushActiveVsmmBeforeRename(edit.id);
				const res = await api('/api/vsmm/notes/rename', { method: 'POST', body: { id: edit.id, newName: val, format: inferredFormat } });
				await loadVsmmTree();
				await syncVsmmTabAfterRename(edit.id, res.id);
				await syncVsmmFloatingWindowAfterRename(edit.id, res.id);
			} else {
				const parentId = edit.action === 'newChildNote' ? edit.id : null;
				const created = await api('/api/vsmm/notes', { method: 'POST', body: { name: val, parentId, format: inferredFormat } });
				if (parentId) state.vsmm.expanded.add(parentId);
				await loadVsmmTree();
				await openVsmmNote(created.id);
			}
		} catch (err) {
			toast(err.message);
			renderVsmmTree();
		}
	};

	input.addEventListener('input', () => {
		edit.name = input.value;
	});
	input.addEventListener('compositionstart', () => { isComposing = true; });
	input.addEventListener('compositionend', () => { isComposing = false; });
	input.addEventListener('keydown', e => {
		e.stopPropagation();
		if (isComposing || e.isComposing || e.keyCode === 229) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			cancel();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			void commit();
		}
	});
	input.addEventListener('blur', e => {
		if (submitted || state.vsmm.inlineEdit !== edit) return;
		if (!input.isConnected) return;
		if (e.relatedTarget && form.contains(e.relatedTarget as Node)) return;
		if (Date.now() < blurReadyAt) {
			requestAnimationFrame(() => {
				if (!submitted && state.vsmm.inlineEdit === edit && input.isConnected) {
					input.focus();
				}
			});
			return;
		}
		void commit();
	});
	form.addEventListener('submit', e => {
		e.preventDefault();
		if (isComposing) return;
		void commit();
	});
	form.append(input, toggle);
	return form;
}

function filterVsmmItems(items: NoteItem[], q: string) {
	if (!q) return items;
	const lower = q.toLowerCase();
	const out = [];
	for (const item of items) {
		const children: any = filterVsmmItems(item.children || [], q);
		if (item.name.toLowerCase().includes(lower) || children.length > 0) {
			out.push({ ...item, children, hasChildren: children.length > 0 });
		}
	}
	return out;
}

export function renderVsmmTree() {
	const favHost = qs('#vsmm-favorites');
	const treeHost = qs('#vsmm-tree');
	favHost.replaceChildren();
	treeHost.replaceChildren();

	const q = state.vsmm.search.trim();
	const favs = q ? state.vsmm.favorites.filter(f => f.name.toLowerCase().includes(q.toLowerCase())) : state.vsmm.favorites;
	if (!favs.length) {
		const p = document.createElement('p');
		p.className = 'muted pad-sm';
		p.textContent = '메모 우클릭으로 즐겨찾기에 고정하세요.';
		favHost.append(p);
	} else {
		for (const fav of favs) {
			favHost.append(createVsmmRow({ ...fav, pinned: true, hasChildren: false }, 0, true));
		}
	}

	const filtered = filterVsmmItems(state.vsmm.notes, q);
	const edit = state.vsmm.inlineEdit;

	const renderItems = (items: NoteItem[], depth: number) => {
		for (const item of items) {
			if (edit?.action === 'rename' && edit.id === item.id) {
				treeHost.append(buildVsmmInlineRow(edit, depth));
			} else {
				treeHost.append(createVsmmRow(item, depth, false));
			}
			const open = !!q || state.vsmm.expanded.has(item.id) || (edit?.action === 'newChildNote' && edit.id === item.id);
			if (open && item.children?.length) {
				renderItems(item.children, depth + 1);
			}
			if (edit?.action === 'newChildNote' && edit.id === item.id) {
				treeHost.append(buildVsmmInlineRow(edit, depth + 1));
			}
		}
	};

	renderItems(filtered, 0);
	if (edit?.action === 'newNote') {
		treeHost.append(buildVsmmInlineRow(edit, 0));
	}
	if (!filtered.length && !edit) {
		const p = document.createElement('p');
		p.className = 'muted pad-sm';
		p.textContent = q ? '일치하는 메모가 없습니다.' : '아직 메모가 없습니다. 새 노트를 눌러 시작하세요.';
		treeHost.append(p);
	}
}

function createVsmmRow(item: NoteItem, depth: number, isFavSection: boolean) {
	const row = document.createElement('div');
	row.className = 'tree-row';
	if (state.vsmm.activeNote?.id === item.id || state.vsmm.selectedId === item.id) row.classList.add('active');
	if (state.vsmm.clipboard?.mode === 'cut' && state.vsmm.clipboard.ids.includes(item.id)) row.classList.add('cut');
	row.style.paddingLeft = `${depth * 14 + 6}px`;
	row.dataset.id = item.id;
	row.draggable = true;

	if (!isFavSection) {
		const caret = document.createElement('span');
		caret.className = 'tree-icon';
		caret.style.width = '14px';
		caret.innerHTML = item.hasChildren
			? (state.vsmm.expanded.has(item.id) ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed)
			: '';
		if (item.hasChildren) {
			caret.addEventListener('click', e => {
				e.stopPropagation();
				if (state.vsmm.expanded.has(item.id)) state.vsmm.expanded.delete(item.id);
				else state.vsmm.expanded.add(item.id);
				renderVsmmTree();
			});
		}
		row.append(caret);
	}

	const docIcon = document.createElement('span');
	docIcon.className = 'tree-icon';
	docIcon.innerHTML = item.format === 'text' ? SVG_ICONS.textNote : SVG_ICONS.note;

	const name = document.createElement('span');
	name.className = 'tree-name';
	name.textContent = item.name;

	row.append(docIcon, name);
	if (item.format === 'text') {
		const b = document.createElement('span');
		b.className = 'format-badge';
		b.textContent = 'TXT';
		row.append(b);
	}

	const actions = document.createElement('span');
	actions.className = 'row-inline-actions';

	const starBtn = document.createElement('button');
	starBtn.type = 'button';
	starBtn.className = 'tree-action-btn' + (item.pinned ? ' pinned' : '');
	starBtn.innerHTML = item.pinned ? SVG_ICONS.starFilled : SVG_ICONS.star;
	starBtn.title = item.pinned ? '즐겨찾기 해제' : '즐겨찾기에 고정';
	starBtn.addEventListener('click', e => {
		e.stopPropagation();
		void toggleVsmmFavorite(item.id, !item.pinned);
	});

	const more = document.createElement('button');
	more.type = 'button';
	more.className = 'tree-action-btn';
	more.innerHTML = SVG_ICONS.more;
	more.title = '더보기';
	more.addEventListener('click', e => {
		e.stopPropagation();
		const r = more.getBoundingClientRect();
		openVsmmItemMenu(item, r.left, r.bottom + 4, isFavSection);
	});

	actions.append(starBtn, more);
	row.append(actions);

	row.addEventListener('click', e => {
		state.vsmm.selectedId = item.id;
		clearTimeout(state.vsmm.rowClickTimer);
		if (e.detail >= 2) return;
		const openWin = state.vsmm.floatingWindows.find(w => w.note.id === item.id);
		if (openWin) {
			closeDrawer();
			restoreVsmmFloatingWindow(openWin);
			renderVsmmTree();
			return;
		}
		state.vsmm.rowClickTimer = setTimeout(() => {
			state.vsmm.rowClickTimer = null;
			closeDrawer();
			void openVsmmNote(item.id);
		}, 180);
	});
	row.addEventListener('dblclick', e => {
		e.stopPropagation();
		clearTimeout(state.vsmm.rowClickTimer);
		state.vsmm.rowClickTimer = null;
		state.vsmm.selectedId = item.id;
		closeDrawer();
		void openVsmmFloatingWindow(item.id);
	});
	row.addEventListener('contextmenu', e => {
		e.preventDefault();
		e.stopPropagation();
		state.vsmm.selectedId = item.id;
		renderVsmmTree();
		openVsmmItemMenu(item, e.clientX, e.clientY, isFavSection);
	});

	// Drag & drop reparenting
	if (!isFavSection) {
		row.addEventListener('dragstart', e => {
			state.vsmm.draggingId = item.id;
			e.dataTransfer?.setData('text/plain', item.id);
		});
		row.addEventListener('dragover', e => {
			if (state.vsmm.draggingId && state.vsmm.draggingId !== item.id) {
				e.preventDefault();
				row.classList.add('drop-target');
			}
		});
		row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
		row.addEventListener('drop', async e => {
			row.classList.remove('drop-target');
			if (!state.vsmm.draggingId || state.vsmm.draggingId === item.id) return;
			e.preventDefault();
			e.stopPropagation();
			const srcId = state.vsmm.draggingId;
			state.vsmm.draggingId = null;
			try {
				await api('/api/vsmm/notes/move', { method: 'POST', body: { ids: [srcId], targetParent: item.id } });
				state.vsmm.expanded.add(item.id);
				await loadVsmmTree();
			} catch (err) {
				toast(err.message);
			}
		});
	} else {
		wireVsmmFavoriteDrag(row, item.id);
	}
	return row;
}

/** Lets a favorite row be dragged above or below another favorite. */
function wireVsmmFavoriteDrag(row: any, id: string) {
	const clearMarker = () => row.classList.remove('drop-before', 'drop-after');
	const isAfter = (e: any) => {
		const rect = row.getBoundingClientRect();
		return e.clientY > rect.top + rect.height / 2;
	};
	row.addEventListener('dragstart', (e: DragEvent) => {
		state.vsmm.draggingFavoriteId = id;
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('application/x-htools-vsmm-favorite', id);
	});
	row.addEventListener('dragend', () => { state.vsmm.draggingFavoriteId = null; });
	row.addEventListener('dragover', (e: DragEvent) => {
		if (!state.vsmm.draggingFavoriteId || state.vsmm.draggingFavoriteId === id) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = 'move';
		const after = isAfter(e);
		row.classList.toggle('drop-before', !after);
		row.classList.toggle('drop-after', after);
	});
	row.addEventListener('dragleave', clearMarker);
	row.addEventListener('drop', (e: DragEvent) => {
		clearMarker();
		const draggedId = state.vsmm.draggingFavoriteId;
		state.vsmm.draggingFavoriteId = null;
		if (!draggedId || draggedId === id) return;
		e.preventDefault();
		e.stopPropagation();
		const ids = state.vsmm.favorites.map(favorite => favorite.id).filter(favoriteId => favoriteId !== draggedId);
		void moveVsmmFavorite(draggedId, isAfter(e) ? ids[ids.indexOf(id) + 1] ?? null : id);
	});
}

async function moveVsmmFavorite(id: string, beforeId: string | null) {
	try {
		await api('/api/vsmm/notes/favorite/move', { method: 'POST', body: { id, beforeId } });
		await loadVsmmTree();
	} catch (error) {
		toast(error.message);
	}
}

function openVsmmItemMenu(item: NoteItem, x: number, y: number, isFavSection = false) {
	const favoriteIds = isFavSection ? state.vsmm.favorites.map(favorite => favorite.id) : [];
	const favoriteIndex = favoriteIds.indexOf(item.id);
	const items: any[] = [
		{ label: '창모드로 열기', onClick: (): any => void openVsmmFloatingWindow(item.id) },
		{ label: '오른쪽 분단으로 열기', onClick: (): any => void openVsmmNoteInSplit(item.id, 'right') },
		{ label: '새로 읽어오기', onClick: (): any => void reloadVsmmNote(item.id) },
		'divider',
		{ label: '하위 메모 추가', onClick: () => beginVsmmInline('newChildNote', item.id, 'markdown') },
		{ label: '하위 텍스트 메모 추가 (.txt)', onClick: () => beginVsmmInline('newChildNote', item.id, 'text') },
		{ label: item.pinned ? '즐겨찾기 해제' : '즐겨찾기에 고정', onClick: (): any => void toggleVsmmFavorite(item.id, !item.pinned) },
		...(favoriteIndex > 0 ? [{ label: '즐겨찾기 위로 이동', onClick: (): any => void moveVsmmFavorite(item.id, favoriteIds[favoriteIndex - 1]) }] : []),
		...(favoriteIndex >= 0 && favoriteIndex < favoriteIds.length - 1 ? [{ label: '즐겨찾기 아래로 이동', onClick: (): any => void moveVsmmFavorite(item.id, favoriteIds[favoriteIndex + 2] ?? null) }] : []),
		{ label: '이름 바꾸기', shortcut: 'F2', onClick: () => beginVsmmInline('rename', item.id) },
		{
			label: item.format === 'text' ? 'Markdown 노트(.md)로 변환' : '텍스트 노트(.txt)로 변환',
			onClick: (): any => void convertVsmmFormat(item)
		},
		'divider',
		{ label: '복제', shortcut: 'Ctrl+D', onClick: (): any => void duplicateVsmmNotes([item.id]) },
		{ label: '복사', shortcut: 'Ctrl+C', onClick: () => { state.vsmm.clipboard = { mode: 'copy', ids: [item.id] }; renderVsmmTree(); } },
		{ label: '잘라내기', shortcut: 'Ctrl+X', onClick: () => { state.vsmm.clipboard = { mode: 'cut', ids: [item.id] }; renderVsmmTree(); } }
	];
	if (state.vsmm.clipboard?.ids?.length) {
		items.push({ label: '붙여넣기', shortcut: 'Ctrl+V', onClick: (): any => void pasteVsmmNotes(item.id) });
	}
	items.push(
		'divider',
		{ label: '노트 링크 복사', onClick: () => { navigator.clipboard?.writeText(`[${item.name}](#vsmm-note/${item.uid})`); toast('노트 하이퍼링크를 복사했습니다.'); } },
		{ label: item.format === 'text' ? '텍스트 복사' : 'Markdown으로 복사', onClick: (): any => void copyVsmmContent(item.id) },
		'divider',
		{ label: '메모 삭제', shortcut: 'Del', danger: true, onClick: (): any => void deleteVsmmNote(item) }
	);
	showContextMenu(x, y, items);
}

export function openVsmmRootMenu(x: number, y: number) {
	const items: any[] = [
		{ label: '새 노트', onClick: () => beginVsmmInline('newNote', '', 'markdown') },
		{ label: '새 텍스트 노트', onClick: () => beginVsmmInline('newNote', '', 'text') },
		'divider',
		{ label: '서버에서 전체 새로 읽어오기', onClick: (): any => void reloadVsmmNote(state.vsmm.activeNote?.id) },
		{ label: '템플릿 변환', onClick: openConverterPage }
	];
	if (state.vsmm.clipboard?.ids?.length) {
		items.push('divider', { label: '최상위로 붙여넣기', onClick: (): any => void pasteVsmmNotes(null) });
	}
	showContextMenu(x, y, items);
}

export async function duplicateVsmmNotes(ids: string[], targetParent?: string | null) {
	try {
		await api('/api/vsmm/notes/duplicate', { method: 'POST', body: { ids, targetParent } });
		await loadVsmmTree();
	} catch (err) {
		toast(err.message);
	}
}

export async function pasteVsmmNotes(targetParent?: string | null) {
	const clip = state.vsmm.clipboard;
	if (!clip?.ids?.length) return;
	try {
		if (clip.mode === 'copy') {
			await duplicateVsmmNotes(clip.ids, targetParent);
		} else {
			await api('/api/vsmm/notes/move', { method: 'POST', body: { ids: clip.ids, targetParent } });
			state.vsmm.clipboard = null;
			await loadVsmmTree();
		}
	} catch (err) {
		toast(err.message);
	}
}

async function copyVsmmContent(id: string) {
	const note = await api(`/api/vsmm/note?id=${encodeURIComponent(id)}`);
	await navigator.clipboard?.writeText(note.format === 'text' ? note.content : note.markdown);
	toast(note.format === 'text' ? '텍스트를 복사했습니다.' : 'Markdown을 복사했습니다.');
}
