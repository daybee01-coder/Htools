import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { addSqlTab, getActiveSqlTab } from './sql-tabs.ts';
import { closeDrawer } from '../layout/drawer.ts';
import { showContextMenu } from '../ui/context-menu.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { toast } from '../ui/toast.ts';

export function renderDbHistory() {
	const host = qs('#db-history');
	host.replaceChildren();
	if (!state.dbconn.history.length) {
		host.innerHTML = '<p class="muted pad-sm">실행 이력이 없습니다.</p>';
		return;
	}
	state.dbconn.history.forEach((item, idx) => {
		const row = document.createElement('div');
		row.className = 'tree-row';
		row.innerHTML = `<span class="tree-icon">${SVG_ICONS.sql}</span><span class="tree-name"></span>`;
		qs('.tree-name', row).textContent = item.sql.replace(/\s+/g, ' ').trim();
		row.title = item.sql;
		row.addEventListener('click', () => {
			qs('#db-sql').value = item.sql;
			const tab = getActiveSqlTab();
			if (tab) tab.sql = item.sql;
			closeDrawer();
		});
		row.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			showContextMenu(e.clientX, e.clientY, [
				{ label: '편집기에 넣기', onClick: () => { qs('#db-sql').value = item.sql; } },
				{ label: '새 편집기로 열기', onClick: () => addSqlTab(item.sql) },
				{ label: 'SQL 복사', onClick: () => { navigator.clipboard?.writeText(item.sql); toast('SQL을 복사했습니다.'); } },
				'divider',
				{ label: '이력에서 삭제', danger: true, onClick: () => {
					state.dbconn.history.splice(idx, 1);
					localStorage.setItem('htools.db.history', JSON.stringify(state.dbconn.history));
					renderDbHistory();
				}}
			]);
		});
		host.append(row);
	});
}
