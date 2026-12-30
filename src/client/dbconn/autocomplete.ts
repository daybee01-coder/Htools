import { api } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import {
	analyzeSqlContext,
	extractCurrentStatement,
	findTablesNeedingColumns,
	getSqlSuggestions
} from './sql-suggestions.ts';
import { getActiveSqlTab, renderDbSqlTabs, scheduleSaveSqlTab } from './sql-tabs.ts';
import { getActiveDbProfileId, updateDbStatusbarIndicator } from './statusbar.ts';
import { renderDbProfiles } from './tree.ts';
import { activeTab } from '../layout/navigation.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi, resolveDbProfileForLocalBridge } from '../vssh/local-bridge.ts';
import type { DbProfile } from '../../shared/db/types.ts';

export function extractStatementAtCursor(textarea: HTMLTextAreaElement) {
	const full = textarea.value;
	const sel = full.slice(textarea.selectionStart, textarea.selectionEnd).trim();
	if (sel) return sel;
	const stmt = extractCurrentStatement(full, textarea.selectionStart);
	return stmt.text.trim() || full.trim();
}

// ── SQL Autocomplete (Ctrl+Space) ─────────────────────────────────────────
export const sqlSuggest = {
	open: false,
	items: [] as any[],
	activeIndex: 0,
	context: null as any,
	requestSeq: 0
};

export function closeSqlAutocomplete() {
	sqlSuggest.open = false;
	sqlSuggest.items = [];
	sqlSuggest.activeIndex = 0;
	sqlSuggest.context = null;
	const popup = qs('#sql-suggest-popup');
	if (popup) {
		popup.hidden = true;
		popup.replaceChildren();
	}
}

function getTextareaCaretCoords(textarea: HTMLTextAreaElement, position: number) {
	const style: any = window.getComputedStyle(textarea);
	const mirror = document.createElement('div');
	const props = [
		'boxSizing', 'width', 'height', 'overflowX', 'overflowY',
		'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
		'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
		'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize',
		'fontSizeAdjust', 'lineHeight', 'fontFamily', 'textAlign', 'textTransform',
		'textIndent', 'textDecoration', 'letterSpacing', 'wordSpacing', 'tabSize'
	];
	mirror.style.position = 'fixed';
	mirror.style.visibility = 'hidden';
	mirror.style.pointerEvents = 'none';
	mirror.style.whiteSpace = 'pre-wrap';
	mirror.style.wordWrap = 'break-word';
	mirror.style.top = '0';
	mirror.style.left = '-9999px';
	for (const prop of props) (mirror.style as any)[prop] = style[prop];
	mirror.textContent = textarea.value.slice(0, position);
	const marker = document.createElement('span');
	marker.textContent = textarea.value.slice(position, position + 1) || '\u200b';
	mirror.append(marker);
	document.body.append(mirror);

	const rect = textarea.getBoundingClientRect();
	const lineHeight = Number.parseFloat(style.lineHeight) || (Number.parseFloat(style.fontSize) * 1.45) || 19;
	const left = rect.left + marker.offsetLeft - textarea.scrollLeft;
	const top = rect.top + marker.offsetTop - textarea.scrollTop;
	mirror.remove();
	return { left, top, lineHeight };
}

async function ensureSqlAutocompleteCatalog(profile: DbProfile, context: any) {
	if (!profile) return;
	if (!state.dbconn.catalogs.has(profile.id)) {
		try {
			const catalog = profile.useLocalBridge
				? await bridgeApi('/api/db/catalog', { method: 'POST', body: { profile: await resolveDbProfileForLocalBridge(profile.id) } })
				: await api(`/api/dbconn/catalog?profileId=${encodeURIComponent(profile.id)}`);
			state.dbconn.catalogs.set(profile.id, catalog);
			updateDbStatusbarIndicator(state.dbconn.profiles.find(x => x.id === getActiveDbProfileId()) || null);
			renderDbProfiles();
		} catch {
			return;
		}
	}
	const catalog = state.dbconn.catalogs.get(profile.id);
	const missingTables = findTablesNeedingColumns(context, catalog, state.dbconn.columnsCache, profile.id);
	if (!missingTables.length) return;
	let decrypted = null;
	if (profile.useLocalBridge) {
		try { decrypted = await resolveDbProfileForLocalBridge(profile.id); } catch { return; }
	}
	await Promise.all(missingTables.map(async m => {
		try {
			const { columns } = profile.useLocalBridge
				? await bridgeApi('/api/db/columns', { method: 'POST', body: { profile: decrypted, schema: m.schema, table: m.table } })
				: await api(`/api/dbconn/columns?profileId=${encodeURIComponent(profile.id)}&schema=${encodeURIComponent(m.schema)}&table=${encodeURIComponent(m.table)}`);
			state.dbconn.columnsCache.set(m.key, columns || []);
		} catch { /* ignore individual table column fetch error */ }
	}));
}

export function renderSqlSuggestPopup() {
	const popup = qs('#sql-suggest-popup');
	const ta = qs('#db-sql');
	if (!popup || !ta || !sqlSuggest.open || !sqlSuggest.items.length) {
		closeSqlAutocomplete();
		return;
	}
	popup.replaceChildren();
	sqlSuggest.items.forEach((item, idx) => {
		const row = document.createElement('div');
		row.className = 'sql-suggest-item' + (idx === sqlSuggest.activeIndex ? ' active' : '');
		row.setAttribute('role', 'option');
		row.setAttribute('aria-selected', idx === sqlSuggest.activeIndex ? 'true' : 'false');
		const badge = document.createElement('span');
		badge.className = `sql-suggest-badge kind-${item.kind}`;
		badge.textContent = item.kindLabel || item.kind;
		const label = document.createElement('span');
		label.className = 'sql-suggest-label';
		label.textContent = item.label;
		const detail = document.createElement('span');
		detail.className = 'sql-suggest-detail';
		detail.textContent = item.detail || '';
		row.append(badge, label, detail);
		row.addEventListener('mouseenter', () => {
			if (sqlSuggest.activeIndex !== idx) {
				sqlSuggest.activeIndex = idx;
				qsa('.sql-suggest-item', popup).forEach((el, i) => {
					el.classList.toggle('active', i === idx);
					el.setAttribute('aria-selected', i === idx ? 'true' : 'false');
				});
			}
		});
		row.addEventListener('mousedown', e => {
			e.preventDefault();
			acceptSqlSuggestion(idx);
		});
		popup.append(row);
	});

	popup.hidden = false;
	const caret = getTextareaCaretCoords(ta, ta.selectionStart);
	const popupW = Math.min(440, Math.max(240, popup.offsetWidth || 280));
	const popupH = Math.min(240, popup.scrollHeight + 8);
	const left = Math.max(8, Math.min(caret.left, window.innerWidth - popupW - 8));
	const belowTop = caret.top + caret.lineHeight + 3;
	const top = (belowTop + popupH > window.innerHeight - 12 && caret.top - popupH - 4 > 8)
		? (caret.top - popupH - 4)
		: Math.min(belowTop, Math.max(8, window.innerHeight - popupH - 8));
	popup.style.left = `${Math.round(left)}px`;
	popup.style.top = `${Math.round(top)}px`;

	const activeRow = popup.children[sqlSuggest.activeIndex];
	activeRow?.scrollIntoView({ block: 'nearest' });
}

export function acceptSqlSuggestion(index = sqlSuggest.activeIndex) {
	const ta = qs('#db-sql');
	const item = sqlSuggest.items[index];
	const ctx = sqlSuggest.context;
	if (!ta || !item || !ctx) {
		closeSqlAutocomplete();
		return;
	}
	const curEnd = ta.selectionStart;
	const start = Math.min(ctx.replaceStart, curEnd);
	const before = ta.value.slice(0, start);
	const after = ta.value.slice(curEnd);
	const insert = item.insertText ?? item.label;
	ta.value = `${before}${insert}${after}`;
	const nextCursor = start + insert.length - (item.cursorOffsetFromEnd || 0);
	ta.setSelectionRange(nextCursor, nextCursor);
	ta.focus();
	closeSqlAutocomplete();

	const tab = getActiveSqlTab();
	if (tab) {
		tab.sql = ta.value;
		scheduleSaveSqlTab(tab);
		renderDbSqlTabs();
	}
}

export async function openSqlAutocomplete({ explicit = false } = {}) {
	const ta = qs('#db-sql');
	if (!ta || activeTab !== 'dbconn') return;
	const seq = ++sqlSuggest.requestSeq;
	const profileId = getActiveDbProfileId();
	const profile = state.dbconn.profiles.find(p => p.id === profileId) || null;
	const dialect = profile?.dialect || 'postgres';

	const initialCtx = analyzeSqlContext(ta.value, ta.selectionStart);
	if (initialCtx.suppressed) {
		closeSqlAutocomplete();
		return;
	}
	if (explicit && profile) {
		await ensureSqlAutocompleteCatalog(profile, initialCtx);
		if (seq !== sqlSuggest.requestSeq) return;
	}

	const catalog = profile ? state.dbconn.catalogs.get(profile.id) || null : null;
	const { context, items } = getSqlSuggestions({
		sql: ta.value,
		cursor: ta.selectionStart,
		dialect,
		catalog,
		columnsByKey: state.dbconn.columnsCache,
		profileId: profile?.id || null
	});
	if (!items.length) {
		closeSqlAutocomplete();
		if (explicit) toast('추천할 SQL 자동완성 항목이 없습니다.');
		return;
	}
	sqlSuggest.open = true;
	sqlSuggest.items = items;
	sqlSuggest.activeIndex = 0;
	sqlSuggest.context = context;
	renderSqlSuggestPopup();
}
