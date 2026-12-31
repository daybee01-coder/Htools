import { qs, qsa } from '../core/dom.ts';

export function closeDrawer() {
	qsa('.sidebar.drawer-open').forEach(el => el.classList.remove('drawer-open'));
	qs('#drawer-backdrop').classList.remove('open');
	qs('#drawer-backdrop').hidden = true;
}
