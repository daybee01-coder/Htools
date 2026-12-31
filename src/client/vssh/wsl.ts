import { api } from '../core/api.ts';
import { qs } from '../core/dom.ts';
import { loadLocalJson, state } from '../core/state.ts';
import { closeDrawer } from '../layout/drawer.ts';
import { setSftpPanelVisible } from '../sftp/remote-explorer.ts';
import { SVG_ICONS } from '../ui/icons.ts';
import { openModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi, openLocalBridgeSetupModal } from './local-bridge.ts';
import { addTabToPane } from '../layout/pane-layout.ts';
import { openSshSocketForTab } from './terminal.ts';
import { loadVsshTree } from './tree.ts';
import { activateSshTab, renderVsshWorkspace } from './workspace.ts';

// ═══════════════════════════════════════════════════════════════════════════
// VSsh MODULE (Encrypted sessions + Light/Dark xterm + Collapsible Bottom SFTP)
// ═══════════════════════════════════════════════════════════════════════════
let syncingWslSessions = false;
export async function syncLocalWslSessionsIntoTree() {
	if (syncingWslSessions || !state.auth.unlocked || !state.localBridge.token) return;
	syncingWslSessions = true;
	try {
		const data = await bridgeApi('/api/wsl/distros');
		const targets = Array.isArray(data.targets) ? data.targets : [];
		if (!targets.length) return;
		const dismissed = new Set(loadLocalJson('htools.vssh.dismissedWslTargets', []));
		const existingTargets = new Set(
			state.vssh.sessions
				.filter(s => s.sessionType === 'wsl')
				.map(s => String(s.wslTarget || s.hostName || '').toLowerCase())
		);
		let added = 0;
		for (const t of targets) {
			const tid = String(t.id || '').trim();
			if (!tid || dismissed.has(tid) || existingTargets.has(tid.toLowerCase())) continue;
			await api('/api/vssh/sessions', {
				method: 'POST',
				body: {
					sessionType: 'wsl',
					wslTarget: tid,
					sessionName: t.name || `WSL: ${tid}`,
					parentId: null
				}
			});
			existingTargets.add(tid.toLowerCase());
			added++;
		}
		if (added > 0) {
			await loadVsshTree();
		}
	} catch {
		// Local bridge may not be running right now; ignore silently
	} finally {
		syncingWslSessions = false;
	}
}

export function handleWslTargetsList(targets: any[]) {
	if (!targets.length) {
		toast('설치된 WSL 배포판을 찾지 못했습니다.');
		return;
	}
	if (targets.length === 1) {
		connectLocalWslTarget(targets[0]);
		return;
	}
	openModal('로컬 WSL 배포판 선택', (body: HTMLElement, close: () => void) => {
		body.innerHTML = '<div id="m-wsl-list" class="tree-list" style="max-height:280px;overflow-y:auto"></div>';
		const list = qs('#m-wsl-list', body);
		for (const t of targets) {
			const row = document.createElement('div');
			row.className = 'tree-row';
			row.innerHTML = `<span class="tree-icon">${SVG_ICONS.terminal}</span><span class="tree-name"></span>`;
			qs('.tree-name', row).textContent = t.name;
			row.addEventListener('click', () => {
				close();
				connectLocalWslTarget(t);
			});
			list.append(row);
		}
	});
}

async function openLocalWslPicker() {
	closeDrawer();
	if (!state.localBridge.token) {
		openLocalBridgeSetupModal();
		return;
	}
	try {
		const data = await bridgeApi('/api/wsl/distros');
		handleWslTargetsList(data.targets || []);
	} catch (err) {
		openLocalBridgeSetupModal(err.message || '로컬 WSL 브리지에 연결할 수 없습니다.');
	}
}

export function connectLocalWslTarget(target: any) {
	const tabId = `wsl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
	const tab = {
		tabId,
		kind: 'ssh',
		isLocalWsl: true,
		wslTarget: target.id,
		sessionId: `wsl:${target.id}`,
		sessionTitle: target.name,
		title: target.name,
		ws: null as any,
		term: null as any,
		fitAddon: null as any,
		container: null as any,
		stageEl: null as any,
		statusBarEl: null as any,
		status: '로컬 WSL 연결 중...',
		connected: false
	};
	state.vssh.tabs.push(tab);
	const added = addTabToPane(state.vssh.layout, state.vssh.activePaneId, tabId);
	state.vssh.layout = added.root;
	state.vssh.activePaneId = added.paneId;
	openSshSocketForTab(tab);
	renderVsshWorkspace();
	activateSshTab(tabId, added.paneId);
	setSftpPanelVisible(true);
}
