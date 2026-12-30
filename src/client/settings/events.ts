import { api } from '../core/api.ts';
import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { restorePendingLocalDbConnections } from '../dbconn/session-state.ts';
import { loadSettingsSqlFiles, runSettingsSqlCleanup, settingsSqlSelectedIds } from './settings.ts';
import { syncLocalSftpPaneVisibility } from '../sftp/local-explorer.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi, downloadLocalBridgeAgent, syncLocalBridgeSettingsUi } from '../vssh/local-bridge.ts';
import { DISABLE_MOUSE_MODES } from '../vssh/pane-layout.ts';
import { connectPendingRestoredWslTabs } from '../vssh/session-state.ts';
import { terminalPrefs } from '../vssh/terminal-theme.ts';
import { syncLocalWslSessionsIntoTree } from '../vssh/wsl.ts';

export function wireSettingsEvents() {
	// ── Settings events ───────────────────────────────────────────────────
	qs('#btn-sql-refresh').addEventListener('click', (): any => void loadSettingsSqlFiles());
	qs('#btn-sql-clean-empty').addEventListener('click', (): any => void runSettingsSqlCleanup({ mode: 'empty' }, '내용이 비어 있는 모든 SQL 파일을 서버에서 삭제할까요?'));
	qs('#btn-sql-clean-7d').addEventListener('click', (): any => void runSettingsSqlCleanup({ mode: 'olderThanDays', days: 7 }, '최근 7일 이상 수정되지 않은 SQL 파일을 모두 삭제할까요?'));
	qs('#btn-sql-clean-30d').addEventListener('click', (): any => void runSettingsSqlCleanup({ mode: 'olderThanDays', days: 30 }, '최근 30일 이상 수정되지 않은 SQL 파일을 모두 삭제할까요?'));
	qs('#btn-sql-clean-selected').addEventListener('click', () => {
		const ids = [...settingsSqlSelectedIds];
		if (!ids.length) return;
		void runSettingsSqlCleanup({ mode: 'ids', ids }, `선택한 ${ids.length}개 SQL 파일을 서버에서 삭제할까요?`);
	});
	qs('#btn-sql-clean-all').addEventListener('click', (): any => void runSettingsSqlCleanup({ mode: 'all' }, '서버에 저장된 모든 SQL 파일을 삭제할까요?'));
	qs('#change-pw-form').addEventListener('submit', async (e: any) => {
		e.preventDefault();
		try {
			await api('/api/auth/change-password', {
				method: 'POST',
				body: { currentPassword: qs('#pw-current').value, newPassword: qs('#pw-next').value }
			});
			qs('#pw-current').value = '';
			qs('#pw-next').value = '';
			toast('마스터 암호를 변경하고 암호화 파일을 다시 저장했습니다.');
		} catch (err) {
			toast(err.message);
		}
	});
	const mouseReportingInput = qs('#settings-mouse-reporting');
	mouseReportingInput.checked = terminalPrefs.mouseReporting;
	mouseReportingInput.addEventListener('change', () => {
		terminalPrefs.mouseReporting = mouseReportingInput.checked;
		localStorage.setItem('htools.vssh.mouseReporting', mouseReportingInput.checked ? '1' : '0');
		for (const tab of state.vssh.tabs) {
			tab.mouseFilter = undefined;
			if (!terminalPrefs.mouseReporting) tab.term?.write(DISABLE_MOUSE_MODES);
		}
	});
	qs('#btn-bridge-download').addEventListener('click', downloadLocalBridgeAgent);
	qs('#btn-bridge-save').addEventListener('click', async () => {
		const url = qs('#settings-bridge-url').value.trim().replace(/\/+$/, '');
		const token = qs('#settings-bridge-token').value.trim();
		if (!url || !token) {
			toast('로컬 브리지 주소와 토큰을 입력하세요.');
			return;
		}
		state.localBridge.url = url;
		state.localBridge.token = token;
		try {
			const res = await bridgeApi('/api/wsl/distros');
			localStorage.setItem('htools.localBridge.url', url);
			localStorage.setItem('htools.localBridge.token', token);
			syncLocalBridgeSettingsUi();
			connectPendingRestoredWslTabs();
			syncLocalSftpPaneVisibility(state.vssh.sftpVisible);
			void syncLocalWslSessionsIntoTree();
			void restorePendingLocalDbConnections();
			toast(`로컬 WSL 브리지 연결 성공 (${(res.targets || []).length}개 대상 감지)`);
		} catch (err) {
			toast(`연결 실패: ${err.message}`);
		}
	});
}
