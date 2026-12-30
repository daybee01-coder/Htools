import { api } from '../core/api.ts';
import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { persistDbConnectionState } from './session-state.ts';
import { loadDbProfiles } from './tree.ts';
import { openConfirmModal, openModal, openPromptModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import {
	bridgeApi,
	openLocalBridgeSetupModal,
	resolveDbProfileForLocalBridge
} from '../vssh/local-bridge.ts';

export async function testDbProfile(profileId: string | null) {
	try {
		const profile = state.dbconn.profiles.find(p => p.id === profileId);
		let res;
		if (profile?.useLocalBridge) {
			const decrypted = await resolveDbProfileForLocalBridge(profileId);
			res = await bridgeApi('/api/db/test', { method: 'POST', body: { profile: decrypted } });
		} else {
			res = await api('/api/dbconn/test', { method: 'POST', body: { profileId } });
		}
		toast(`연결 성공 (${res.durationMs}ms)`);
	} catch (err) {
		toast(`연결 실패: ${err.message}`);
	}
}

export async function renameDbProfile(p: any) {
	const name = await openPromptModal({ title: '연결 이름 변경', label: '새 이름', value: p.name });
	if (!name || name === p.name) return;
	await api(`/api/dbconn/profiles/${encodeURIComponent(p.id)}`, { method: 'PUT', body: { ...p, name } });
	await loadDbProfiles();
}

export async function deleteDbProfile(p: any) {
	const ok = await openConfirmModal({ title: '커넥션 삭제', message: `“${p.name}” DB 연결을 삭제할까요?`, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	await api(`/api/dbconn/profiles/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
	state.dbconn.connectedProfileIds.delete(p.id);
	state.dbconn.catalogs.delete(p.id);
	state.dbconn.expandedProfiles.delete(p.id);
	persistDbConnectionState();
	await loadDbProfiles();
}

export function openDbProfileModal(existing: any = null, defaultFolder = '') {
	const isEdit = Boolean(existing && !existing._isDraft && existing.id);
	const targetFolder = isEdit ? (existing.folder ?? '') : (defaultFolder ?? existing?.folder ?? '');
	openModal(isEdit ? '커넥션 편집' : '커넥션 추가', (body: HTMLElement, close: () => void) => {
		body.innerHTML = `
			<form class="stack-gap">
				<div class="field-row">
					<label class="field"><span>연결 이름</span><input name="name" required value="${existing?.name || ''}"></label>
					<label class="field"><span>DB 종류</span>
						<select name="dialect">
							<option value="mysql" ${existing?.dialect === 'mysql' ? 'selected' : ''}>MySQL</option>
							<option value="mariadb" ${existing?.dialect === 'mariadb' ? 'selected' : ''}>MariaDB</option>
							<option value="postgres" ${existing?.dialect === 'postgres' ? 'selected' : ''}>PostgreSQL</option>
							<option value="oracle" ${existing?.dialect === 'oracle' ? 'selected' : ''}>Oracle</option>
						</select>
					</label>
				</div>
				<div class="field-row">
					<label class="field"><span>호스트</span><input name="host" required value="${existing?.host || 'localhost'}"></label>
					<label class="field"><span>포트</span><input name="port" type="number" required value="${existing?.port || 3306}"></label>
				</div>
				<label class="field"><span>데이터베이스 / 서비스명</span><input name="database" value="${existing?.database || ''}"></label>
				<div class="field-row">
					<label class="field"><span>사용자</span><input name="user" value="${existing?.user || ''}"></label>
					<label class="field"><span>비밀번호 (암호화 저장${isEdit && existing?.hasPassword ? ' · 비워두면 유지' : ''})</span><input name="password" type="password" value="${existing?._isDraft ? (existing.password || '') : ''}" autocomplete="new-password"></label>
				</div>
				<div class="field-row">
					<label class="field"><span>환경</span>
						<select name="environment">
							<option value="development" ${(existing?.environment || 'development') === 'development' ? 'selected' : ''}>개발</option>
							<option value="staging" ${existing?.environment === 'staging' ? 'selected' : ''}>스테이징</option>
							<option value="production" ${existing?.environment === 'production' ? 'selected' : ''}>운영</option>
						</select>
					</label>
					<label class="field" style="justify-content:center">
						<span><input type="checkbox" name="readOnly" ${existing?.readOnly ? 'checked' : ''}> 읽기 전용</span>
					</label>
				</div>
				<label class="field">
					<span><input type="checkbox" name="useLocalBridge" ${existing?.useLocalBridge ? 'checked' : ''}> 내 PC(로컬 브리지 127.0.0.1)에서 연결 (사내망 · VPN · 로컬망)</span>
				</label>
				<div class="btn-row" style="justify-content:flex-end">
					<button type="button" class="btn" id="m-test">연결 테스트</button>
					<button type="button" class="btn" id="m-cancel">취소</button>
					<button type="submit" class="btn primary">암호화하여 저장</button>
				</div>
			</form>`;
		const form = qs('form', body);
		const readPayload = (): any => {
			const fd = new FormData(form);
			return {
				name: fd.get('name'),
				dialect: fd.get('dialect'),
				host: fd.get('host'),
				port: Number(fd.get('port')) || 3306,
				database: fd.get('database'),
				folder: targetFolder,
				user: fd.get('user'),
				password: fd.get('password'),
				environment: fd.get('environment'),
				readOnly: fd.get('readOnly') === 'on',
				useLocalBridge: fd.get('useLocalBridge') === 'on'
			};
		};
		qs('[name="dialect"]', body).addEventListener('change', (e: any) => {
			const defaults: Record<string, any> = { mysql: 3306, mariadb: 3306, postgres: 5432, oracle: 1521 };
			if (!isEdit) qs('[name="port"]', body).value = defaults[e.target.value] || 3306;
		});
		qs('#m-test', body).addEventListener('click', async () => {
			try {
				const payload = readPayload();
				let res;
				if (payload.useLocalBridge) {
					if (!state.localBridge.token) {
						openLocalBridgeSetupModal('내 PC(로컬 브리지)로 연결 테스트하려면 에이전트를 먼저 연결하세요.', { openWslAfter: false });
						return;
					}
					let testProfile = { ...payload };
					if (isEdit && !payload.password) {
						const stored = await resolveDbProfileForLocalBridge(existing.id);
						testProfile = { ...stored, ...payload, password: stored.password };
					}
					res = await bridgeApi('/api/db/test', { method: 'POST', body: { profile: testProfile } });
				} else {
					if (isEdit && !payload.password) payload.profileId = existing.id;
					res = await api('/api/dbconn/test', { method: 'POST', body: payload });
				}
				toast(`연결 성공 (${res.durationMs}ms)`);
			} catch (err) {
				toast(`연결 실패: ${err.message}`);
			}
		});
		qs('#m-cancel', body).addEventListener('click', close);
		form.addEventListener('submit', async (e: any) => {
			e.preventDefault();
			try {
				const payload = readPayload();
				if (isEdit) {
					await api(`/api/dbconn/profiles/${encodeURIComponent(existing.id)}`, { method: 'PUT', body: payload });
				} else {
					await api('/api/dbconn/profiles', { method: 'POST', body: payload });
				}
				close();
				await loadDbProfiles();
				toast('DB 연결 프로필을 암호화 파일에 저장했습니다.');
			} catch (err) {
				toast(err.message);
			}
		});
	});
}
