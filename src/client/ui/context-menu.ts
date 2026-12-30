import { qs } from '../core/dom.ts';

// ── Context Menu (Replaces Browser Right-Click Menu Everywhere) ───────────
export function showContextMenu(x: number, y: number, items: any[]) {
	const menu = qs('#context-menu');
	menu.replaceChildren();
	for (const item of items) {
		if (item === 'divider') {
			menu.append(document.createElement('hr'));
			continue;
		}
		const btn = document.createElement('button');
		btn.type = 'button';
		const labelSpan = document.createElement('span');
		labelSpan.textContent = item.label;
		btn.append(labelSpan);
		if (item.shortcut) {
			const kbd = document.createElement('span');
			kbd.className = 'menu-kbd';
			kbd.textContent = item.shortcut;
			btn.append(kbd);
		}
		if (item.danger) btn.className = 'danger';
		if (item.disabled) {
			btn.disabled = true;
			btn.classList.add('disabled');
		} else {
			btn.addEventListener('click', () => {
				hideContextMenu();
				item.onClick();
			});
		}
		menu.append(btn);
	}
	menu.hidden = false;
	const rect = menu.getBoundingClientRect();
	menu.style.left = `${Math.max(6, Math.min(x, window.innerWidth - rect.width - 6))}px`;
	menu.style.top = `${Math.max(6, Math.min(y, window.innerHeight - rect.height - 6))}px`;
}

export function hideContextMenu() {
	qs('#context-menu').hidden = true;
}
