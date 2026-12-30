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
import { dbSessionRestored, persistDbConnectionState, restoreDbSessionConnections } from './session-state.ts';
import { addSqlTab, getActiveSqlTab } from './sql-tabs.ts';
import { dbDialectIconPath, syncDbConnectionSelector } from './statusbar.ts';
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
	if (!dbSessionRestored) {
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

	const q = (state.dbconn.search || '').trim().toLowerCase();
	const profileDirectMatches = (p: any) => !q || [p.name, p.host, p.database, p.dialect, p.folder]
		.filter(Boolean)
		.some(v => String(v).toLowerCase().includes(q));
	const catalogHasMatchingObject = (p: any) => {
		if (!q || !state.dbconn.connectedProfileIds.has(p.id)) return false;
		const catalog = state.dbconn.catalogs.get(p.id);
		if (!catalog) return false;
		for (const schema of catalog.schemas || []) {
			if (String(schema.name || '').toLowerCase().includes(q)) return true;
			const allObjs = [
				...(schema.tables || []),
				...(schema.views || []),
				...(schema.indexes || []),
				...(schema.sequences || []),
				...(schema.routines || []),
				...(schema.others || [])
			];
			if (allObjs.some(o => String(o.name || '').toLowerCase().includes(q) || String(o.comment || '').toLowerCase().includes(q))) {
				return true;
			}
		}
		return false;
	};
	const profileMatchesSearch = (p: any) => profileDirectMatches(p) || catalogHasMatchingObject(p);

	const clearDbDropHighlights = () => {
		qsa('#view-dbconn .drop-target').forEach(el => el.classList.remove('drop-target'));
	};

	const renderProfileNode = (p: any, depth: number) => {
		const connected = state.dbconn.connectedProfileIds.has(p.id);
		const objMatched = q ? catalogHasMatchingObject(p) : false;
		const directMatched = profileDirectMatches(p);
		const expanded = connected && (state.dbconn.expandedProfiles.has(p.id) || objMatched);
		const catalog = connected ? state.dbconn.catalogs.get(p.id) : null;
		const envLabel = p.environment === 'production' ? '운영' : (p.environment === 'staging' ? '스테이징' : '개발');
		const iconSrc = dbDialectIconPath(p, connected);
		const row = document.createElement('div');
		row.className = 'tree-row' + (state.dbconn.activeProfileId === p.id && connected ? ' active' : '');
		row.draggable = true;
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
		row.addEventListener('dragstart', e => {
			state.dbconn.draggingTreeItem = { type: 'profile', id: p.id };
			row.classList.add('dragging');
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', `db-profile:${p.id}`);
		});
		row.addEventListener('dragend', () => {
			state.dbconn.draggingTreeItem = null;
			row.classList.remove('dragging');
			clearDbDropHighlights();
		});
		row.addEventListener('click', () => {
			state.dbconn.selectedFolder = '';
			void toggleDbProfileExpand(p);
		});
		const openProfileMenu = (x: number, y: number) => {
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
		};
		qs('.tree-action-btn', row).addEventListener('click', (e: MouseEvent) => {
			e.stopPropagation();
			const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
			openProfileMenu(r.left, r.bottom + 4);
		});
		row.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); openProfileMenu(e.clientX, e.clientY); });
		host.append(row);

		if (expanded && catalog) {
			const dbObjKey = (profileId: string | null, ref: any) => `${profileId}::${ref.kind}::${ref.schema}.${ref.table ? `${ref.table}.` : ''}${ref.name}`;
			const iconForObjectKind = (kind: string) => {
				if (kind === 'table') return SVG_ICONS.table;
				if (kind === 'view' || kind === 'materialized-view') return SVG_ICONS.view;
				if (kind === 'index') return SVG_ICONS.index;
				if (kind === 'sequence') return SVG_ICONS.sequence;
				if (kind === 'function' || kind === 'procedure' || kind === 'package') return SVG_ICONS.routine;
				return SVG_ICONS.object;
			};

			const handleObjectRowClick = (e: any, objKey: string, objRef: DbObjectRef, isRelation: boolean) => {
				if (e.shiftKey && state.dbconn.lastSelectedObjectKey) {
					const order = state.dbconn.visibleObjectOrder;
					const fromIdx = order.findIndex(x => x.key === state.dbconn.lastSelectedObjectKey);
					const toIdx = order.findIndex(x => x.key === objKey);
					if (fromIdx !== -1 && toIdx !== -1) {
						const [lo, hi] = fromIdx < toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx];
						if (!(e.ctrlKey || e.metaKey)) state.dbconn.selectedObjects.clear();
						for (let i = lo; i <= hi; i++) {
							if (order[i].ref.profileId === objRef.profileId) {
								state.dbconn.selectedObjects.set(order[i].key, order[i].ref);
							}
						}
						renderDbProfiles();
						return;
					}
				}
				if (e.ctrlKey || e.metaKey) {
					// Keep multi-select within same DB connection
					for (const [k, v] of state.dbconn.selectedObjects.entries()) {
						if (v.profileId !== objRef.profileId) state.dbconn.selectedObjects.delete(k);
					}
					if (state.dbconn.selectedObjects.has(objKey)) state.dbconn.selectedObjects.delete(objKey);
					else state.dbconn.selectedObjects.set(objKey, objRef);
					state.dbconn.lastSelectedObjectKey = objKey;
					renderDbProfiles();
					return;
				}
				state.dbconn.selectedObjects = new Map([[objKey, objRef]]);
				state.dbconn.lastSelectedObjectKey = objKey;
				if (isRelation) {
					void toggleDbTableColumns(p, objRef.schema, objRef.name);
				} else {
					renderDbProfiles();
				}
			};

			const openObjectContextMenu = (e: any, objKey: string, objRef: DbObjectRef, isRelation: boolean) => {
				e.preventDefault();
				e.stopPropagation();
				if (!state.dbconn.selectedObjects.has(objKey)) {
					state.dbconn.selectedObjects = new Map([[objKey, objRef]]);
					state.dbconn.lastSelectedObjectKey = objKey;
					renderDbProfiles();
				}
				const selected = [...state.dbconn.selectedObjects.values()].filter(o => o.profileId === p.id);
				const multi = selected.length > 1;
				if (multi) {
					showContextMenu(e.clientX, e.clientY, [
						{ label: `선택한 ${selected.length}개 DDL 추출 (새 탭)`, onClick: (): any => void extractAndOpenDdl(p, selected, 'tab') },
						{ label: `선택한 ${selected.length}개 DDL 복사`, onClick: (): any => void extractAndOpenDdl(p, selected, 'copy') },
						{ label: `선택한 ${selected.length}개 이름 복사`, onClick: () => { void copyTextToClipboard(selected.map(o => `${o.schema}.${o.name}`).join('\n')); toast(`${selected.length}개 이름을 복사했습니다.`); } },
						'divider',
						{ label: `선택한 ${selected.length}개 삭제 (DROP)`, danger: true, onClick: (): any => void dropDbObjectsWithConfirm(p, selected) }
					]);
					return;
				}
				const items = [];
				if (isRelation) {
					items.push(
						{ label: '상위 200건 조회', onClick: (): any => void selectTop200(p, objRef.schema, objRef.name) },
						{ label: '상세 보기', onClick: (): any => void openDbObjectDetailModal(p, objRef) },
						{ label: '컬럼 보기', onClick: (): any => void toggleDbTableColumns(p, objRef.schema, objRef.name, true) },
						'divider',
						{ label: 'SELECT 쿼리 생성', onClick: (): any => void generateTableDmlQuery(p, objRef, 'select') },
						{ label: 'INSERT 템플릿 생성', onClick: (): any => void generateTableDmlQuery(p, objRef, 'insert') }
					);
				} else {
					items.push(
						{ label: '상세 보기', onClick: (): any => void openDbObjectDetailModal(p, objRef) }
					);
				}
				items.push(
					'divider',
					{ label: 'DDL 쿼리 추출 (새 탭)', onClick: (): any => void extractAndOpenDdl(p, [objRef], 'tab') },
					{ label: 'DDL 클립보드 복사', onClick: (): any => void extractAndOpenDdl(p, [objRef], 'copy') },
					{ label: '이름 복사', onClick: () => { void copyTextToClipboard(`${objRef.schema}.${objRef.name}`); toast('이름을 복사했습니다.'); } },
					'divider',
					{ label: '삭제 (DROP)', danger: true, onClick: (): any => void dropDbObjectsWithConfirm(p, [objRef]) }
				);
				showContextMenu(e.clientX, e.clientY, items);
			};

			for (const schema of catalog.schemas || []) {
				const schemaKey = `${p.id}::${schema.name}`;
				const schemaNameMatches = !q || directMatched || String(schema.name || '').toLowerCase().includes(q);
				const filterObjList = (list: any[]) => (!q || schemaNameMatches)
					? (list || [])
					: (list || []).filter((o: any) => String(o.name || '').toLowerCase().includes(q) || String(o.comment || '').toLowerCase().includes(q));
				const tablesList = filterObjList(schema.tables);
				const viewsList = filterObjList(schema.views);
				const indexesList = filterObjList(schema.indexes);
				const sequencesList = filterObjList(schema.sequences);
				const routinesList = filterObjList(schema.routines);
				const othersList = filterObjList(schema.others);
				const totalCount = tablesList.length + viewsList.length + indexesList.length + sequencesList.length + routinesList.length + othersList.length;
				if (q && !schemaNameMatches && totalCount === 0) continue;
				const schemaOpen = state.dbconn.expandedSchemas.has(schemaKey) || (Boolean(q) && !directMatched && totalCount > 0);

				const sRow = document.createElement('div');
				sRow.className = 'tree-row';
				sRow.style.paddingLeft = `${(depth + 1) * 14 + 6}px`;
				sRow.innerHTML = `<span class="tree-icon" style="width:12px">${schemaOpen ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed}</span><span class="tree-icon">${SVG_ICONS.folder}</span><span class="tree-name"></span><span class="tree-sub">${totalCount}</span>`;
				qs('.tree-name', sRow).textContent = schema.name;
				sRow.addEventListener('click', () => {
					if (schemaOpen) state.dbconn.expandedSchemas.delete(schemaKey);
					else {
						state.dbconn.expandedSchemas.add(schemaKey);
						state.dbconn.expandedCategories.add(`${schemaKey}::tables`);
					}
					renderDbProfiles();
				});
				host.append(sRow);

				if (schemaOpen) {
					const categories = [
						{ id: 'tables', label: '테이블', items: tablesList, relation: true },
						{ id: 'views', label: '뷰', items: viewsList, relation: true },
						{ id: 'indexes', label: '인덱스', items: indexesList, relation: false },
						{ id: 'sequences', label: '시퀀스', items: sequencesList, relation: false },
						{ id: 'routines', label: '함수 · 프로시저', items: routinesList, relation: false }
					];
					if (othersList.length) {
						categories.push({ id: 'others', label: '기타 객체', items: othersList, relation: false });
					}

					for (const cat of categories) {
						if (q && !directMatched && !cat.items.length) continue;
						const catKey = `${schemaKey}::${cat.id}`;
						const catOpen = state.dbconn.expandedCategories.has(catKey) || (Boolean(q) && !directMatched && cat.items.length > 0);
						const catRow = document.createElement('div');
						catRow.className = 'tree-row';
						catRow.style.paddingLeft = `${(depth + 2) * 14 + 6}px`;
						catRow.innerHTML = `<span class="tree-icon" style="width:12px">${catOpen ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed}</span><span class="tree-icon">${SVG_ICONS.folder}</span><span class="tree-name"></span><span class="tree-sub">${cat.items.length}</span>`;
						qs('.tree-name', catRow).textContent = cat.label;
						catRow.addEventListener('click', () => {
							if (catOpen) state.dbconn.expandedCategories.delete(catKey);
							else state.dbconn.expandedCategories.add(catKey);
							renderDbProfiles();
						});
						host.append(catRow);

						if (catOpen) {
							if (!cat.items.length) {
								const emptyRow = document.createElement('div');
								emptyRow.className = 'tree-row muted';
								emptyRow.style.paddingLeft = `${(depth + 3) * 14 + 18}px`;
								emptyRow.textContent = '항목 없음';
								host.append(emptyRow);
								continue;
							}
							for (const obj of cat.items) {
								const objRef = {
									profileId: p.id,
									schema: obj.schema || schema.name,
									name: obj.name,
									kind: obj.kind || (cat.id === 'views' ? 'view' : 'table'),
									table: obj.table,
									dropArguments: obj.dropArguments
								};
								const objKey = dbObjKey(p.id, objRef);
								state.dbconn.visibleObjectOrder.push({ key: objKey, ref: objRef });
								const isSelected = state.dbconn.selectedObjects.has(objKey);

								if (cat.relation) {
									const tblKey = `${p.id}::${schema.name}.${obj.name}`;
									const tblOpen = state.dbconn.expandedTables.has(tblKey);
									const tRow = document.createElement('div');
									tRow.className = 'tree-row' + (isSelected ? ' selected' : '');
									tRow.style.paddingLeft = `${(depth + 3) * 14 + 6}px`;
									const subText = obj.estimatedRows !== undefined ? `~${obj.estimatedRows.toLocaleString()}행` : (obj.kind === 'materialized-view' ? 'MVIEW' : '');
									tRow.innerHTML = `<span class="tree-icon" style="width:12px">${tblOpen ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed}</span><span class="tree-icon">${iconForObjectKind(objRef.kind)}</span><span class="tree-name"></span>${subText ? `<span class="tree-sub">${subText}</span>` : ''}`;
									qs('.tree-name', tRow).textContent = obj.name;
									tRow.title = obj.comment ? `${obj.name} — ${obj.comment}` : `${schema.name}.${obj.name}`;
									tRow.addEventListener('click', e => handleObjectRowClick(e, objKey, objRef, true));
									tRow.addEventListener('dblclick', () => void selectTop200(p, schema.name, obj.name));
									tRow.addEventListener('contextmenu', e => openObjectContextMenu(e, objKey, objRef, true));
									host.append(tRow);

									if (tblOpen) {
										const cols = state.dbconn.columnsCache.get(tblKey) || [];
										for (const c of cols) {
											const cRow = document.createElement('div');
											cRow.className = 'tree-row';
											cRow.style.paddingLeft = `${(depth + 4) * 14 + 6}px`;
											cRow.innerHTML = `<span class="tree-icon">${c.isPrimaryKey ? SVG_ICONS.key : SVG_ICONS.column}</span><span class="tree-name"></span><span class="tree-sub"></span>`;
											qs('.tree-name', cRow).textContent = c.name;
											qs('.tree-sub', cRow).textContent = `${c.typeName}${c.nullable === false ? ' NN' : ''}`;
											cRow.title = c.comment ? `${c.name} (${c.typeName}) — ${c.comment}` : `${c.name} (${c.typeName})`;
											cRow.addEventListener('dblclick', () => void openDbObjectDetailModal(p, objRef));
											cRow.addEventListener('contextmenu', e => {
												e.preventDefault();
												e.stopPropagation();
												showContextMenu(e.clientX, e.clientY, [
													{ label: '컬럼 이름 복사', onClick: () => { void copyTextToClipboard(c.name); toast('컬럼 이름을 복사했습니다.'); } },
													{ label: '테이블 상세 보기', onClick: (): any => void openDbObjectDetailModal(p, objRef) }
												]);
											});
											host.append(cRow);
										}
									}
								} else {
									const oRow = document.createElement('div');
									oRow.className = 'tree-row' + (isSelected ? ' selected' : '');
									oRow.style.paddingLeft = `${(depth + 3) * 14 + 18}px`;
									oRow.innerHTML = `<span class="tree-icon">${iconForObjectKind(objRef.kind)}</span><span class="tree-name"></span>${obj.detail ? '<span class="tree-sub"></span>' : ''}`;
									qs('.tree-name', oRow).textContent = obj.name;
									if (obj.detail) qs('.tree-sub', oRow).textContent = obj.detail;
									oRow.title = obj.comment ? `${obj.name} — ${obj.comment}` : `${obj.name}${obj.detail ? ` (${obj.detail})` : ''}`;
									oRow.addEventListener('click', e => handleObjectRowClick(e, objKey, objRef, false));
									oRow.addEventListener('dblclick', () => void openDbObjectDetailModal(p, objRef));
									oRow.addEventListener('contextmenu', e => openObjectContextMenu(e, objKey, objRef, false));
									host.append(oRow);
								}
							}
						}
					}
				}
			}
		}
	};

	// Group by folder
	const grouped = new Map();
	for (const f of state.dbconn.folders) grouped.set(f, []);
	const rootProfiles = [];
	for (const p of state.dbconn.profiles) {
		if (!profileMatchesSearch(p)) continue;
		if (p.folder) {
			if (!grouped.has(p.folder)) grouped.set(p.folder, []);
			grouped.get(p.folder).push(p);
		} else {
			rootProfiles.push(p);
		}
	}

	let renderedCount = 0;
	for (const [folder, list] of grouped.entries()) {
		const folderNameMatch = q && folder.toLowerCase().includes(q);
		if (q && !folderNameMatch && !list.length) continue;
		renderedCount += 1;
		const collapsed = !q && state.dbconn.collapsedFolders.has(folder);
		const fRow = document.createElement('div');
		fRow.className = 'tree-row' + (state.dbconn.selectedFolder === folder ? ' active' : '');
		fRow.draggable = true;
		fRow.dataset.dbFolder = folder;
		fRow.style.paddingLeft = '6px';
		fRow.innerHTML = `<span class="tree-icon" style="width:12px">${collapsed ? SVG_ICONS.chevronClosed : SVG_ICONS.chevronOpen}</span><span class="tree-icon">${SVG_ICONS.folder}</span><span class="tree-name"></span><span class="tree-sub">${list.length || ''}</span>`;
		qs('.tree-name', fRow).textContent = folder;
		fRow.addEventListener('click', () => {
			state.dbconn.selectedFolder = folder;
			if (state.dbconn.collapsedFolders.has(folder)) state.dbconn.collapsedFolders.delete(folder);
			else state.dbconn.collapsedFolders.add(folder);
			localStorage.setItem('htools.db.collapsedFolders', JSON.stringify([...state.dbconn.collapsedFolders]));
			renderDbProfiles();
		});
		fRow.addEventListener('dragstart', e => {
			state.dbconn.draggingTreeItem = { type: 'folder', folder };
			fRow.classList.add('dragging');
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', `db-folder:${folder}`);
		});
		fRow.addEventListener('dragend', () => {
			state.dbconn.draggingTreeItem = null;
			fRow.classList.remove('dragging');
			clearDbDropHighlights();
		});
		fRow.addEventListener('dragover', e => {
			const dragging = state.dbconn.draggingTreeItem;
			if (!dragging) return;
			if (dragging.type === 'folder' && (dragging.folder === folder || folder.startsWith(`${dragging.folder}/`))) return;
			e.preventDefault();
			e.stopPropagation();
			e.dataTransfer.dropEffect = 'move';
			clearDbDropHighlights();
			fRow.classList.add('drop-target');
		});
		fRow.addEventListener('dragleave', () => fRow.classList.remove('drop-target'));
		fRow.addEventListener('drop', e => {
			const dragging = state.dbconn.draggingTreeItem;
			if (!dragging) return;
			e.preventDefault();
			e.stopPropagation();
			state.dbconn.draggingTreeItem = null;
			clearDbDropHighlights();
			void moveDbTreeItem(dragging, folder);
		});
		fRow.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			showContextMenu(e.clientX, e.clientY, [
				{ label: '커넥션 추가', onClick: () => openDbProfileModal(null, folder) },
				{ label: '폴더 삭제', danger: true, onClick: async () => {
					const ok = await openConfirmModal({ title: '폴더 삭제', message: `“${folder}” 폴더를 삭제할까요? (안의 연결은 최상위로 이동됩니다)`, confirmLabel: '삭제', danger: true });
					if (!ok) return;
					await api(`/api/dbconn/folders?folder=${encodeURIComponent(folder)}`, { method: 'DELETE' });
					await loadDbProfiles();
				}}
			]);
		});
		host.append(fRow);
		if (!collapsed) {
			for (const p of list) renderProfileNode(p, 1);
		}
	}
	for (const p of rootProfiles) {
		renderedCount += 1;
		renderProfileNode(p, 0);
	}
	if (q && renderedCount === 0) {
		const p = document.createElement('p');
		p.className = 'muted pad-sm';
		p.textContent = '일치하는 연결 또는 객체가 없습니다.';
		host.append(p);
	}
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
