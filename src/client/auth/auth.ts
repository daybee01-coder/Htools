import { api } from '../core/api.ts';
import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { loadDbSqlFiles } from '../dbconn/sql-tabs.ts';
import { loadDbProfiles } from '../dbconn/tree.ts';
import { activeTab, switchTab } from '../layout/navigation.ts';
import { loadSettingsInfo } from '../settings/settings.ts';
import { closeAllVsmmFloatingWindows } from '../vsmm/floating-windows.ts';
import { closeAllVsmmTabs } from '../vsmm/note-tabs.ts';
import {
	openRemindedVsmmNote,
	refreshVsmmReminders,
	setVsmmReminderStartupCheck,
	vsmmReminderTimer
} from '../vsmm/reminders.ts';
import { loadVsmmTree } from '../vsmm/tree.ts';
import { restoreVsshSessionState } from '../vssh/session-state.ts';
import { loadVsshTree } from '../vssh/tree.ts';
import { syncLocalWslSessionsIntoTree } from '../vssh/wsl.ts';

// ── Auth Flow ─────────────────────────────────────────────────────────────
export function showAuthScreen(initialized: boolean) {
	closeAllVsmmTabs();
	closeAllVsmmFloatingWindows();
	state.auth.initialized = initialized;
	state.auth.unlocked = false;
	clearTimeout(vsmmReminderTimer);
	setVsmmReminderStartupCheck(undefined);
	qs('#vsmm-reminder-notifications').replaceChildren();
	qs('#app-shell').hidden = true;
	qs('#auth-screen').hidden = false;
	qs('#auth-confirm-wrap').hidden = initialized;
	qs('#auth-confirm').required = !initialized;
	qs('#auth-desc').textContent = initialized
		? '마스터 암호를 입력하면 암호화된 VSsh·DBConn 접속정보를 복호화해 목록을 표시합니다.'
		: '최초 접속입니다. VSsh·DBConn 접속정보를 암호화해 보관할 마스터 암호를 설정하세요.';
	qs('#auth-submit').textContent = initialized ? '접속 및 복호화' : '마스터 암호 설정 후 시작';
	qs('#auth-error').hidden = true;
	qs('#auth-password').value = '';
	qs('#auth-confirm').value = '';
	setTimeout(() => qs('#auth-password').focus(), 20);
}

export async function enterApp() {
	// 들어왔다면 암호는 이미 설정된 상태다. 세션이 만료되면 이 값으로 로그인 화면을 고른다.
	state.auth.initialized = true;
	state.auth.unlocked = true;
	qs('#auth-screen').hidden = true;
	qs('#app-shell').hidden = false;
	setVsmmReminderStartupCheck(Symbol());
	void refreshVsmmReminders();
	switchTab(activeTab);
	await Promise.all([
		loadVsmmTree(),
		loadVsshTree(),
		loadDbProfiles().then(() => loadDbSqlFiles()),
		loadSettingsInfo()
	]);
	const reminderUid = new URLSearchParams(location.search).get('reminder');
	if (reminderUid) {
		const url = new URL(location.href);
		url.searchParams.delete('reminder');
		history.replaceState(history.state, '', url);
		void openRemindedVsmmNote(reminderUid);
	}
	void syncLocalWslSessionsIntoTree();
	await restoreVsshSessionState();
}

export async function bootAuth() {
	const status = await api('/api/auth/status');
	state.auth.info = status;
	qs('#auth-blob-info').textContent = `포트 ${status.port} · Blob: ${status.blobDir}`;
	const portLabel = qs('#statusbar-port');
	if (portLabel) portLabel.textContent = `Port ${status.port}`;
	if (status.unlocked) {
		await enterApp();
	} else {
		showAuthScreen(status.initialized);
	}
}
