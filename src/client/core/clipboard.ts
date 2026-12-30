let lastTerminalCopiedText = '';

export async function copyTextToClipboard(text: string) {
	if (!text) return false;
	lastTerminalCopiedText = text;
	try {
		if (navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		// Fall through to execCommand fallback for non-HTTPS LAN origins
	}
	try {
		const ta = document.createElement('textarea');
		ta.value = text;
		ta.setAttribute('readonly', '');
		ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
		document.body.appendChild(ta);
		ta.select();
		const ok = document.execCommand('copy');
		ta.remove();
		return ok;
	} catch {
		return false;
	}
}

export async function readTextFromClipboard() {
	try {
		if (navigator.clipboard?.readText) {
			const text = await navigator.clipboard.readText();
			if (text) return text;
		}
	} catch {
		// Non-HTTPS or blocked clipboard-read permission -> fallback to last copied selection
	}
	return lastTerminalCopiedText || '';
}
