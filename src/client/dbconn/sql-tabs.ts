import { api } from '../core/api.ts';
import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { renderDbHistory } from './history.ts';
import { syncDbConnectionSelector } from './statusbar.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { openConfirmModal, openPromptModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';

let sqlSaveTimer: any = null;

// ═══════════════════════════════════════════════════════════════════════════
// DBConn MODULE (Tree+Columns, History, Blob SQL Tabs, Grid)
// ═══════════════════════════════════════════════════════════════════════════
export async function loadDbSqlFiles() {
	try {
		const data = await api('/api/dbconn/sql-files?includeContent=1');
		let files = data.files || [];
		if (!files.length) {
			const created = await api('/api/dbconn/sql-files', {
				method: 'POST',
				body: { title: 'SQL-1', sql: '', profileId: state.dbconn.profiles[0]?.id ?? null }
			});
			files = [created];
		}
		state.dbconn.sqlTabs = files.map((f: any) => ({
			id: f.id,
			fileName: f.fileName,
			title: f.title,
			sql: f.sql ?? '',
			profileId: f.profileId ?? null,
			dirty: false
		}));
		const targetId = state.dbconn.sqlTabs.some(t => t.id === data.activeTabId)
			? data.activeTabId
			: state.dbconn.sqlTabs[0].id;
		state.dbconn.activeSqlTabId = targetId;
		const active = getActiveSqlTab();
		if (active) {
			qs('#db-sql').value = active.sql;
			syncDbConnectionSelector(active.profileId);
		}
		renderDbSqlTabs();
		renderDbHistory();
	} catch (err) {
		ensureInitialSqlTab();
		toast(`SQL 파일 불러오기 실패: ${err.message}`);
	}
}

function ensureInitialSqlTab() {
	if (!state.dbconn.sqlTabs.length) {
		const id = `sql-${Date.now()}`;
		state.dbconn.sqlTabs.push({ id, title: 'SQL-1', sql: '', profileId: null, dirty: false });
		state.dbconn.activeSqlTabId = id;
	}
	renderDbSqlTabs();
	renderDbHistory();
}

export async function flushSaveSqlTab(tab: any, showToast = false) {
	if (!tab || !tab.id) return;
	if (sqlSaveTimer) {
		clearTimeout(sqlSaveTimer);
		sqlSaveTimer = null;
	}
	try {
		const saved = await api(`/api/dbconn/sql-files/${encodeURIComponent(tab.id)}`, {
			method: 'PUT',
			body: { sql: tab.sql, title: tab.title, profileId: tab.profileId ?? null }
		});
		tab.dirty = false;
		tab.fileName = saved.fileName || tab.fileName;
		renderDbSqlTabs();
		if (showToast) toast(`SQL 파일을 저장했습니다: ${tab.title}`);
	} catch (err) {
		if (showToast) toast(`SQL 저장 실패: ${err.message}`);
	}
}

export function scheduleSaveSqlTab(tab: any) {
	if (!tab) return;
	tab.dirty = true;
	if (sqlSaveTimer) clearTimeout(sqlSaveTimer);
	sqlSaveTimer = setTimeout(() => {
		sqlSaveTimer = null;
		void flushSaveSqlTab(tab, false);
	}, 500);
}

export async function addSqlTab(sql = '', profileId: string | null = null, explicitTitle: string | null = null) {
	const prev = getActiveSqlTab();
	if (prev) {
		prev.sql = qs('#db-sql').value;
		if (prev.dirty) await flushSaveSqlTab(prev, false);
	}
	const n = state.dbconn.sqlTabs.length + 1;
	const title = explicitTitle || `SQL-${n}`;
	const targetProfile = profileId ?? prev?.profileId ?? state.dbconn.profiles[0]?.id ?? null;
	try {
		const created = await api('/api/dbconn/sql-files', {
			method: 'POST',
			body: { title, sql, profileId: targetProfile }
		});
		const tab = {
			id: created.id,
			fileName: created.fileName,
			title: created.title,
			sql: created.sql ?? sql,
			profileId: created.profileId ?? targetProfile,
			dirty: false
		};
		state.dbconn.sqlTabs.push(tab);
		activateSqlTab(tab.id);
	} catch (err) {
		toast(`SQL 탭 생성 실패: ${err.message}`);
	}
}

export function getActiveSqlTab() {
	return state.dbconn.sqlTabs.find(t => t.id === state.dbconn.activeSqlTabId) || state.dbconn.sqlTabs[0] || null;
}

function activateSqlTab(id: string) {
	const current = getActiveSqlTab();
	if (current && current.id !== id) {
		current.sql = qs('#db-sql').value;
		if (current.dirty) void flushSaveSqlTab(current, false);
	}
	state.dbconn.activeSqlTabId = id;
	const next = getActiveSqlTab();
	if (next) {
		qs('#db-sql').value = next.sql;
		syncDbConnectionSelector(next.profileId);
		void api('/api/dbconn/sql-files/active', { method: 'PUT', body: { activeTabId: next.id } }).catch((): undefined => undefined);
	}
	renderDbSqlTabs();
}

async function renameSqlTab(tab: any) {
	if (!tab) return;
	const nextTitle = await openPromptModal({ title: 'SQL 탭 이름 바꾸기', label: '이름', value: tab.title, confirmLabel: '변경' });
	if (!nextTitle || nextTitle === tab.title) return;
	tab.title = nextTitle;
	await flushSaveSqlTab(tab, false);
	renderDbSqlTabs();
}

async function closeSqlTab(id: string) {
	const idx = state.dbconn.sqlTabs.findIndex(t => t.id === id);
	if (idx === -1) return;
	const tab = state.dbconn.sqlTabs[idx];
	if (tab.id === state.dbconn.activeSqlTabId) {
		tab.sql = qs('#db-sql').value;
	}
	if (state.dbconn.sqlTabs.length <= 1) {
		if (tab.sql.trim()) {
			const ok = await openConfirmModal({
				title: 'SQL 내용 비우기',
				message: `마지막 SQL 탭(“${tab.title}”)의 내용을 비우고 서버에 저장할까요?`,
				confirmLabel: '비우기',
				danger: true
			});
			if (!ok) return;
		}
		tab.sql = '';
		qs('#db-sql').value = '';
		await flushSaveSqlTab(tab, false);
		return;
	}
	if (tab.sql.trim()) {
		const ok = await openConfirmModal({
			title: 'SQL 파일 삭제',
			message: `“${tab.title}” 탭을 닫고 서버에 저장된 SQL 파일을 삭제할까요?`,
			confirmLabel: '닫고 삭제',
			danger: true
		});
		if (!ok) return;
	}
	await api(`/api/dbconn/sql-files/${encodeURIComponent(tab.id)}`, { method: 'DELETE' }).catch((): undefined => undefined);
	state.dbconn.sqlTabs.splice(idx, 1);
	const next = state.dbconn.sqlTabs[idx] || state.dbconn.sqlTabs[idx - 1];
	activateSqlTab(next.id);
}

export function renderDbSqlTabs() {
	const strip = qs('#db-sql-tabs');
	strip.replaceChildren();
	for (const tab of state.dbconn.sqlTabs) {
		const el = document.createElement('div');
		el.className = 'term-tab' + (tab.id === state.dbconn.activeSqlTabId ? ' active' : '');
		el.title = tab.fileName ? `${tab.title} (${tab.fileName})` : tab.title;
		const iconEl = document.createElement('span');
		iconEl.className = 'tree-icon';
		iconEl.innerHTML = SVG_ICONS.sql;
		const label = document.createElement('span');
		label.textContent = tab.title;
		el.append(iconEl, label);
		if (tab.dirty) {
			const dot = document.createElement('span');
			dot.className = 'tab-dirty';
			dot.textContent = '●';
			el.append(dot);
		}
		const closeBtn = document.createElement('button');
		closeBtn.type = 'button';
		closeBtn.className = 'close-x';
		closeBtn.textContent = '×';
		closeBtn.addEventListener('click', e => { e.stopPropagation(); void closeSqlTab(tab.id); });
		el.append(closeBtn);
		el.addEventListener('click', () => activateSqlTab(tab.id));
		el.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			showContextMenu(e.clientX, e.clientY, [
				{ label: '서버에 저장', shortcut: 'Ctrl+S', onClick: (): any => void flushSaveSqlTab(tab, true) },
				{ label: '이름 바꾸기', onClick: (): any => void renameSqlTab(tab) },
				{ label: '복제', onClick: (): any => void addSqlTab(tab.sql, tab.profileId, `${tab.title} 복사본`) },
				'divider',
				{ label: '닫기 (파일 삭제)', danger: true, onClick: (): any => void closeSqlTab(tab.id) }
			]);
		});
		strip.append(el);
	}
}
