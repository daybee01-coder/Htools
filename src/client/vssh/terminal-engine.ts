// xterm.js is the default. Ghostty Web is isolated behind ?terminal=ghostty.
export let ghostty: any;
export let createGhosttyImeAddon: any;
if (new URLSearchParams(location.search).get('terminal') === 'ghostty') {
	try {
		const engine = await import('/vendor/ghostty/ghostty-web.js?v=0.4.0');
		({ createGhosttyImeAddon } = await import('./terminal-ime-ghostty.ts'));
		await engine.init();
		ghostty = engine;
	} catch (error) {
		console.warn('Ghostty Web initialization failed. Using xterm.js.', error);
	}
}

export function usesBracketedPaste(tab: any) {
	return ghostty ? Boolean(tab.opened && tab.term?.hasBracketedPaste()) : Boolean(tab.term?.modes?.bracketedPasteMode);
}
