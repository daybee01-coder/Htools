import { api } from '../core/api.ts';
import { copyTextToClipboard } from '../core/clipboard.ts';
import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import {
	dropDbObjectsWithConfirm,
	extractAndOpenDdl,
	generateTableDmlQuery,
	openDbObjectDetailModal
} from './objects.ts';
import { deleteDbProfile, openDbProfileModal, renameDbProfile, testDbProfile } from './profile-modal.ts';
import { selectTop200 } from './query.ts';
import { persistDbConnectionState, restoreDbSessionConnections } from './session-state.ts';
import { addSqlTab, getActiveSqlTab } from './sql-tabs.ts';
import { dbDialectIconPath, syncDbConnectionSelector } from './statusbar.ts';
import { catalogMatches, objectMatches, profileMatchesDirectly, schemaNameMatches } from './tree-search.ts';
import { copyDbConnectionUrl } from './url-modal.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { openConfirmModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi, resolveDbProfileForLocalBridge } from '../vssh/local-bridge.ts';
import type { DbObjectRef, DbProfile } from '../../shared/db/types.ts';

export async function moveDbTreeItem(item: any, targetFolder = '') {
	if (!item) return;
	const dest = String(targetFolder || '').trim().replace(/^\/+|\/+$/g, '');
	if (dest && state.dbconn.collapsedFolders.has(dest)) {
		state.dbconn.collapsedFolders.delete(dest);
		localStorage.setItem('htools.db.collapsedFolders', JSON.stringify([...state.dbconn.collapsedFolders]));
	}
	if (item.type === 'profile') {
		const profile = state.dbconn.profiles.find(p => p.id === item.id);
		if (!profile || (profile.folder || '') === dest) return;
		try {
			await api(`/api/dbconn/profiles/${encodeURIComponent(item.id)}/move`, { method: 'POST', body: { folder: dest } });
			await loadDbProfiles();
			toast(`“${profile.name}” 연결을 ${dest || '최상위'}(으)로 이동했습니다.`);
		} catch (err) {
			toast(err.message);
		}
		return;
	}
	if (item.type === 'folder') {
		const src = String(item.folder || '').trim();
		if (!src) return;
		if (dest === src || dest.startsWith(`${src}/`)) {
			toast('폴더를 자기 자신이나 하위 폴더로 이동할 수 없습니다.');
			return;
		}
		try {
			await api('/api/dbconn/folders/move', { method: 'POST', body: { sourceFolder: src, targetParentFolder: dest } });
			await loadDbProfiles();
			toast(`“${src}” 폴더를 ${dest || '최상위'}(으)로 이동했습니다.`);
		} catch (err) {
			toast(err.message);
		}
	}
}

export async function loadDbProfiles() {
	const data = await api('/api/dbconn/profiles');
	state.dbconn.folders = data.folders || [];
	state.dbconn.profiles = data.profiles || [];
	const validIds = new Set(state.dbconn.profiles.map(p => p.id));
	for (const id of [...state.dbconn.connectedProfileIds]) {
		if (!validIds.has(id)) {
			state.dbconn.connectedProfileIds.delete(id);
			state.dbconn.catalogs.delete(id);
			state.dbconn.expandedProfiles.delete(id);
		}
	}
	if (state.dbconn.selectedFolder && !state.dbconn.folders.includes(state.dbconn.selectedFolder)) {
		state.dbconn.selectedFolder = '';
	}
	const tab = getActiveSqlTab();
	syncDbConnectionSelector(tab?.profileId ?? state.dbconn.activeProfileId ?? null);
	renderDbProfiles();
	if (!state.dbconn.sessionRestored) {
		void restoreDbSessionConnections();
	}
}

export function renderDbProfiles() {
	const host = qs('#db-profiles');
	host.replaceChildren();
	state.dbconn.visibleObjectOrder = [];
	if (!state.dbconn.profiles.length && !state.dbconn.folders.length) {
		host.innerHTML = '<p class="muted pad-sm">등록된 데이터베이스 연결이 없습니다.</p>';
		return;
	}

	const query = (state.dbconn.search || '').trim().toLowerCase();
	const { grouped, rootProfiles } = groupMatchingProfiles(query);
	let renderedCount = 0;
	for (const [folder, list] of grouped.entries()) {
		if (query && !folder.toLowerCase().includes(query) && !list.length) continue;
		renderedCount += 1;
		const collapsed = !query && state.dbconn.collapsedFolders.has(folder);
		host.append(createFolderRow(folder, list.length, collapsed, Boolean(query)));
		if (!collapsed) {
			for (const p of list) renderProfile(host, p, query, 1);
		}
	}
	for (const p of rootProfiles) {
		renderedCount += 1;
		renderProfile(host, p, query, 0);
	}
	if (query && renderedCount === 0) {
		const p = document.createElement('p');
		p.className = 'muted pad-sm';
		p.textContent = '일치하는 연결 또는 객체가 없습니다.';
		host.append(p);
	}
}

function groupMatchingProfiles(query: string) {
	const grouped = new Map<string, DbProfile[]>();
	for (const f of state.dbconn.folders) grouped.set(f, []);
	const rootProfiles: DbProfile[] = [];
	for (const p of state.dbconn.profiles) {
		if (!profileMatchesDirectly(p, query) && !catalogMatches(p, query)) continue;
		if (p.folder) {
			if (!grouped.has(p.folder)) grouped.set(p.folder, []);
			grouped.get(p.folder).push(p);
		} else {
			rootProfiles.push(p);
		}
	}
	return { grouped, rootProfiles };
}

// ── 폴더 ──────────────────────────────────────────────────────────────────
function createFolderRow(folder: string, profileCount: number, collapsed: boolean, searching: boolean) {
	const row = createBranchRow({ open: !collapsed, name: folder, count: profileCount || '', indent: 6 });
	if (state.dbconn.selectedFolder === folder) row.classList.add('active');
	row.dataset.dbFolder = folder;
	row.addEventListener('click', () => {
		state.dbconn.selectedFolder = folder;
		// 검색 중에는 접힌 폴더도 펼쳐 보이므로 접힘 상태를 바꾸지 않는다.
		if (!searching) {
			if (state.dbconn.collapsedFolders.has(folder)) state.dbconn.collapsedFolders.delete(folder);
			else state.dbconn.collapsedFolders.add(folder);
			localStorage.setItem('htools.db.collapsedFolders', JSON.stringify([...state.dbconn.collapsedFolders]));
		}
		renderDbProfiles();
	});
	makeRowDraggable(row, { type: 'folder', folder }, `db-folder:${folder}`);
	acceptDropOnFolder(row, folder);
	row.addEventListener('contextmenu', e => {
		e.preventDefault();
		e.stopPropagation();
		showContextMenu(e.clientX, e.clientY, [
			{ label: '커넥션 추가', onClick: () => openDbProfileModal(null, folder) },
			{ label: '폴더 삭제', danger: true, onClick: () => deleteDbFolder(folder) }
		]);
	});
	return row;
}

async function deleteDbFolder(folder: string) {
	const ok = await openConfirmModal({ title: '폴더 삭제', message: `“${folder}” 폴더를 삭제할까요? (안의 연결은 최상위로 이동됩니다)`, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	try {
		await api(`/api/dbconn/folders?folder=${encodeURIComponent(folder)}`, { method: 'DELETE' });
		await loadDbProfiles();
	} catch (err) {
		toast(err.message);
	}
}

// ── 드래그 이동 ───────────────────────────────────────────────────────────
function makeRowDraggable(row: HTMLElement, item: any, dragText: string) {
	row.draggable = true;
	row.addEventListener('dragstart', e => {
		state.dbconn.draggingTreeItem = item;
		row.classList.add('dragging');
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('text/plain', dragText);
	});
	row.addEventListener('dragend', () => {
		state.dbconn.draggingTreeItem = null;
		row.classList.remove('dragging');
		clearDbDropHighlights();
	});
}

function acceptDropOnFolder(row: HTMLElement, folder: string) {
	row.addEventListener('dragover', e => {
		const dragging = state.dbconn.draggingTreeItem;
		if (!dragging) return;
		if (dragging.type === 'folder' && (dragging.folder === folder || folder.startsWith(`${dragging.folder}/`))) return;
		e.preventDefault();
		e.stopPropagation();
		e.dataTransfer.dropEffect = 'move';
		clearDbDropHighlights();
		row.classList.add('drop-target');
	});
	row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
	row.addEventListener('drop', e => {
		const dragging = state.dbconn.draggingTreeItem;
		if (!dragging) return;
		e.preventDefault();
		e.stopPropagation();
		state.dbconn.draggingTreeItem = null;
		clearDbDropHighlights();
		void moveDbTreeItem(dragging, folder);
	});
}

function clearDbDropHighlights() {
	qsa('#view-dbconn .drop-target').forEach(el => el.classList.remove('drop-target'));
}

// ── 프로필 ────────────────────────────────────────────────────────────────
function renderProfile(host: HTMLElement, p: any, query: string, depth: number) {
	const connected = state.dbconn.connectedProfileIds.has(p.id);
	const expanded = connected && (state.dbconn.expandedProfiles.has(p.id) || catalogMatches(p, query));
	host.append(createProfileRow(p, depth, connected, expanded));

	const catalog = state.dbconn.catalogs.get(p.id);
	if (!expanded || !catalog) return;
	// 연결 자체가 검색어와 맞으면 그 아래는 거르지 않는다.
	const objectQuery = profileMatchesDirectly(p, query) ? '' : query;
	for (const schema of catalog.schemas || []) renderSchema(host, p, schema, objectQuery, depth + 1);
}

function createProfileRow(p: any, depth: number, connected: boolean, expanded: boolean) {
	const envLabel = p.environment === 'production' ? '운영' : (p.environment === 'staging' ? '스테이징' : '개발');
	const iconSrc = dbDialectIconPath(p, connected);
	const row = document.createElement('div');
	row.className = 'tree-row' + (state.dbconn.activeProfileId === p.id && connected ? ' active' : '');
	row.dataset.dbProfileId = p.id;
	row.style.paddingLeft = `${depth * 14 + 6}px`;
	row.innerHTML = `
			<span class="tree-icon" style="width:12px">${expanded ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed}</span>
			<img class="db-dialect-icon" src="${iconSrc}" alt="${p.dialect}" title="${p.dialect.toUpperCase()} · ${envLabel}${connected ? ' · 연결됨' : ' · 연결 안 됨'}">
			<span class="tree-name"></span>
			${p.useLocalBridge ? '<span class="format-badge" title="내 PC 로컬 브리지(127.0.0.1)에서 직접 연결">로컬</span>' : ''}
			${p.readOnly ? '<span class="format-badge" title="읽기 전용">RO</span>' : ''}
			<button type="button" class="tree-action-btn">${SVG_ICONS.more}</button>`;
	qs('.tree-name', row).textContent = p.name;
	makeRowDraggable(row, { type: 'profile', id: p.id }, `db-profile:${p.id}`);
	row.addEventListener('click', () => {
		state.dbconn.selectedFolder = '';
		void toggleDbProfileExpand(p);
	});
	qs('.tree-action-btn', row).addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		openProfileMenu(r.left, r.bottom + 4, p, connected);
	});
	row.addEventListener('contextmenu', e => {
		e.preventDefault();
		e.stopPropagation();
		openProfileMenu(e.clientX, e.clientY, p, connected);
	});
	return row;
}

function openProfileMenu(x: number, y: number, p: any, connected: boolean) {
	const menuItems: any[] = connected
		? [
			{ label: '스키마 새로고침', onClick: (): any => void connectDbProfile(p, { expand: true, forceReload: true }) },
			{ label: '연결 해제', onClick: () => disconnectDbProfile(p) }
		]
		: [
			{ label: '연결', onClick: (): any => void connectDbProfile(p, { expand: true, forceReload: false }) }
		];
	menuItems.push(
		{ label: '연결 테스트', onClick: (): any => void testDbProfile(p.id) },
		{ label: '새 SQL 편집기', onClick: () => addSqlTab('', p.id) },
		{ label: '연결 URL 복사', onClick: () => copyDbConnectionUrl(p) },
		'divider',
		{ label: '편집', onClick: () => openDbProfileModal(p) },
		{ label: '이름 변경', shortcut: 'F2', onClick: (): any => void renameDbProfile(p) },
		{ label: '복사', onClick: () => { state.dbconn.clipboardProfile = p; toast('연결을 복사했습니다.'); } },
		'divider',
		{ label: '삭제', danger: true, onClick: (): any => void deleteDbProfile(p) }
	);
	showContextMenu(x, y, menuItems);
}

// ── 스키마와 분류 ─────────────────────────────────────────────────────────
/** query가 비어 있지 않으면 맞는 객체만 남기고, 맞는 객체가 있는 스키마와 분류를 펼쳐 그린다. */
function renderSchema(host: HTMLElement, p: any, schema: any, query: string, depth: number) {
	const showAll = !query || schemaNameMatches(schema, query);
	const visible = (list: any[]) => (showAll ? (list || []) : (list || []).filter(o => objectMatches(o, query)));
	const categories = [
		{ id: 'tables', label: '테이블', items: visible(schema.tables), relation: true },
		{ id: 'views', label: '뷰', items: visible(schema.views), relation: true },
		{ id: 'indexes', label: '인덱스', items: visible(schema.indexes), relation: false },
		{ id: 'sequences', label: '시퀀스', items: visible(schema.sequences), relation: false },
		{ id: 'routines', label: '함수 · 프로시저', items: visible(schema.routines), relation: false }
	];
	const others = visible(schema.others);
	if (others.length) categories.push({ id: 'others', label: '기타 객체', items: others, relation: false });
	const totalCount = categories.reduce((sum, cat) => sum + cat.items.length, 0);
	if (!showAll && totalCount === 0) return;

	const schemaKey = `${p.id}::${schema.name}`;
	const open = state.dbconn.expandedSchemas.has(schemaKey) || (Boolean(query) && totalCount > 0);
	const row = createBranchRow({ open, name: schema.name, count: totalCount, indent: depth * 14 + 6 });
	row.addEventListener('click', () => {
		if (open) state.dbconn.expandedSchemas.delete(schemaKey);
		else {
			state.dbconn.expandedSchemas.add(schemaKey);
			state.dbconn.expandedCategories.add(`${schemaKey}::tables`);
		}
		renderDbProfiles();
	});
	host.append(row);
	if (!open) return;
	for (const cat of categories) {
		if (query && !cat.items.length) continue;
		renderCategory(host, p, schema, cat, Boolean(query), depth + 1);
	}
}

function renderCategory(host: HTMLElement, p: any, schema: any, cat: any, forceOpen: boolean, depth: number) {
	const catKey = `${p.id}::${schema.name}::${cat.id}`;
	const open = state.dbconn.expandedCategories.has(catKey) || forceOpen;
	const row = createBranchRow({ open, name: cat.label, count: cat.items.length, indent: depth * 14 + 6 });
	row.addEventListener('click', () => {
		if (open) state.dbconn.expandedCategories.delete(catKey);
		else state.dbconn.expandedCategories.add(catKey);
		renderDbProfiles();
	});
	host.append(row);
	if (!open) return;
	if (!cat.items.length) {
		const emptyRow = document.createElement('div');
		emptyRow.className = 'tree-row muted';
		emptyRow.style.paddingLeft = `${(depth + 1) * 14 + 18}px`;
		emptyRow.textContent = '항목 없음';
		host.append(emptyRow);
		return;
	}
	for (const obj of cat.items) {
		const objRef: DbObjectRef = {
			profileId: p.id,
			schema: obj.schema || schema.name,
			name: obj.name,
			kind: obj.kind || (cat.id === 'views' ? 'view' : 'table'),
			table: obj.table,
			dropArguments: obj.dropArguments
		};
		state.dbconn.visibleObjectOrder.push({ key: dbObjectKey(objRef), ref: objRef });
		if (cat.relation) renderRelation(host, p, schema, obj, objRef, depth + 1);
		else host.append(createObjectRow(p, obj, objRef, depth + 1));
	}
}

/** 폴더·스키마·분류처럼 펼침 표시와 개수가 있는 행을 만든다. */
function createBranchRow({ open, name, count, indent }: { open: boolean; name: string; count: number | string; indent: number }) {
	const row = document.createElement('div');
	row.className = 'tree-row';
	row.style.paddingLeft = `${indent}px`;
	row.innerHTML = `<span class="tree-icon" style="width:12px">${open ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed}</span><span class="tree-icon">${SVG_ICONS.folder}</span><span class="tree-name"></span><span class="tree-sub">${count}</span>`;
	qs('.tree-name', row).textContent = name;
	return row;
}

// ── 객체와 컬럼 ───────────────────────────────────────────────────────────
/** 테이블이나 뷰의 행을 그리고, 펼쳐져 있으면 컬럼을 이어서 그린다. */
function renderRelation(host: HTMLElement, p: any, schema: any, obj: any, objRef: DbObjectRef, depth: number) {
	const tableKey = `${p.id}::${schema.name}.${obj.name}`;
	const open = state.dbconn.expandedTables.has(tableKey);
	const subText = obj.estimatedRows !== undefined ? `~${obj.estimatedRows.toLocaleString()}행` : (obj.kind === 'materialized-view' ? 'MVIEW' : '');
	const row = document.createElement('div');
	row.className = objectRowClass(objRef);
	row.style.paddingLeft = `${depth * 14 + 6}px`;
	row.innerHTML = `<span class="tree-icon" style="width:12px">${open ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed}</span><span class="tree-icon">${iconForObjectKind(objRef.kind)}</span><span class="tree-name"></span>${subText ? `<span class="tree-sub">${subText}</span>` : ''}`;
	qs('.tree-name', row).textContent = obj.name;
	row.title = obj.comment ? `${obj.name} — ${obj.comment}` : `${schema.name}.${obj.name}`;
	row.addEventListener('click', e => handleObjectRowClick(e, p, objRef, true));
	row.addEventListener('dblclick', () => void selectTop200(p, schema.name, obj.name));
	row.addEventListener('contextmenu', e => openObjectContextMenu(e, p, objRef, true));
	host.append(row);
	if (!open) return;
	for (const column of state.dbconn.columnsCache.get(tableKey) || []) {
		host.append(createColumnRow(p, objRef, column, depth + 1));
	}
}

function createColumnRow(p: any, tableRef: DbObjectRef, c: any, depth: number) {
	const row = document.createElement('div');
	row.className = 'tree-row';
	row.style.paddingLeft = `${depth * 14 + 6}px`;
	row.innerHTML = `<span class="tree-icon">${c.isPrimaryKey ? SVG_ICONS.key : SVG_ICONS.column}</span><span class="tree-name"></span><span class="tree-sub"></span>`;
	qs('.tree-name', row).textContent = c.name;
	qs('.tree-sub', row).textContent = `${c.typeName}${c.nullable === false ? ' NN' : ''}`;
	row.title = c.comment ? `${c.name} (${c.typeName}) — ${c.comment}` : `${c.name} (${c.typeName})`;
	row.addEventListener('dblclick', () => void openDbObjectDetailModal(p, tableRef));
	row.addEventListener('contextmenu', e => {
		e.preventDefault();
		e.stopPropagation();
		showContextMenu(e.clientX, e.clientY, [
			{ label: '컬럼 이름 복사', onClick: () => { void copyTextToClipboard(c.name); toast('컬럼 이름을 복사했습니다.'); } },
			{ label: '테이블 상세 보기', onClick: (): any => void openDbObjectDetailModal(p, tableRef) }
		]);
	});
	return row;
}

/** 인덱스·시퀀스·함수처럼 펼칠 수 없는 객체의 행을 만든다. */
function createObjectRow(p: any, obj: any, objRef: DbObjectRef, depth: number) {
	const row = document.createElement('div');
	row.className = objectRowClass(objRef);
	row.style.paddingLeft = `${depth * 14 + 18}px`;
	row.innerHTML = `<span class="tree-icon">${iconForObjectKind(objRef.kind)}</span><span class="tree-name"></span>${obj.detail ? '<span class="tree-sub"></span>' : ''}`;
	qs('.tree-name', row).textContent = obj.name;
	if (obj.detail) qs('.tree-sub', row).textContent = obj.detail;
	row.title = obj.comment ? `${obj.name} — ${obj.comment}` : `${obj.name}${obj.detail ? ` (${obj.detail})` : ''}`;
	row.addEventListener('click', e => handleObjectRowClick(e, p, objRef, false));
	row.addEventListener('dblclick', () => void openDbObjectDetailModal(p, objRef));
	row.addEventListener('contextmenu', e => openObjectContextMenu(e, p, objRef, false));
	return row;
}

function dbObjectKey(ref: DbObjectRef) {
	return `${ref.profileId}::${ref.kind}::${ref.schema}.${ref.table ? `${ref.table}.` : ''}${ref.name}`;
}

function objectRowClass(objRef: DbObjectRef) {
	return 'tree-row' + (state.dbconn.selectedObjects.has(dbObjectKey(objRef)) ? ' selected' : '');
}

function iconForObjectKind(kind: string) {
	if (kind === 'table') return SVG_ICONS.table;
	if (kind === 'view' || kind === 'materialized-view') return SVG_ICONS.view;
	if (kind === 'index') return SVG_ICONS.index;
	if (kind === 'sequence') return SVG_ICONS.sequence;
	if (kind === 'function' || kind === 'procedure' || kind === 'package') return SVG_ICONS.routine;
	return SVG_ICONS.object;
}

// ── 객체 선택과 메뉴 ──────────────────────────────────────────────────────
function handleObjectRowClick(e: MouseEvent, p: any, objRef: DbObjectRef, isRelation: boolean) {
	const objKey = dbObjectKey(objRef);
	if (e.shiftKey && state.dbconn.lastSelectedObjectKey && selectObjectRange(objKey, objRef, e.ctrlKey || e.metaKey)) {
		renderDbProfiles();
		return;
	}
	if (e.ctrlKey || e.metaKey) {
		toggleObjectSelection(objKey, objRef);
		renderDbProfiles();
		return;
	}
	selectOnlyObject(objKey, objRef);
	if (isRelation) {
		void toggleDbTableColumns(p, objRef.schema, objRef.name);
	} else {
		renderDbProfiles();
	}
}

/** 마지막으로 선택한 객체부터 objKey까지 선택한다. 둘 중 하나가 화면에 없으면 아무것도 바꾸지 않고 false를 돌려준다. */
function selectObjectRange(objKey: string, objRef: DbObjectRef, keepSelection: boolean) {
	const order = state.dbconn.visibleObjectOrder;
	const fromIdx = order.findIndex(x => x.key === state.dbconn.lastSelectedObjectKey);
	const toIdx = order.findIndex(x => x.key === objKey);
	if (fromIdx === -1 || toIdx === -1) return false;
	const [lo, hi] = fromIdx < toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx];
	if (!keepSelection) state.dbconn.selectedObjects.clear();
	for (let i = lo; i <= hi; i++) {
		if (order[i].ref.profileId === objRef.profileId) {
			state.dbconn.selectedObjects.set(order[i].key, order[i].ref);
		}
	}
	return true;
}

function toggleObjectSelection(objKey: string, objRef: DbObjectRef) {
	// Keep multi-select within same DB connection
	for (const [k, v] of state.dbconn.selectedObjects.entries()) {
		if (v.profileId !== objRef.profileId) state.dbconn.selectedObjects.delete(k);
	}
	if (state.dbconn.selectedObjects.has(objKey)) state.dbconn.selectedObjects.delete(objKey);
	else state.dbconn.selectedObjects.set(objKey, objRef);
	state.dbconn.lastSelectedObjectKey = objKey;
}

function selectOnlyObject(objKey: string, objRef: DbObjectRef) {
	state.dbconn.selectedObjects = new Map([[objKey, objRef]]);
	state.dbconn.lastSelectedObjectKey = objKey;
}

/** 선택한 객체 중 화면에 보이는 것. 검색이나 접기로 가려진 객체를 모르고 삭제하지 않도록 작업 대상은 여기서 고른다. */
export function visibleSelectedObjects() {
	const visibleKeys = new Set(state.dbconn.visibleObjectOrder.map(entry => entry.key));
	return [...state.dbconn.selectedObjects].filter(([key]) => visibleKeys.has(key)).map(([, ref]) => ref);
}

function openObjectContextMenu(e: MouseEvent, p: any, objRef: DbObjectRef, isRelation: boolean) {
	e.preventDefault();
	e.stopPropagation();
	const objKey = dbObjectKey(objRef);
	if (!state.dbconn.selectedObjects.has(objKey)) {
		selectOnlyObject(objKey, objRef);
		renderDbProfiles();
	}
	const selected = visibleSelectedObjects().filter(o => o.profileId === p.id);
	const items = selected.length > 1 ? multiObjectMenuItems(p, selected) : objectMenuItems(p, objRef, isRelation);
	showContextMenu(e.clientX, e.clientY, items);
}

function multiObjectMenuItems(p: any, selected: DbObjectRef[]): any[] {
	return [
		{ label: `선택한 ${selected.length}개 DDL 추출 (새 탭)`, onClick: (): any => void extractAndOpenDdl(p, selected, 'tab') },
		{ label: `선택한 ${selected.length}개 DDL 복사`, onClick: (): any => void extractAndOpenDdl(p, selected, 'copy') },
		{ label: `선택한 ${selected.length}개 이름 복사`, onClick: () => { void copyTextToClipboard(selected.map(o => `${o.schema}.${o.name}`).join('\n')); toast(`${selected.length}개 이름을 복사했습니다.`); } },
		'divider',
		{ label: `선택한 ${selected.length}개 삭제 (DROP)`, danger: true, onClick: (): any => void dropDbObjectsWithConfirm(p, selected) }
	];
}

function objectMenuItems(p: any, objRef: DbObjectRef, isRelation: boolean): any[] {
	const items: any[] = isRelation
		? [
			{ label: '상위 200건 조회', onClick: (): any => void selectTop200(p, objRef.schema, objRef.name) },
			{ label: '상세 보기', onClick: (): any => void openDbObjectDetailModal(p, objRef) },
			{ label: '컬럼 보기', onClick: (): any => void toggleDbTableColumns(p, objRef.schema, objRef.name, true) },
			'divider',
			{ label: 'SELECT 쿼리 생성', onClick: (): any => void generateTableDmlQuery(p, objRef, 'select') },
			{ label: 'INSERT 템플릿 생성', onClick: (): any => void generateTableDmlQuery(p, objRef, 'insert') }
		]
		: [
			{ label: '상세 보기', onClick: (): any => void openDbObjectDetailModal(p, objRef) }
		];
	items.push(
		'divider',
		{ label: 'DDL 쿼리 추출 (새 탭)', onClick: (): any => void extractAndOpenDdl(p, [objRef], 'tab') },
		{ label: 'DDL 클립보드 복사', onClick: (): any => void extractAndOpenDdl(p, [objRef], 'copy') },
		{ label: '이름 복사', onClick: () => { void copyTextToClipboard(`${objRef.schema}.${objRef.name}`); toast('이름을 복사했습니다.'); } },
		'divider',
		{ label: '삭제 (DROP)', danger: true, onClick: (): any => void dropDbObjectsWithConfirm(p, [objRef]) }
	);
	return items;
}

export async function connectDbProfile(profile: DbProfile, { expand = true, forceReload = false, silent = false, selectActive = true } = {}) {
	if (!profile) return false;
	if (forceReload || !state.dbconn.catalogs.has(profile.id) || !state.dbconn.connectedProfileIds.has(profile.id)) {
		try {
			let catalog;
			if (profile.useLocalBridge) {
				const decrypted = await resolveDbProfileForLocalBridge(profile.id);
				catalog = await bridgeApi('/api/db/catalog', { method: 'POST', body: { profile: decrypted } });
			} else {
				catalog = await api(`/api/dbconn/catalog?profileId=${encodeURIComponent(profile.id)}`);
			}
			state.dbconn.catalogs.set(profile.id, catalog);
			state.dbconn.connectedProfileIds.add(profile.id);
			if (expand) {
				state.dbconn.expandedProfiles.add(profile.id);
				if (catalog.schemas?.[0]) {
					const firstSchemaKey = `${profile.id}::${catalog.schemas[0].name}`;
					state.dbconn.expandedSchemas.add(firstSchemaKey);
					state.dbconn.expandedCategories.add(`${firstSchemaKey}::tables`);
				}
			}
			if (selectActive || !state.dbconn.activeProfileId) {
				syncDbConnectionSelector(profile.id);
			} else {
				syncDbConnectionSelector(state.dbconn.activeProfileId);
			}
			persistDbConnectionState();
			renderDbProfiles();
			return true;
		} catch (err) {
			if (!state.dbconn.connectedProfileIds.has(profile.id)) {
				state.dbconn.expandedProfiles.delete(profile.id);
			}
			syncDbConnectionSelector(state.dbconn.activeProfileId);
			renderDbProfiles();
			if (!silent) toast(`연결 실패: ${err.message}`);
			return false;
		}
	}
	if (expand) state.dbconn.expandedProfiles.add(profile.id);
	if (selectActive) syncDbConnectionSelector(profile.id);
	persistDbConnectionState();
	renderDbProfiles();
	return true;
}

export function disconnectDbProfile(profile: DbProfile) {
	if (!profile) return;
	state.dbconn.connectedProfileIds.delete(profile.id);
	state.dbconn.catalogs.delete(profile.id);
	state.dbconn.expandedProfiles.delete(profile.id);
	for (const k of [...state.dbconn.expandedSchemas]) {
		if (k.startsWith(`${profile.id}::`)) state.dbconn.expandedSchemas.delete(k);
	}
	for (const k of [...state.dbconn.expandedCategories]) {
		if (k.startsWith(`${profile.id}::`)) state.dbconn.expandedCategories.delete(k);
	}
	for (const [k, v] of [...state.dbconn.selectedObjects.entries()]) {
		if (v.profileId === profile.id) state.dbconn.selectedObjects.delete(k);
	}
	for (const k of [...state.dbconn.expandedTables]) {
		if (k.startsWith(`${profile.id}::`)) state.dbconn.expandedTables.delete(k);
	}
	for (const k of [...state.dbconn.columnsCache.keys()]) {
		if (k.startsWith(`${profile.id}::`)) state.dbconn.columnsCache.delete(k);
	}
	const nextActive = state.dbconn.activeProfileId === profile.id ? null : state.dbconn.activeProfileId;
	syncDbConnectionSelector(nextActive);
	persistDbConnectionState();
	renderDbProfiles();
	toast(`“${profile.name}” 연결을 해제했습니다.`);
}

async function toggleDbProfileExpand(profile: DbProfile) {
	if (state.dbconn.connectedProfileIds.has(profile.id)) {
		syncDbConnectionSelector(profile.id);
		if (state.dbconn.expandedProfiles.has(profile.id)) {
			state.dbconn.expandedProfiles.delete(profile.id);
		} else {
			state.dbconn.expandedProfiles.add(profile.id);
		}
		persistDbConnectionState();
		renderDbProfiles();
		return;
	}
	await connectDbProfile(profile, { expand: true, forceReload: false });
}

async function expandDbProfile(profile: DbProfile, forceReload: boolean) {
	return connectDbProfile(profile, { expand: true, forceReload });
}

async function toggleDbTableColumns(profile: DbProfile, schema: string, table: string, forceOpen = false) {
	const key = `${profile.id}::${schema}.${table}`;
	if (!forceOpen && state.dbconn.expandedTables.has(key)) {
		state.dbconn.expandedTables.delete(key);
		renderDbProfiles();
		return;
	}
	state.dbconn.expandedTables.add(key);
	if (!state.dbconn.columnsCache.has(key)) {
		try {
			let columns;
			if (profile.useLocalBridge) {
				const decrypted = await resolveDbProfileForLocalBridge(profile.id);
				({ columns } = await bridgeApi('/api/db/columns', { method: 'POST', body: { profile: decrypted, schema, table } }));
			} else {
				({ columns } = await api(`/api/dbconn/columns?profileId=${encodeURIComponent(profile.id)}&schema=${encodeURIComponent(schema)}&table=${encodeURIComponent(table)}`));
			}
			state.dbconn.columnsCache.set(key, columns || []);
		} catch (err) {
			toast(`컬럼 조회 실패: ${err.message}`);
		}
	}
	renderDbProfiles();
}

export async function dbRpc(profile: DbProfile, serverPath: string, bridgePath: string, body = {}) {
	if (profile.useLocalBridge) {
		const decrypted = await resolveDbProfileForLocalBridge(profile.id);
		try {
			return await bridgeApi(bridgePath, { method: 'POST', body: { profile: decrypted, ...body } });
		} catch (err) {
			if (err?.status === 404) {
				throw new Error('로컬 브리지 에이전트(htools-agent.cjs)가 구버전입니다. 설정에서 새 에이전트를 내려받아 node htools-agent.cjs --install을 실행하세요.');
			}
			throw err;
		}
	}
	return api(serverPath, { method: 'POST', body: { profileId: profile.id, ...body } });
}
