import { state } from '../core/state.ts';
import { syncDbConnectionSelector } from './statusbar.ts';
import { connectDbProfile, renderDbProfiles } from './tree.ts';

export const DB_SESSION_STORAGE_KEY = 'htools.db.sessionState';
export let dbSessionRestored = false;
let pendingLocalDbRestoreIds: any[] = [];

export function persistDbConnectionState() {
	try {
		const payload = {
			connectedIds: [...state.dbconn.connectedProfileIds],
			expandedIds: [...state.dbconn.expandedProfiles].filter(id => state.dbconn.connectedProfileIds.has(id)),
			activeProfileId: state.dbconn.activeProfileId || null
		};
		if (!payload.connectedIds.length) {
			sessionStorage.removeItem(DB_SESSION_STORAGE_KEY);
			return;
		}
		sessionStorage.setItem(DB_SESSION_STORAGE_KEY, JSON.stringify(payload));
	} catch { /* ignore storage errors */ }
}

export async function restorePendingLocalDbConnections() {
	if (!state.localBridge.token || !pendingLocalDbRestoreIds.length) return;
	const items = [...pendingLocalDbRestoreIds];
	pendingLocalDbRestoreIds = [];
	for (const entry of items) {
		const profile = state.dbconn.profiles.find(p => p.id === entry.id);
		if (!profile || state.dbconn.connectedProfileIds.has(profile.id)) continue;
		await connectDbProfile(profile, { expand: entry.expand, forceReload: false, silent: true, selectActive: entry.selectActive });
	}
}

export async function restoreDbSessionConnections() {
	if (dbSessionRestored) return;
	dbSessionRestored = true;
	let saved = null;
	try {
		const raw = sessionStorage.getItem(DB_SESSION_STORAGE_KEY);
		if (raw) saved = JSON.parse(raw);
	} catch { /* ignore */ }
	if (!saved || !Array.isArray(saved.connectedIds) || !saved.connectedIds.length) return;

	const expandedSet = new Set(Array.isArray(saved.expandedIds) ? saved.expandedIds : []);
	for (const id of saved.connectedIds) {
		const profile = state.dbconn.profiles.find(p => p.id === id);
		if (!profile) continue;
		const expand = expandedSet.has(id);
		const selectActive = saved.activeProfileId === id || !saved.activeProfileId;
		if (profile.useLocalBridge && !state.localBridge.token) {
			pendingLocalDbRestoreIds.push({ id, expand, selectActive });
			continue;
		}
		await connectDbProfile(profile, { expand, forceReload: false, silent: true, selectActive });
	}
	if (saved.activeProfileId && state.dbconn.connectedProfileIds.has(saved.activeProfileId)) {
		syncDbConnectionSelector(saved.activeProfileId);
		renderDbProfiles();
	}
	persistDbConnectionState();
}

export function setDbSessionRestored(value: any) {
	dbSessionRestored = value;
	return value;
}
