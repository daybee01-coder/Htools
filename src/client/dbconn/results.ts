import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { syncLayoutControls } from '../layout/navigation.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { toast } from '../ui/toast.ts';

export function exportActiveDbResult(format = 'csv') {
	const tab = state.dbconn.resultTabs.find(t => t.id === state.dbconn.activeResultTabId);
	if (!tab?.result?.rows?.length) return;
	const cols = tab.result.columns.map((c: any) => c.name);
	const sorted = getSortedRows(tab);
	const rows = tab.selectedRows.size > 0 ? sorted.filter((_: any, idx: number) => tab.selectedRows.has(idx)) : sorted;
	let content;
	let mime;
	let ext;
	if (format === 'json') {
		const objects = rows.map((r: any) => {
			const obj: Record<string, any> = {};
			cols.forEach((c: any, i: number) => { obj[c] = r[i]; });
			return obj;
		});
		content = JSON.stringify(objects, null, 2) + '\n';
		mime = 'application/json;charset=utf-8';
		ext = 'json';
	} else {
		const escCsv = (v: any) => {
			if (v === null || v === undefined) return '';
			const s = String(v);
			return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
		};
		content = '\ufeff' + [cols.map(escCsv).join(','), ...rows.map((r: any) => r.map(escCsv).join(','))].join('\r\n');
		mime = 'text/csv;charset=utf-8';
		ext = 'csv';
	}
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = `query-result-${Date.now()}.${ext}`;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 5000);
	toast(`${rows.length}행을 ${ext.toUpperCase()} 파일로 저장했습니다.`);
}

export function setDbResultsVisible(visible: boolean) {
	state.dbconn.resultsVisible = visible;
	qs('#db-results-panel').hidden = !visible;
	qs('#db-panel-splitter').hidden = !visible;
	syncLayoutControls();
}

export function renderDbResultTabs() {
	const host = qs('#db-result-tabs');
	host.replaceChildren();
	for (const tab of state.dbconn.resultTabs) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'result-tab-chip' + (tab.id === state.dbconn.activeResultTabId ? ' active' : '');
		btn.textContent = (tab.pinned ? '📌 ' : '') + tab.title;
		btn.addEventListener('click', () => {
			state.dbconn.activeResultTabId = tab.id;
			renderDbResultTabs();
			renderActiveResultTab();
		});
		btn.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			showContextMenu(e.clientX, e.clientY, [
				{ label: tab.pinned ? '탭 고정 해제' : '탭 고정', onClick: () => { tab.pinned = !tab.pinned; renderDbResultTabs(); } },
				{ label: '탭 닫기', onClick: () => {
					state.dbconn.resultTabs = state.dbconn.resultTabs.filter(t => t.id !== tab.id);
					state.dbconn.activeResultTabId = state.dbconn.resultTabs[0]?.id ?? null;
					renderDbResultTabs();
					renderActiveResultTab();
				}}
			]);
		});
		host.append(btn);
	}
}

function getSortedRows(tab: any) {
	const rows = tab.result?.rows || [];
	if (tab.sortCol < 0) return rows;
	const col = tab.sortCol;
	const dir = tab.sortDir === 'desc' ? -1 : 1;
	return [...rows].sort((a, b) => {
		const va = a[col];
		const vb = b[col];
		if (va === vb) return 0;
		if (va === null) return 1;
		if (vb === null) return -1;
		if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
		return String(va).localeCompare(String(vb), 'ko', { numeric: true }) * dir;
	});
}

export function renderActiveResultTab() {
	const wrap = qs('#db-result-wrap');
	const meta = qs('#db-result-meta');
	const copyBtn = qs('#db-copy-result');
	const exportBtn = qs('#db-export-result');
	const tab = state.dbconn.resultTabs.find(t => t.id === state.dbconn.activeResultTabId);
	if (!tab) {
		meta.textContent = '쿼리 실행 결과가 여기에 표시됩니다.';
		copyBtn.disabled = true;
		exportBtn.disabled = true;
		wrap.replaceChildren();
		return;
	}
	if (tab.error) {
		meta.textContent = `오류`;
		copyBtn.disabled = true;
		exportBtn.disabled = true;
		wrap.innerHTML = `<p class="form-error pad-sm"></p>`;
		qs('p', wrap).textContent = tab.error;
		return;
	}
	const res = tab.result;
	if (!res) return;
	if (res.kind === 'explain') {
		meta.textContent = '실행 계획 (EXPLAIN)';
		copyBtn.disabled = true;
		exportBtn.disabled = true;
		wrap.replaceChildren();
		if (res.note) {
			const noteEl = document.createElement('p');
			noteEl.className = 'db-explain-note';
			noteEl.textContent = res.note;
			wrap.append(noteEl);
		}
		const pre = document.createElement('pre');
		pre.className = 'db-explain-pre';
		pre.textContent = res.text || '(실행 계획 출력 없음)';
		wrap.append(pre);
		return;
	}
	if (res.kind === 'update') {
		meta.textContent = `영향 행: ${res.affectedRows ?? 0} · ${res.durationMs}ms`;
		copyBtn.disabled = true;
		exportBtn.disabled = true;
		wrap.innerHTML = `<p class="pad-sm"></p>`;
		qs('p', wrap).textContent = res.messages?.join(' ') || '구문이 정상 실행되었습니다.';
		return;
	}
	meta.textContent = `${res.rowCount}행${res.truncated ? ' (제한 도달)' : ''} · ${res.durationMs}ms`;
	copyBtn.disabled = res.rows.length === 0;
	exportBtn.disabled = res.rows.length === 0;

	const table = document.createElement('table');
	table.className = 'data-table';
	const thead = document.createElement('thead');
	const hr = document.createElement('tr');
	const thNum = document.createElement('th');
	thNum.textContent = '#';
	thNum.style.width = '46px';
	hr.append(thNum);

	res.columns.forEach((col: any, colIdx: number) => {
		const th = document.createElement('th');
		th.style.position = 'sticky';
		const arrow = tab.sortCol === colIdx ? (tab.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
		th.textContent = col.name + arrow;
		th.addEventListener('click', () => {
			if (tab.sortCol === colIdx) tab.sortDir = tab.sortDir === 'asc' ? 'desc' : 'asc';
			else { tab.sortCol = colIdx; tab.sortDir = 'asc'; }
			renderActiveResultTab();
		});
		const resizer = document.createElement('span');
		resizer.className = 'col-resizer';
		resizer.addEventListener('click', e => e.stopPropagation());
		resizer.addEventListener('dblclick', e => { e.stopPropagation(); th.style.width = ''; });
		resizer.addEventListener('pointerdown', e => {
			e.stopPropagation();
			e.preventDefault();
			const startX = e.clientX;
			const startW = th.getBoundingClientRect().width;
			const onMove = (ev: any) => { th.style.width = `${Math.max(48, startW + (ev.clientX - startX))}px`; };
			const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
			window.addEventListener('pointermove', onMove);
			window.addEventListener('pointerup', onUp);
		});
		th.append(resizer);
		hr.append(th);
	});
	thead.append(hr);

	const tbody = document.createElement('tbody');
	const sortedRows = getSortedRows(tab);
	sortedRows.forEach((row: any, idx: number) => {
		const tr = document.createElement('tr');
		if (tab.selectedRows.has(idx)) tr.classList.add('selected');
		const tdNum = document.createElement('td');
		tdNum.textContent = String(idx + 1);
		tdNum.className = 'muted';
		tr.append(tdNum);
		row.forEach((val: any, cIdx: number) => {
			const td = document.createElement('td');
			if (val === null) { td.textContent = 'NULL'; td.className = 'null-cell'; }
			else { td.textContent = String(val); td.title = String(val); }
			td.addEventListener('click', e => {
				if (e.ctrlKey || e.metaKey) {
					if (tab.selectedRows.has(idx)) tab.selectedRows.delete(idx);
					else tab.selectedRows.add(idx);
				} else {
					tab.selectedRows = new Set([idx]);
				}
				tab.selectedCell = val === null ? '' : String(val);
				renderActiveResultTab();
			});
			td.addEventListener('contextmenu', e => {
				e.preventDefault();
				e.stopPropagation();
				const delim = qs('#db-copy-delim').value.replace('\\t', '\t');
				const cellText = val === null ? '' : String(val);
				showContextMenu(e.clientX, e.clientY, [
					{ label: '셀 값 복사', onClick: () => { navigator.clipboard?.writeText(cellText); toast('셀 값을 복사했습니다.'); } },
					{ label: '행 복사', onClick: () => { navigator.clipboard?.writeText(row.map((v: any) => v === null ? '' : String(v)).join(delim)); toast('행을 복사했습니다.'); } },
					{ label: '전체 결과 복사', onClick: () => copyActiveDbResult() }
				]);
			});
			tr.append(td);
		});
		tbody.append(tr);
	});
	table.append(thead, tbody);
	wrap.replaceChildren(table);
}

export function copyActiveDbResult() {
	const tab = state.dbconn.resultTabs.find(t => t.id === state.dbconn.activeResultTabId);
	if (!tab?.result?.rows?.length) return;
	const delim = qs('#db-copy-delim').value.replace('\\t', '\t');
	const sorted = getSortedRows(tab);
	const rows = tab.selectedRows.size > 0 ? sorted.filter((_: any, idx: number) => tab.selectedRows.has(idx)) : sorted;
	const lines = [
		tab.result.columns.map((c: any) => c.name).join(delim),
		...rows.map((r: any) => r.map((v: any) => v === null ? '' : String(v)).join(delim))
	];
	navigator.clipboard?.writeText(lines.join('\n'));
	toast(`${rows.length}행을 클립보드에 복사했습니다.`);
}
