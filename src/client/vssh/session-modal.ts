import { api } from '../core/api.ts';
import { qs } from '../core/dom.ts';
import { loadLocalJson } from '../core/state.ts';
import { openModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { loadVsshTree } from './tree.ts';

export function openSshSessionModal(existing: any = null, defaultParentId: string | null = null) {
	const targetParentId = existing ? (existing.parentId ?? null) : (defaultParentId ?? null);
	const initialType = existing?.sessionType === 'wsl' ? 'wsl' : 'ssh';
	openModal(existing ? '세션 편집' : '새 세션 추가', (body: HTMLElement, close: () => void) => {
		body.innerHTML = `
			<form class="stack-gap">
				<div class="field-row">
					<label class="field"><span>세션 이름</span><input name="sessionName" required value="${existing?.sessionName || ''}"></label>
					<label class="field"><span>연결 유형</span>
						<select name="sessionType">
							<option value="ssh" ${initialType === 'ssh' ? 'selected' : ''}>SSH 원격 서버</option>
							<option value="wsl" ${initialType === 'wsl' ? 'selected' : ''}>로컬 WSL</option>
						</select>
					</label>
				</div>
				<div class="stack-gap" data-session-type="wsl" hidden>
					<label class="field"><span>WSL 배포판 이름</span><input name="wslTarget" value="${existing?.wslTarget || ''}" placeholder="Ubuntu (또는 local)"></label>
				</div>
				<div class="stack-gap" data-session-type="ssh">
					<div class="field-row">
						<label class="field"><span>호스트</span><input name="hostName" value="${existing?.sessionType === 'wsl' ? '' : (existing?.hostName || '')}" placeholder="192.168.0.10"></label>
						<label class="field"><span>포트</span><input name="portNumber" type="number" value="${existing?.portNumber || 22}"></label>
					</div>
					<div class="field-row">
						<label class="field"><span>사용자명</span><input name="userName" value="${existing?.sessionType === 'wsl' ? '' : (existing?.userName || '')}"></label>
						<label class="field"><span>인증 방식</span>
							<select name="authMethod">
								<option value="password" ${(existing?.authMethod || 'password') === 'password' ? 'selected' : ''}>비밀번호</option>
								<option value="openssh-key" ${existing?.authMethod === 'openssh-key' ? 'selected' : ''}>OpenSSH 개인키</option>
							</select>
						</label>
					</div>
					<div class="stack-gap" data-auth-section="password">
						<label class="field"><span>비밀번호 (암호화 저장${existing?.hasPassword ? ' · 비워두면 유지' : ''})</span><input name="password" type="password" autocomplete="new-password"></label>
					</div>
					<div class="stack-gap" data-auth-section="openssh-key" hidden>
						<label class="field"><span>개인키 내용 (PEM${existing?.hasPrivateKey ? ' · 비워두면 유지' : ''})</span><textarea name="privateKey" class="code-textarea compact-ta" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"></textarea></label>
						<label class="field"><span>개인키 패스프레이즈 (선택${existing?.hasPassphrase ? ' · 비워두면 유지' : ''})</span><input name="passphrase" type="password" autocomplete="new-password"></label>
					</div>
					<label class="field"><span><input type="checkbox" name="useLocalBridge" ${existing?.useLocalBridge ? 'checked' : ''}> 내 PC(로컬 브리지 127.0.0.1)에서 연결 (사내망 · VPN · 로컬망)</span></label>
				</div>
				<div class="btn-row" style="justify-content:flex-end">
					<button type="button" class="btn" id="m-cancel">취소</button>
					<button type="submit" class="btn primary">암호화하여 저장</button>
				</div>
			</form>`;
		const typeSelect = qs('select[name="sessionType"]', body);
		const sshSection = qs('[data-session-type="ssh"]', body);
		const wslSection = qs('[data-session-type="wsl"]', body);
		const authMethodSelect = qs('select[name="authMethod"]', body);
		const pwSection = qs('[data-auth-section="password"]', body);
		const keySection = qs('[data-auth-section="openssh-key"]', body);
		const syncFormSections = () => {
			const isWsl = typeSelect.value === 'wsl';
			sshSection.hidden = isWsl;
			wslSection.hidden = !isWsl;
			qs('input[name="wslTarget"]', body).required = isWsl;
			qs('input[name="hostName"]', body).required = !isWsl;
			qs('input[name="portNumber"]', body).required = !isWsl;
			qs('input[name="userName"]', body).required = !isWsl;
			const isKey = authMethodSelect.value === 'openssh-key' || authMethodSelect.value === 'ppk';
			pwSection.hidden = isKey;
			keySection.hidden = !isKey;
		};
		typeSelect.addEventListener('change', syncFormSections);
		authMethodSelect.addEventListener('change', syncFormSections);
		syncFormSections();
		qs('#m-cancel', body).addEventListener('click', close);
		qs('form', body).addEventListener('submit', async (e: any) => {
			e.preventDefault();
			const fd = new FormData(e.currentTarget);
			const payload: any = Object.fromEntries(fd.entries());
			payload.sessionType = typeSelect.value === 'wsl' ? 'wsl' : 'ssh';
			payload.parentId = targetParentId;
			if (payload.sessionType === 'wsl') {
				const dismissed = new Set(loadLocalJson('htools.vssh.dismissedWslTargets', []));
				if (payload.wslTarget && dismissed.delete(payload.wslTarget.trim())) {
					localStorage.setItem('htools.vssh.dismissedWslTargets', JSON.stringify([...dismissed]));
				}
			} else {
				payload.portNumber = Number(payload.portNumber) || 22;
				payload.useLocalBridge = fd.get('useLocalBridge') === 'on';
				if (payload.authMethod === 'password') {
					delete payload.privateKey;
					delete payload.passphrase;
				} else {
					delete payload.password;
				}
			}
			try {
				if (existing) {
					await api(`/api/vssh/sessions/${encodeURIComponent(existing.id)}`, { method: 'PUT', body: payload });
				} else {
					await api('/api/vssh/sessions', { method: 'POST', body: payload });
				}
				close();
				await loadVsshTree();
				toast('세션을 암호화 파일에 저장했습니다.');
			} catch (err) {
				toast(err.message);
			}
		});
	});
}
