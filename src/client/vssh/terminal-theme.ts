import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { isLightThemeActive } from '../layout/theme.ts';

export const terminalPrefs = {
	fontFamily: 'Consolas, "Courier New", monospace',
	fontSize: 14,
	lineHeight: 1.0,
	minimumContrastRatio: 4.5,
	mouseReporting: localStorage.getItem('htools.vssh.mouseReporting') === '1'
};

export function getTerminalTheme() {
	// Read from document.body so both :root live overrides and .theme-light tokens resolve accurately
	const cs = getComputedStyle(document.body);
	const isLight = isLightThemeActive();
	const cssVar = (name: string, fallback: any) => cs.getPropertyValue(name).trim() || fallback;
	const bg = cssVar('--vscode-terminal-background', cssVar('--vscode-editor-background', isLight ? '#ffffff' : '#1f1f1f'));
	const fg = cssVar('--vscode-terminal-foreground', cssVar('--vscode-editor-foreground', isLight ? '#3b3b3b' : '#cccccc'));

	if (isLight) {
		return {
			background: bg,
			foreground: fg,
			cursor: cssVar('--vscode-terminalCursor-foreground', '#3b3b3b'),
			cursorAccent: bg,
			selectionBackground: cssVar('--vscode-terminal-selectionBackground', 'rgba(173, 214, 255, 0.7)'),
			selectionInactiveBackground: cssVar('--vscode-terminal-inactiveSelectionBackground', '#e5ebf1'),
			black: cssVar('--vscode-terminal-ansiBlack', '#000000'),
			red: cssVar('--vscode-terminal-ansiRed', '#cd3131'),
			green: cssVar('--vscode-terminal-ansiGreen', '#107c10'),
			yellow: cssVar('--vscode-terminal-ansiYellow', '#949800'),
			blue: cssVar('--vscode-terminal-ansiBlue', '#0451a5'),
			magenta: cssVar('--vscode-terminal-ansiMagenta', '#bc05bc'),
			cyan: cssVar('--vscode-terminal-ansiCyan', '#0598bc'),
			white: cssVar('--vscode-terminal-ansiWhite', '#555555'),
			brightBlack: cssVar('--vscode-terminal-ansiBrightBlack', '#666666'),
			brightRed: cssVar('--vscode-terminal-ansiBrightRed', '#cd3131'),
			brightGreen: cssVar('--vscode-terminal-ansiBrightGreen', '#14ce14'),
			brightYellow: cssVar('--vscode-terminal-ansiBrightYellow', '#b5ba00'),
			brightBlue: cssVar('--vscode-terminal-ansiBrightBlue', '#0451a5'),
			brightMagenta: cssVar('--vscode-terminal-ansiBrightMagenta', '#bc05bc'),
			brightCyan: cssVar('--vscode-terminal-ansiBrightCyan', '#0598bc'),
			brightWhite: cssVar('--vscode-terminal-ansiBrightWhite', '#a5a5a5')
		};
	}

	return {
		background: bg,
		foreground: fg,
		cursor: cssVar('--vscode-terminalCursor-foreground', '#cccccc'),
		cursorAccent: bg,
		selectionBackground: cssVar('--vscode-terminal-selectionBackground', 'rgba(38, 79, 120, 0.7)'),
		selectionInactiveBackground: cssVar('--vscode-terminal-inactiveSelectionBackground', '#3a3d41'),
		black: cssVar('--vscode-terminal-ansiBlack', '#000000'),
		red: cssVar('--vscode-terminal-ansiRed', '#cd3131'),
		green: cssVar('--vscode-terminal-ansiGreen', '#0dbc79'),
		yellow: cssVar('--vscode-terminal-ansiYellow', '#e5e510'),
		blue: cssVar('--vscode-terminal-ansiBlue', '#2472c8'),
		magenta: cssVar('--vscode-terminal-ansiMagenta', '#bc3fbc'),
		cyan: cssVar('--vscode-terminal-ansiCyan', '#11a8cd'),
		white: cssVar('--vscode-terminal-ansiWhite', '#e5e5e5'),
		brightBlack: cssVar('--vscode-terminal-ansiBrightBlack', '#666666'),
		brightRed: cssVar('--vscode-terminal-ansiBrightRed', '#f14c4c'),
		brightGreen: cssVar('--vscode-terminal-ansiBrightGreen', '#23d18b'),
		brightYellow: cssVar('--vscode-terminal-ansiBrightYellow', '#f5f543'),
		brightBlue: cssVar('--vscode-terminal-ansiBrightBlue', '#3b8eea'),
		brightMagenta: cssVar('--vscode-terminal-ansiBrightMagenta', '#d670d6'),
		brightCyan: cssVar('--vscode-terminal-ansiBrightCyan', '#29b8db'),
		brightWhite: cssVar('--vscode-terminal-ansiBrightWhite', '#e5e5e5')
	};
}

export function getEffectiveTerminalFontFamily() {
	const cs = getComputedStyle(document.body);
	return terminalPrefs.fontFamily
		|| cs.getPropertyValue('--vscode-editor-font-family').trim()
		|| 'Consolas, "Courier New", monospace';
}

export function syncTerminalThemes() {
	const theme = getTerminalTheme();
	const fontFamily = getEffectiveTerminalFontFamily();
	const fontSize = window.innerWidth <= 768 ? Math.min(13, terminalPrefs.fontSize) : terminalPrefs.fontSize;
	for (const tab of state.vssh.tabs) {
		if (tab.term) {
			tab.term.options.theme = theme;
			tab.term.options.fontFamily = fontFamily;
			tab.term.options.fontSize = fontSize;
			tab.term.options.lineHeight = terminalPrefs.lineHeight;
			tab.term.options.minimumContrastRatio = terminalPrefs.minimumContrastRatio;
			if (tab.container) tab.container.style.background = theme.background;
			try {
				tab.fitAddon?.fit();
				tab.term.refresh?.(0, Math.max(0, tab.term.rows - 1));
			} catch { /* ignore */ }
		}
	}
	const light = isLightThemeActive();
	for (const tab of state.vsmm.tabs) {
		tab.bn?.setTheme(light);
	}
	for (const win of state.vsmm.floatingWindows) {
		win.bn?.setTheme(light);
	}
	const cs = getComputedStyle(document.body);
	const metaTheme = qs('meta[name="theme-color"]');
	const titleBg = cs.getPropertyValue('--vscode-titleBar-activeBackground').trim();
	if (metaTheme && titleBg) {
		metaTheme.setAttribute('content', titleBg);
	}
}
