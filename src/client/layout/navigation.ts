import { qs, qsa } from '../core/dom.ts';
import { params } from '../core/env.ts';
import { state } from '../core/state.ts';
import { closeSqlAutocomplete } from '../dbconn/autocomplete.ts';
import { setDbResultsVisible } from '../dbconn/results.ts';
import { closeStatusbarPickerMenu } from '../dbconn/statusbar.ts';
import { closeDrawer, toggleDrawer } from './drawer.ts';
import { loadSettingsInfo } from '../settings/settings.ts';
import { setSftpPanelVisible } from '../sftp/remote-explorer.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { toast } from '../ui/toast.ts';
import { fitActiveSshTerminal } from '../vssh/terminal.ts';

const VALID_TABS = ['vsmm', 'vssh', 'dbconn', 'settings'];
const savedSessionTab = (() => {
	try { return sessionStorage.getItem('htools.activeTab'); } catch { return null; }
})();
export let activeTab = VALID_TABS.includes(params.get('tab'))
	? params.get('tab')
	: (VALID_TABS.includes(savedSessionTab) ? savedSessionTab : 'vsmm');

// ── Tab Switching ─────────────────────────────────────────────────────────
const TAB_TITLES: Record<string, any> = { vsmm: 'VSMM', vssh: 'VSsh', dbconn: '데이터베이스', settings: '설정' };

export function syncLayoutControls() {
	const sidebarOpen = state.layout.sidebarVisible && activeTab !== 'settings';
	const hasPanel = activeTab === 'vssh' || activeTab === 'dbconn';
	const panelOpen = activeTab === 'vssh'
		? state.vssh.sftpVisible
		: (activeTab === 'dbconn' ? state.dbconn.resultsVisible : false);

	qs('#app-shell').classList.toggle('sidebar-hidden', !state.layout.sidebarVisible);
	qsa('[data-layout-toggle="sidebar"]').forEach(btn => {
		btn.disabled = activeTab === 'settings';
		btn.innerHTML = sidebarOpen ? SVG_ICONS.layoutSidebarOpen : SVG_ICONS.layoutSidebarClosed;
		btn.title = sidebarOpen ? '기본 사이드바 숨기기 (Ctrl+B)' : '기본 사이드바 표시 (Ctrl+B)';
	});
	qsa('[data-layout-toggle="panel"]').forEach(btn => {
		btn.disabled = !hasPanel;
		btn.innerHTML = (hasPanel && panelOpen) ? SVG_ICONS.layoutPanelOpen : SVG_ICONS.layoutPanelClosed;
		btn.title = !hasPanel
			? '현재 탭에는 하단 패널이 없습니다'
			: (panelOpen ? '하단 패널 숨기기 (Ctrl+J)' : '하단 패널 표시 (Ctrl+J)');
	});
}

export function toggleSidebar() {
	if (activeTab === 'settings') return;
	if (window.innerWidth <= 768) {
		toggleDrawer();
		return;
	}
	state.layout.sidebarVisible = !state.layout.sidebarVisible;
	syncLayoutControls();
	fitActiveSshTerminal();
}

export function toggleBottomPanel() {
	if (activeTab === 'vssh') {
		if (!state.vssh.tabs.length) {
			toast('먼저 SSH 세션에 연결하세요.');
			return;
		}
		setSftpPanelVisible(!state.vssh.sftpVisible);
	} else if (activeTab === 'dbconn') {
		setDbResultsVisible(!state.dbconn.resultsVisible);
	}
}

export function switchTab(tab: any) {
	activeTab = tab;
	try { sessionStorage.setItem('htools.activeTab', tab); } catch { /* ignore */ }
	closeDrawer();
	qsa('[data-tab]').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tab));
	qsa('.module-view').forEach(view => view.classList.toggle('active', view.id === `view-${tab}`));
	qs('#mobile-title').textContent = TAB_TITLES[tab] || 'Htools';
	document.body.classList.toggle('tab-dbconn', tab === 'dbconn');
	const dbStatusControls = qs('#statusbar-db-controls');
	if (dbStatusControls) dbStatusControls.hidden = tab !== 'dbconn';
	if (tab !== 'dbconn') {
		closeSqlAutocomplete();
		closeStatusbarPickerMenu();
	}
	qs('#btn-drawer-toggle').style.visibility = tab === 'settings' ? 'hidden' : 'visible';
	syncLayoutControls();
	if (tab === 'vssh') {
		fitActiveSshTerminal();
	}
	if (tab === 'settings') {
		void loadSettingsInfo();
	}
}
