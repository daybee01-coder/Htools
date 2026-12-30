import { copyTextToClipboard } from '../core/clipboard.ts';
import { qs } from '../core/dom.ts';
import { openDbProfileModal } from './profile-modal.ts';
import { openModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import type { DbProfile } from '../../shared/db/types.ts';

export function copyDbConnectionUrl(profile: DbProfile) {
	const scheme = profile.dialect === 'postgres' ? 'postgresql' : profile.dialect;
	const userPart = profile.user ? `${encodeURIComponent(profile.user)}@` : '';
	const dbPart = profile.database ? `/${encodeURIComponent(profile.database)}` : '';
	const url = `${scheme}://${userPart}${profile.host}:${profile.port}${dbPart}`;
	void copyTextToClipboard(url);
	toast('연결 URL을 복사했습니다 (비밀번호 제외).');
}

function parseDbConnectionUrl(raw: string) {
	const text = String(raw || '').trim();
	const m = /^(mysql|mariadb|postgres|postgresql|oracle):\/\/(.+)$/i.exec(text);
	if (!m) throw new Error('지원 형식: mysql://, mariadb://, postgres://, oracle://');
	const rawScheme = m[1].toLowerCase();
	const dialect = rawScheme === 'postgresql' ? 'postgres' : rawScheme;
	const defaults: Record<string, any> = { mysql: 3306, mariadb: 3306, postgres: 5432, oracle: 1521 };
	const parsed = new URL(`http://${m[2]}`);
	return {
		dialect,
		host: parsed.hostname || 'localhost',
		port: Number(parsed.port) || defaults[dialect],
		user: decodeURIComponent(parsed.username || ''),
		password: decodeURIComponent(parsed.password || ''),
		database: decodeURIComponent((parsed.pathname || '').replace(/^\/+/, '')),
		name: `${dialect.toUpperCase()} (${parsed.hostname || 'localhost'})`
	};
}

export function openDbUrlModal(defaultFolder = '') {
	openModal('URL로 커넥션 추가', (body: HTMLElement, close: () => void) => {
		body.innerHTML = `
			<form class="stack-gap">
				<label class="field">
					<span>연결 URL (mysql:// · mariadb:// · postgresql:// · oracle://)</span>
					<input name="url" type="text" required placeholder="postgresql://user:pass@host:5432/dbname" autocomplete="off">
				</label>
				<div class="btn-row" style="justify-content:flex-end">
					<button type="button" class="btn" id="m-cancel">취소</button>
					<button type="submit" class="btn primary">파싱 후 입력창 열기</button>
				</div>
			</form>`;
		qs('#m-cancel', body).addEventListener('click', close);
		qs('input[name="url"]', body).focus();
		qs('form', body).addEventListener('submit', (e: any) => {
			e.preventDefault();
			try {
				const draft = parseDbConnectionUrl(qs('input[name="url"]', body).value);
				close();
				openDbProfileModal({ ...draft, _isDraft: true, folder: defaultFolder }, defaultFolder);
			} catch (err) {
				toast(err.message);
			}
		});
	});
}
