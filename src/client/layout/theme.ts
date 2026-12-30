import { params } from '../core/env.ts';
import { syncTerminalThemes } from '../vssh/terminal-theme.ts';

// ── Theme & Light/Dark SSH Terminal Synchronization ───────────────────────
export function isLightThemeActive() {
	return document.documentElement.classList.contains('theme-light') || document.body.classList.contains('theme-light');
}

export function applyTheme(mode: string) {
	const light = mode === 'light';
	document.documentElement.classList.toggle('theme-light', light);
	document.body.classList.toggle('theme-light', light);
	// Clear any stale inline --vscode-* overrides
	document.documentElement.removeAttribute('style');
	localStorage.setItem('htools.theme', light ? 'light' : 'dark');
	syncTerminalThemes();
}

export function initTheme() {
	const paramTheme = params.get('theme');
	const saved = paramTheme || localStorage.getItem('htools.theme');
	if (saved === 'light' || saved === 'dark') {
		applyTheme(saved);
	} else {
		// Default to Light Modern unless OS/user chose dark
		applyTheme(window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
	}
}
