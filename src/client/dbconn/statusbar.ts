import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { closeSqlAutocomplete } from './autocomplete.ts';
import { getActiveSqlTab } from './sql-tabs.ts';
import { hideContextMenu } from '../ui/context-menu.ts';
import type { DbProfile } from '../../shared/db/types.ts';
import type { MenuItem } from '../types.ts';

export function dbDialectIconPath(profile: DbProfile, connected: boolean) {
	const dialect = ['mysql', 'mariadb', 'postgres', 'oracle'].includes(profile?.dialect) ? profile.dialect : 'postgres';
	const envSuffix = profile?.environment === 'production'
		? '-production'
		: (profile?.environment === 'staging' ? '-staging' : '');
	return `/icons/dialects/${dialect}-${connected ? 'on' : 'off'}${envSuffix}.svg`;
}

export const DB_ROW_LIMIT_OPTIONS = [200, 1000, 5000, 10000];
export let activeStatusbarPickerBtn: any = null;

export function closeStatusbarPickerMenu() {
	const menu = qs('#statusbar-picker-menu');
	if (menu) {
		menu.hidden = true;
		menu.replaceChildren();
	}
	if (activeStatusbarPickerBtn) {
		activeStatusbarPickerBtn.setAttribute('aria-expanded', 'false');
		activeStatusbarPickerBtn = null;
	}
}

export function openStatusbarPickerMenu(anchorBtn: HTMLElement, headerText: string, items: MenuItem[]) {
	const menu = qs('#statusbar-picker-menu');
	if (!menu || !anchorBtn) return;
	if (activeStatusbarPickerBtn === anchorBtn && !menu.hidden) {
		closeStatusbarPickerMenu();
		return;
	}
	closeStatusbarPickerMenu();
	hideContextMenu();
	closeSqlAutocomplete();

	menu.replaceChildren();
	if (headerText) {
		const head = document.createElement('div');
		head.className = 'statusbar-picker-header';
		head.textContent = headerText;
		menu.append(head);
	}
	for (const item of items) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'statusbar-picker-item' + (item.selected ? ' selected' : '');
		const check = document.createElement('span');
		check.className = 'statusbar-picker-check';
		check.textContent = item.selected ? '✓' : '';
		btn.append(check);
		if (item.iconSrc) {
			const img = document.createElement('img');
			img.className = 'db-dialect-icon';
			img.src = item.iconSrc;
			img.alt = '';
			btn.append(img);
		}
		const nameEl = document.createElement('span');
		nameEl.className = 'statusbar-picker-name';
		nameEl.textContent = item.label;
		btn.append(nameEl);
		if (item.sub) {
			const subEl = document.createElement('span');
			subEl.className = 'statusbar-picker-sub';
			subEl.textContent = item.sub;
			btn.append(subEl);
		}
		btn.addEventListener('click', e => {
			e.stopPropagation();
			closeStatusbarPickerMenu();
			item.onSelect();
		});
		menu.append(btn);
	}

	menu.hidden = false;
	activeStatusbarPickerBtn = anchorBtn;
	anchorBtn.setAttribute('aria-expanded', 'true');

	const rect = anchorBtn.getBoundingClientRect();
	const menuW = Math.min(340, Math.max(180, menu.offsetWidth || 220));
	const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
	const bottom = Math.max(28, window.innerHeight - rect.top + 6);
	menu.style.left = `${Math.round(left)}px`;
	menu.style.bottom = `${Math.round(bottom)}px`;
	menu.style.top = 'auto';
}

export function getActiveDbProfileId() {
	const id = state.dbconn.activeProfileId;
	return id && state.dbconn.connectedProfileIds.has(id) ? id : null;
}

export function updateDbStatusbarIndicator(profile: DbProfile) {
	const btn = qs('#db-conn-picker-btn');
	const icon = qs('#statusbar-db-icon');
	const label = qs('#statusbar-db-label');
	if (!btn || !icon || !label) return;
	btn.classList.remove('env-production', 'env-staging');
	const isConnected = Boolean(profile && state.dbconn.connectedProfileIds.has(profile.id));
	if (!profile || !isConnected) {
		icon.hidden = true;
		label.textContent = state.dbconn.profiles.length ? 'DB: 연결 안 됨' : 'DB: 연결 없음';
		return;
	}
	icon.src = dbDialectIconPath(profile, true);
	icon.alt = profile.dialect || 'db';
	icon.hidden = false;
	const envPrefix = profile.environment === 'production' ? '[운영] ' : (profile.environment === 'staging' ? '[스테이징] ' : '');
	label.textContent = `${envPrefix}${profile.name}${profile.useLocalBridge ? ' [로컬]' : ''}${profile.readOnly ? ' [RO]' : ''}`;
	if (profile.environment === 'production') btn.classList.add('env-production');
	else if (profile.environment === 'staging') btn.classList.add('env-staging');
}

export function syncDbRowsIndicator() {
	const rows = DB_ROW_LIMIT_OPTIONS.includes(state.dbconn.maxRows) ? state.dbconn.maxRows : 1000;
	state.dbconn.maxRows = rows;
	const label = qs('#statusbar-rows-label');
	if (label) label.textContent = `${rows.toLocaleString()}행`;
}

export function syncDbConnectionSelector(selectedProfileId: string | null) {
	syncDbRowsIndicator();
	const connectedProfiles = state.dbconn.profiles.filter(p => state.dbconn.connectedProfileIds.has(p.id));
	if (!connectedProfiles.length) {
		state.dbconn.activeProfileId = null;
		qs('#db-run-stmt').disabled = true;
		qs('#db-run-all').disabled = true;
		qs('#db-explain-stmt').disabled = true;
		updateDbStatusbarIndicator(null);
		return;
	}
	const chosen = connectedProfiles.find(p => p.id === selectedProfileId)
		|| connectedProfiles.find(p => p.id === state.dbconn.activeProfileId)
		|| connectedProfiles[0];
	state.dbconn.activeProfileId = chosen?.id || null;
	const tab = getActiveSqlTab();
	if (tab && state.dbconn.activeProfileId) tab.profileId = state.dbconn.activeProfileId;
	const hasConn = Boolean(state.dbconn.activeProfileId);
	qs('#db-run-stmt').disabled = !hasConn;
	qs('#db-run-all').disabled = !hasConn;
	qs('#db-explain-stmt').disabled = !hasConn;
	updateDbStatusbarIndicator(chosen || null);
}
