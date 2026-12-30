import { qs } from '../core/dom.ts';

let toastTimer: any = null;

export function toast(message: string) {
	const el = qs('#toast');
	el.textContent = message;
	el.hidden = false;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}
