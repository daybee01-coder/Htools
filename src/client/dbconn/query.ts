import { api } from '../core/api.ts';
import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { extractStatementAtCursor } from './autocomplete.ts';
import { renderDbHistory } from './history.ts';
import { renderActiveResultTab, renderDbResultTabs, setDbResultsVisible } from './results.ts';
import { flushSaveSqlTab, getActiveSqlTab } from './sql-tabs.ts';
import { getActiveDbProfileId, syncDbConnectionSelector } from './statusbar.ts';
import { dbRpc } from './tree.ts';
import { closeDrawer } from '../layout/drawer.ts';
import { openConfirmModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi, resolveDbProfileForLocalBridge } from '../vssh/local-bridge.ts';
import type { DbProfile } from '../../shared/db/types.ts';

export async function runExplainSql(analyze = false) {
	const profileId = getActiveDbProfileId();
	if (!profileId || !state.dbconn.connectedProfileIds.has(profileId)) {
		toast('먼저 데이터베이스에 연결하세요.');
		return;
	}
	const sql = extractStatementAtCursor(qs('#db-sql')).trim();
	if (!sql) {
		toast('실행 계획을 볼 SQL을 입력하세요.');
		return;
	}
	const profile = state.dbconn.profiles.find(p => p.id === profileId);
	if (!profile) return;

	if (analyze) {
		const ok = await openConfirmModal({
			title: '실행 계획 측정 (EXPLAIN ANALYZE)',
			message: 'EXPLAIN ANALYZE는 구문을 실제로 실행해 실행 통계를 측정합니다. 계속할까요?',
			confirmLabel: '실행'
		});
		if (!ok) return;
	}

	setDbResultsVisible(true);
	const rTab = {
		id: `explain-${Date.now()}`,
		title: `${analyze ? 'ANALYZE' : 'EXPLAIN'}: ${makeSqlTitle(sql)}`,
		pinned: false,
		result: null as any,
		error: null as any,
		sortCol: -1,
		sortDir: 'asc',
		selectedRows: new Set()
	};
	state.dbconn.resultTabs = [...state.dbconn.resultTabs.filter(t => t.pinned), rTab];
	state.dbconn.activeResultTabId = rTab.id;
	qs('#db-result-meta').textContent = '실행 계획 조회 중...';
	qs('#db-result-wrap').replaceChildren();
	renderDbResultTabs();

	try {
		const res = await dbRpc(profile, '/api/dbconn/explain', '/api/db/explain', { sql, analyze });
		if (res.result) {
			rTab.result = res.result;
		} else {
			rTab.result = { kind: 'explain', text: res.text || '', note: res.note || '', sql };
		}
		renderActiveResultTab();
	} catch (err) {
		rTab.error = err.message;
		renderActiveResultTab();
	}
}

export async function selectTop200(profile: DbProfile, schema: string, table: string) {
	syncDbConnectionSelector(profile.id);
	const qualified = schema ? `${schema}.${table}` : table;
	const sql = profile.dialect === 'oracle'
		? `SELECT * FROM ${qualified} WHERE ROWNUM <= 200`
		: `SELECT * FROM ${qualified} LIMIT 200;`;
	qs('#db-sql').value = sql;
	const tab = getActiveSqlTab();
	if (tab) { tab.sql = sql; tab.profileId = profile.id; }
	closeDrawer();
	await executeSql(sql);
}

export async function executeSql(explicitSql: string | null = null) {
	const activeTab = getActiveSqlTab();
	if (activeTab) {
		activeTab.sql = qs('#db-sql').value;
		if (activeTab.dirty) void flushSaveSqlTab(activeTab, false);
	}
	const profileId = getActiveDbProfileId();
	if (!profileId || !state.dbconn.connectedProfileIds.has(profileId)) {
		toast('먼저 데이터베이스에 연결하세요.');
		return;
	}
	const sql = (explicitSql ?? extractStatementAtCursor(qs('#db-sql'))).trim();
	if (!sql) return;

	setDbResultsVisible(true);
	const maxRows = state.dbconn.maxRows || 1000;
	const profile = state.dbconn.profiles.find(p => p.id === profileId);

	// Record history
	state.dbconn.history = [{ sql, profileName: profile?.name || '', at: Date.now() }, ...state.dbconn.history.filter(h => h.sql !== sql)].slice(0, 50);
	localStorage.setItem('htools.db.history', JSON.stringify(state.dbconn.history));
	renderDbHistory();

	// Replace unpinned active tab or create new result tab
	let rTab = state.dbconn.resultTabs.find(t => !t.pinned);
	if (!rTab) {
		rTab = { id: `res-${Date.now()}`, title: makeSqlTitle(sql), pinned: false, result: null, error: null, sortCol: -1, sortDir: 'asc', selectedRows: new Set() };
		state.dbconn.resultTabs.push(rTab);
	} else {
		rTab.title = makeSqlTitle(sql);
		rTab.result = null;
		rTab.error = null;
		rTab.sortCol = -1;
		rTab.selectedRows = new Set();
	}
	state.dbconn.activeResultTabId = rTab.id;
	qs('#db-result-meta').textContent = '쿼리 실행 중...';
	qs('#db-result-wrap').replaceChildren();
	renderDbResultTabs();

	try {
		let res;
		if (profile?.useLocalBridge) {
			const decrypted = await resolveDbProfileForLocalBridge(profileId);
			res = await bridgeApi('/api/db/query', { method: 'POST', body: { profile: decrypted, sql, maxRows } });
		} else {
			res = await api('/api/dbconn/query', { method: 'POST', body: { profileId, sql, maxRows } });
		}
		if (res?.kind === 'multi' && Array.isArray(res.results) && res.results.length > 1) {
			const pinnedTabs = state.dbconn.resultTabs.filter(t => t.pinned);
			const now = Date.now();
			const multiTabs = res.results.map((item: any, idx: number) => ({
				id: `res-${now}-${idx}`,
				title: `${idx + 1}. ${makeSqlTitle(item.sql || `쿼리 ${idx + 1}`)}`,
				pinned: false,
				result: item,
				error: null as any,
				sortCol: -1,
				sortDir: 'asc',
				selectedRows: new Set()
			}));
			state.dbconn.resultTabs = [...pinnedTabs, ...multiTabs];
			const focusTab = [...multiTabs].reverse().find(t => t.result?.kind === 'rows') || multiTabs[multiTabs.length - 1];
			state.dbconn.activeResultTabId = focusTab.id;
			renderDbResultTabs();
			renderActiveResultTab();
			toast(`${res.results.length}개 쿼리를 실행했습니다 (${res.durationMs}ms)`);
		} else {
			rTab.result = res;
			renderActiveResultTab();
		}
	} catch (err) {
		rTab.error = err.message;
		renderActiveResultTab();
	}
}

function makeSqlTitle(sql: string) {
	const first = sql.replace(/\s+/g, ' ').trim();
	return first.length > 22 ? `${first.slice(0, 22)}…` : first;
}
