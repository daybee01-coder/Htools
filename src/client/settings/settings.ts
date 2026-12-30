import { api } from '../core/api.ts';
import { qs } from '../core/dom.ts';
import { formatSize } from '../core/text.ts';
import { loadDbSqlFiles } from '../dbconn/sql-tabs.ts';
import { updatePwaInstallUi } from '../layout/pwa.ts';
import { openConfirmModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { syncLocalBridgeSettingsUi } from '../vssh/local-bridge.ts';

let settingsSqlFilesCache: any[] = [];
export const settingsSqlSelectedIds = new Set();

// ═══════════════════════════════════════════════════════════════════════════
// SETTINGS
// ═══════════════════════════════════════════════════════════════════════════
function renderSettingsSqlList() {
	const list = qs('#settings-sql-list');
	const btnSel = qs('#btn-sql-clean-selected');
	if (!list) return;
	list.replaceChildren();
	if (btnSel) btnSel.disabled = settingsSqlSelectedIds.size === 0;
	if (!settingsSqlFilesCache.length) {
		list.innerHTML = '<p class="muted pad-sm" style="margin:0">저장된 SQL 파일이 없습니다.</p>';
		return;
	}
	for (const f of settingsSqlFilesCache) {
		const row = document.createElement('div');
		row.className = 'sql-manage-row';
		const cb = document.createElement('input');
		cb.type = 'checkbox';
		cb.checked = settingsSqlSelectedIds.has(f.id);
		cb.addEventListener('change', () => {
			if (cb.checked) settingsSqlSelectedIds.add(f.id);
			else settingsSqlSelectedIds.delete(f.id);
			if (btnSel) btnSel.disabled = settingsSqlSelectedIds.size === 0;
		});

		const main = document.createElement('div');
		main.className = 'sql-manage-main';
		const titleRow = document.createElement('div');
		titleRow.className = 'sql-manage-title';
		const strong = document.createElement('strong');
		strong.textContent = f.title;
		strong.title = f.fileName;
		titleRow.append(strong);
		if (f.isEmpty) {
			const badge = document.createElement('span');
			badge.className = 'sql-badge-empty';
			badge.textContent = '빈 파일';
			titleRow.append(badge);
		}
		const meta = document.createElement('div');
		meta.className = 'sql-manage-meta';
		const updatedStr = f.updatedAt ? new Date(f.updatedAt).toLocaleString('ko-KR') : '';
		meta.textContent = `${f.fileName} · ${formatSize(f.size)} · ${updatedStr}${f.preview ? ` — ${f.preview}` : ''}`;
		meta.title = meta.textContent;
		main.append(titleRow, meta);

		const delBtn = document.createElement('button');
		delBtn.type = 'button';
		delBtn.className = 'btn small danger';
		delBtn.textContent = '삭제';
		delBtn.addEventListener('click', () => void runSettingsSqlCleanup({ mode: 'ids', ids: [f.id] }, `“${f.title}” SQL 파일을 삭제할까요?`));

		row.append(cb, main, delBtn);
		list.append(row);
	}
}

export async function loadSettingsSqlFiles() {
	try {
		const data = await api('/api/dbconn/sql-files');
		settingsSqlFilesCache = data.files || [];
		const validIds = new Set(settingsSqlFilesCache.map((f: any) => f.id));
		for (const id of [...settingsSqlSelectedIds]) {
			if (!validIds.has(id)) settingsSqlSelectedIds.delete(id);
		}
		const summaryEl = qs('#settings-sql-summary');
		if (summaryEl) {
			summaryEl.textContent = `총 ${data.totalCount}개 파일 · ${formatSize(data.totalSize)} (빈 파일 ${data.emptyCount}개) · ${data.sqlDir}`;
		}
		renderSettingsSqlList();
	} catch { /* ignore while locked */ }
}

export async function runSettingsSqlCleanup(payload: any, confirmMessage: string) {
	const ok = await openConfirmModal({
		title: 'SQL 파일 정리',
		message: confirmMessage,
		confirmLabel: '정리',
		danger: true
	});
	if (!ok) return;
	try {
		const res = await api('/api/dbconn/sql-files/cleanup', { method: 'POST', body: payload });
		settingsSqlSelectedIds.clear();
		toast(`${res.deletedCount}개 SQL 파일을 정리했습니다 (${formatSize(res.freedBytes)} 확보).`);
		await Promise.all([loadSettingsSqlFiles(), loadDbSqlFiles()]);
	} catch (err) {
		toast(`SQL 파일 정리 실패: ${err.message}`);
	}
}

export async function loadSettingsInfo() {
	try {
		const health = await api('/api/health');
		qs('#settings-server-info').innerHTML = `
			<dt>서비스 포트</dt><dd>${health.port}</dd>
			<dt>Blob 경로</dt><dd>${health.blobDir}</dd>
			<dt>VSMM 메모</dt><dd>${health.vsmmDir}</dd>
			<dt>SQL 파일</dt><dd>${health.sqlDir || ''}</dd>
			<dt>암호화 볼트</dt><dd>${health.vaultDir}</dd>
			<dt>저장 방식</dt><dd>파일 기반 (DB 미사용, AES-256-GCM)</dd>`;
		syncLocalBridgeSettingsUi();
		updatePwaInstallUi();
		await loadSettingsSqlFiles();
	} catch {
		// Ignore while locked
	}
}
