import { qs, qsa } from '../core/dom.ts';
import { params } from '../core/env.ts';
import { state } from '../core/state.ts';
import { closeDrawer } from './drawer.ts';
import { SVG_ICONS } from '../ui/icons.ts';

const VALID_TABS = ['vsmm', 'vssh', 'dbconn', 'haint', 'settings'];
const savedSessionTab = (() => {
	try { return sessionStorage.getItem('htools.activeTab'); } catch { return null; }
})();
export let activeTab = VALID_TABS.includes(params.get('tab'))
	? params.get('tab')
	: (VALID_TABS.includes(savedSessionTab) ? savedSessionTab : 'vsmm');

// ── Tab Switching ─────────────────────────────────────────────────────────
const TAB_TITLES: Record<string, any> = { vsmm: 'VSMM', vssh: 'VSsh', dbconn: '데이터베이스', haint: 'Haint', settings: '설정' };

export function syncLayoutControls() {
	const hasSidebar = !!qs(`.sidebar[data-drawer="${activeTab}"]`);
	const sidebarOpen = state.layout.sidebarVisible && hasSidebar;
	qs('#btn-drawer-toggle').style.visibility = hasSidebar ? 'visible' : 'hidden';
	const hasPanel = activeTab === 'vssh' || activeTab === 'dbconn';
	const panelOpen = activeTab === 'vssh'
		? state.vssh.sftpVisible
		: (activeTab === 'dbconn' ? state.dbconn.resultsVisible : false);

	qs('#app-shell').classList.toggle('sidebar-hidden', !state.layout.sidebarVisible);
	qsa('[data-layout-toggle="sidebar"]').forEach(btn => {
		btn.disabled = !hasSidebar;
		btn.innerHTML = sidebarOpen ? SVG_ICONS.layoutSidebarOpen : SVG_ICONS.layoutSidebarClosed;
		btn.title = !hasSidebar ? '현재 탭에는 사이드바가 없습니다' : sidebarOpen ? '기본 사이드바 숨기기 (Ctrl+B)' : '기본 사이드바 표시 (Ctrl+B)';
	});
	qsa('[data-layout-toggle="panel"]').forEach(btn => {
		btn.disabled = !hasPanel;
		btn.innerHTML = (hasPanel && panelOpen) ? SVG_ICONS.layoutPanelOpen : SVG_ICONS.layoutPanelClosed;
		btn.title = !hasPanel
			? '현재 탭에는 하단 패널이 없습니다'
			: (panelOpen ? '하단 패널 숨기기 (Ctrl+J)' : '하단 패널 표시 (Ctrl+J)');
	});
}

/** 탭을 전환할 때 각 기능이 할 일. 기능 모듈이 이 파일을 import하므로 events.ts에서 등록한다. */
interface TabSwitchHandlers {
	leaveDbconn(): void;
	enterVssh(): void;
	enterSettings(): void;
}

let tabSwitchHandlers: TabSwitchHandlers;

export function setTabSwitchHandlers(handlers: TabSwitchHandlers) {
	tabSwitchHandlers = handlers;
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
		tabSwitchHandlers.leaveDbconn();
	}
	syncLayoutControls();
	if (tab === 'vssh') {
		tabSwitchHandlers.enterVssh();
	}
	if (tab === 'settings') {
		tabSwitchHandlers.enterSettings();
	}
}
