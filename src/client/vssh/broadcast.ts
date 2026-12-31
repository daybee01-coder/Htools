import { state } from '../core/state.ts';
import { toast } from '../ui/toast.ts';
import {
	disableAllBroadcastTabs,
	disableBroadcastTab,
	enableAllBroadcastTabs,
	enableBroadcastTab,
	toggleBroadcastShiftClick
} from './terminal-helpers.ts';
import { persistVsshSessionState } from './session-state.ts';
import { getAllSshTerminalTabIds, getVsshTabById } from './terminal.ts';
import { activateSshTab, updateVsshPaneTabBars } from './workspace.ts';

export function handleShiftClickBroadcastTab(clickedTabId: string, clickedPaneId: string) {
	const activeTab = getVsshTabById(state.vssh.activeTabId);
	const currentActiveSshId = activeTab?.kind === 'ssh' ? activeTab.tabId : null;
	state.vssh.broadcastTabIds = toggleBroadcastShiftClick(
		state.vssh.broadcastTabIds,
		clickedTabId,
		currentActiveSshId
	);
	persistVsshSessionState();
	if (!currentActiveSshId) {
		activateSshTab(clickedTabId, clickedPaneId);
		return;
	}
	updateVsshPaneTabBars();
	activeTab.term?.focus();
}

export function enableBroadcastForTab(tabId: string) {
	const tab = getVsshTabById(tabId);
	if (!tab || tab.kind !== 'ssh') return;
	state.vssh.broadcastTabIds = enableBroadcastTab(state.vssh.broadcastTabIds, tabId);
	persistVsshSessionState();
	updateVsshPaneTabBars();
	toast(`동시 입력 활성화: ${tab.title} (${state.vssh.broadcastTabIds.size}개 탭)`);
}

export function disableBroadcastForTab(tabId: string) {
	const tab = getVsshTabById(tabId);
	state.vssh.broadcastTabIds = disableBroadcastTab(state.vssh.broadcastTabIds, tabId);
	persistVsshSessionState();
	updateVsshPaneTabBars();
	if (tab) {
		toast(`동시 입력 비활성화: ${tab.title}`);
	}
}

export function enableBroadcastForAllTabs() {
	const allIds = getAllSshTerminalTabIds();
	if (!allIds.length) return;
	state.vssh.broadcastTabIds = enableAllBroadcastTabs(allIds);
	persistVsshSessionState();
	updateVsshPaneTabBars();
	toast(`전체 SSH 탭(${allIds.length}개) 동시 입력을 활성화했습니다.`);
}

export function disableBroadcastForAllTabs() {
	state.vssh.broadcastTabIds = disableAllBroadcastTabs();
	persistVsshSessionState();
	updateVsshPaneTabBars();
	toast('전체 SSH 탭 동시 입력을 비활성화했습니다.');
}
