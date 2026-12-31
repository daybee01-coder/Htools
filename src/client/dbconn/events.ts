import { api } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import {
	acceptSqlSuggestion,
	closeSqlAutocomplete,
	openSqlAutocomplete,
	renderSqlSuggestPopup,
	sqlSuggest
} from './autocomplete.ts';
import { renderDbHistory } from './history.ts';
import { dropDbObjectsWithConfirm } from './objects.ts';
import { openDbProfileModal } from './profile-modal.ts';
import { executeSql, runExplainSql } from './query.ts';
import { copyActiveDbResult, exportActiveDbResult, setDbResultsVisible } from './results.ts';
import { persistDbConnectionState } from './session-state.ts';
import {
	addSqlTab,
	flushSaveSqlTab,
	getActiveSqlTab,
	renderDbSqlTabs,
	scheduleSaveSqlTab
} from './sql-tabs.ts';
import {
	activeStatusbarPickerBtn,
	closeStatusbarPickerMenu,
	DB_ROW_LIMIT_OPTIONS,
	dbDialectIconPath,
	getActiveDbProfileId,
	openStatusbarPickerMenu,
	syncDbConnectionSelector,
	syncDbRowsIndicator
} from './statusbar.ts';
import {
	connectDbProfile,
	disconnectDbProfile,
	loadDbProfiles,
	moveDbTreeItem,
	renderDbProfiles,
	visibleSelectedObjects
} from './tree.ts';
import { openDbUrlModal } from './url-modal.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { openConfirmModal, openPromptModal } from '../ui/modal.ts';

export function wireDbconnEvents() {
	// ── DBConn events ─────────────────────────────────────────────────────
	qs('#db-add-profile').addEventListener('click', () => openDbProfileModal(null, state.dbconn.selectedFolder || ''));
	qs('#db-add-url').addEventListener('click', () => openDbUrlModal(state.dbconn.selectedFolder || ''));
	qs('#db-add-folder').addEventListener('click', async () => {
		const prefix = state.dbconn.selectedFolder ? `${state.dbconn.selectedFolder}/` : '';
		const input: any = await openPromptModal({ title: '폴더 추가', label: '폴더 이름', placeholder: prefix ? '하위 폴더' : '운영' });
		if (!input) return;
		const folder = prefix && !input.includes('/') ? `${prefix}${input}` : input;
		await api('/api/dbconn/folders', { method: 'POST', body: { folder } });
		await loadDbProfiles();
	});
	qs('#db-refresh-tree').addEventListener('click', async () => {
		const connectedIds = [...state.dbconn.connectedProfileIds];
		state.dbconn.catalogs.clear();
		state.dbconn.columnsCache.clear();
		await loadDbProfiles();
		for (const id of connectedIds) {
			const p = state.dbconn.profiles.find(x => x.id === id);
			if (p) await connectDbProfile(p, { expand: state.dbconn.expandedProfiles.has(id), forceReload: true, selectActive: id === state.dbconn.activeProfileId });
		}
	});
	const dbProfilesEl = qs('#db-profiles');
	dbProfilesEl.addEventListener('click', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('.tree-row')) return;
		if (state.dbconn.selectedFolder || state.dbconn.selectedObjects.size) {
			state.dbconn.selectedFolder = '';
			state.dbconn.selectedObjects.clear();
			state.dbconn.lastSelectedObjectKey = null;
			renderDbProfiles();
		}
	});
	dbProfilesEl.addEventListener('keydown', (e: KeyboardEvent) => {
		if (e.key === 'Escape' && state.dbconn.selectedObjects.size) {
			state.dbconn.selectedObjects.clear();
			state.dbconn.lastSelectedObjectKey = null;
			renderDbProfiles();
		} else if (e.key === 'Delete' && state.dbconn.selectedObjects.size) {
			e.preventDefault();
			const selected = visibleSelectedObjects();
			const profile = state.dbconn.profiles.find(p => p.id === selected[0]?.profileId);
			if (profile) void dropDbObjectsWithConfirm(profile, selected);
		}
	});
	const dbRootDropZones = [dbProfilesEl, qs('.db-conn-section .section-header-row')].filter(Boolean);
	for (const zone of dbRootDropZones) {
		zone.addEventListener('dragover', (e: DragEvent) => {
			if (!state.dbconn.draggingTreeItem) return;
			if (zone === dbProfilesEl && e.target instanceof Element && e.target.closest('.tree-row[data-db-folder]')) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = 'move';
			qsa('#view-dbconn .drop-target').forEach(el => { if (el !== zone) el.classList.remove('drop-target'); });
			zone.classList.add('drop-target');
		});
		zone.addEventListener('dragleave', (e: DragEvent) => {
			if (e.target === zone) zone.classList.remove('drop-target');
		});
		zone.addEventListener('drop', (e: DragEvent) => {
			if (!state.dbconn.draggingTreeItem) return;
			if (zone === dbProfilesEl && e.target instanceof Element && e.target.closest('.tree-row[data-db-folder]')) return;
			e.preventDefault();
			const dragging = state.dbconn.draggingTreeItem;
			state.dbconn.draggingTreeItem = null;
			qsa('#view-dbconn .drop-target').forEach(el => el.classList.remove('drop-target'));
			void moveDbTreeItem(dragging, '');
		});
	}
	dbProfilesEl.addEventListener('contextmenu', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('.tree-row')) return;
		e.preventDefault();
		e.stopPropagation();
		const items = [
			{ label: '커넥션 추가', onClick: () => openDbProfileModal() },
			{ label: '새로고침', onClick: (): any => void loadDbProfiles() }
		];
		if (state.dbconn.clipboardProfile) {
			items.push({ label: '연결 붙여넣기', onClick: async () => {
				const src = state.dbconn.clipboardProfile;
				await api('/api/dbconn/profiles', { method: 'POST', body: { ...src, name: `${src.name} 복사본` } });
				await loadDbProfiles();
			}});
		}
		showContextMenu(e.clientX, e.clientY, items);
	});
	qs('#db-search').addEventListener('input', (e: any) => {
		state.dbconn.search = e.target.value;
		renderDbProfiles();
	});
	qs('#db-history-toggle').addEventListener('click', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('#db-clear-history')) return;
		qs('#db-history-section').classList.toggle('collapsed');
	});
	qs('#db-clear-history').addEventListener('click', async () => {
		const ok = await openConfirmModal({ title: '쿼리 이력 지우기', message: '저장된 모든 쿼리 실행 이력을 지울까요?', confirmLabel: '지우기', danger: true });
		if (!ok) return;
		state.dbconn.history = [];
		localStorage.setItem('htools.db.history', '[]');
		renderDbHistory();
	});
	qs('#db-new-tab').addEventListener('click', (): any => void addSqlTab());
	qs('#db-conn-picker-btn').addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		if (!state.dbconn.profiles.length) {
			openStatusbarPickerMenu(e.currentTarget as HTMLElement, '데이터베이스 연결', [
				{ label: '+ 새 커넥션 추가', selected: false, onSelect: () => openDbProfileModal(null, state.dbconn.selectedFolder || '') }
			]);
			return;
		}
		const currentId = getActiveDbProfileId();
		const pickerItems: any[] = state.dbconn.profiles.map(p => {
			const isConn = state.dbconn.connectedProfileIds.has(p.id);
			const envPrefix = p.environment === 'production' ? '[운영] ' : (p.environment === 'staging' ? '[스테이징] ' : '');
			return {
				label: `${envPrefix}${p.name}${p.useLocalBridge ? ' [로컬]' : ''}${p.readOnly ? ' [RO]' : ''}`,
				sub: isConn ? '연결됨' : '클릭하여 연결',
				iconSrc: dbDialectIconPath(p, isConn),
				selected: isConn && p.id === currentId,
				onSelect: () => {
					if (isConn) {
						syncDbConnectionSelector(p.id);
						const tab = getActiveSqlTab();
						if (tab) scheduleSaveSqlTab(tab);
						persistDbConnectionState();
						renderDbProfiles();
					} else {
						void connectDbProfile(p, { expand: true, forceReload: false });
					}
				}
			};
		});
		const activeProfile = state.dbconn.profiles.find(p => p.id === currentId);
		if (activeProfile) {
			pickerItems.push({
				label: `연결 해제 (${activeProfile.name})`,
				sub: '',
				selected: false,
				onSelect: () => disconnectDbProfile(activeProfile)
			});
		}
		openStatusbarPickerMenu(e.currentTarget as HTMLElement, '활성 DB 연결 선택', pickerItems);
	});
	qs('#db-rows-picker-btn').addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		openStatusbarPickerMenu(e.currentTarget as HTMLElement, '결과 최대 행 수', DB_ROW_LIMIT_OPTIONS.map(n => ({
			label: `${n.toLocaleString()}행`,
			selected: state.dbconn.maxRows === n,
			onSelect: () => {
				state.dbconn.maxRows = n;
				localStorage.setItem('htools.db.maxRows', String(n));
				syncDbRowsIndicator();
			}
		})));
	});
	document.addEventListener('click', e => {
		if (!activeStatusbarPickerBtn) return;
		if (e.target instanceof Element && (e.target.closest('#statusbar-picker-menu') || e.target.closest('#statusbar-db-controls'))) return;
		closeStatusbarPickerMenu();
	});
	document.addEventListener('keydown', e => {
		if (e.key === 'Escape' && activeStatusbarPickerBtn) closeStatusbarPickerMenu();
	});
	qs('#db-run-stmt').addEventListener('click', (): any => void executeSql());
	qs('#db-run-all').addEventListener('click', () => {
		const ta = qs('#db-sql');
		const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
		void executeSql(sel || ta.value.trim());
	});
	qs('#db-explain-stmt').addEventListener('click', (): any => void runExplainSql(false));
	qs('#db-sql').addEventListener('contextmenu', (e: MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();
		const hasConn = Boolean(getActiveDbProfileId());
		showContextMenu(e.clientX, e.clientY, [
			{ label: '커서 위치 쿼리 실행', shortcut: 'Ctrl+Enter', disabled: !hasConn, onClick: (): any => void executeSql() },
			{ label: '전체(또는 선택) 실행', shortcut: 'Ctrl+Shift+Enter', disabled: !hasConn, onClick: () => {
				const ta = qs('#db-sql');
				const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
				void executeSql(sel || ta.value.trim());
			}},
			'divider',
			{ label: '실행 계획 보기 (EXPLAIN)', disabled: !hasConn, onClick: (): any => void runExplainSql(false) },
			{ label: '실행 계획 측정 (EXPLAIN ANALYZE)', disabled: !hasConn, onClick: (): any => void runExplainSql(true) },
			'divider',
			{ label: 'SQL 자동완성', shortcut: 'Ctrl+Space', onClick: () => { qs('#db-sql').focus(); void openSqlAutocomplete({ explicit: true }); } },
			{ label: '서버에 저장', shortcut: 'Ctrl+S', onClick: () => {
				const tab = getActiveSqlTab();
				if (tab) { tab.sql = qs('#db-sql').value; void flushSaveSqlTab(tab, true); }
			}}
		]);
	});
	qs('#db-close-results').addEventListener('click', () => setDbResultsVisible(false));
	qs('#db-sql').addEventListener('input', () => {
		const tab = getActiveSqlTab();
		if (tab) {
			tab.sql = qs('#db-sql').value;
			scheduleSaveSqlTab(tab);
			renderDbSqlTabs();
		}
		if (sqlSuggest.open) {
			void openSqlAutocomplete({ explicit: false });
		}
	});
	qs('#db-sql').addEventListener('blur', () => {
		setTimeout(() => closeSqlAutocomplete(), 120);
	});
	qs('#db-sql').addEventListener('scroll', () => {
		if (sqlSuggest.open) closeSqlAutocomplete();
	});
	qs('#db-sql').addEventListener('keydown', (e: KeyboardEvent) => {
		if ((e.ctrlKey || e.metaKey) && (e.code === 'Space' || e.key === ' ')) {
			e.preventDefault();
			void openSqlAutocomplete({ explicit: true });
			return;
		}
		if (sqlSuggest.open) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				sqlSuggest.activeIndex = (sqlSuggest.activeIndex + 1) % sqlSuggest.items.length;
				renderSqlSuggestPopup();
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				sqlSuggest.activeIndex = (sqlSuggest.activeIndex - 1 + sqlSuggest.items.length) % sqlSuggest.items.length;
				renderSqlSuggestPopup();
				return;
			}
			if (e.key === 'PageDown') {
				e.preventDefault();
				sqlSuggest.activeIndex = Math.min(sqlSuggest.items.length - 1, sqlSuggest.activeIndex + 6);
				renderSqlSuggestPopup();
				return;
			}
			if (e.key === 'PageUp') {
				e.preventDefault();
				sqlSuggest.activeIndex = Math.max(0, sqlSuggest.activeIndex - 6);
				renderSqlSuggestPopup();
				return;
			}
			if (e.key === 'Enter' || e.key === 'Tab') {
				e.preventDefault();
				acceptSqlSuggestion(sqlSuggest.activeIndex);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				closeSqlAutocomplete();
				return;
			}
		}
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
			e.preventDefault();
			const tab = getActiveSqlTab();
			if (tab) {
				tab.sql = qs('#db-sql').value;
				void flushSaveSqlTab(tab, true);
			}
		} else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
			e.preventDefault();
			closeSqlAutocomplete();
			if (e.shiftKey) {
				const ta = qs('#db-sql');
				const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
				void executeSql(sel || ta.value.trim());
			} else {
				void executeSql();
			}
		}
	});
	qs('#db-copy-result').addEventListener('click', copyActiveDbResult);
	qs('#db-export-result').addEventListener('click', (e: MouseEvent) => {
		e.stopPropagation();
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		showContextMenu(r.left, r.bottom + 4, [
			{ label: 'CSV 파일로 내보내기 (.csv)', onClick: () => exportActiveDbResult('csv') },
			{ label: 'JSON 파일로 내보내기 (.json)', onClick: () => exportActiveDbResult('json') }
		]);
	});
}
