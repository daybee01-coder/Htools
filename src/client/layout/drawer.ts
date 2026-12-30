import { qs, qsa } from '../core/dom.ts';
import { activeTab } from './navigation.ts';

export function closeDrawer() {
	qsa('.sidebar.drawer-open').forEach(el => el.classList.remove('drawer-open'));
	qs('#drawer-backdrop').classList.remove('open');
	qs('#drawer-backdrop').hidden = true;
}

export function toggleDrawer() {
	const sidebar = qs(`.sidebar[data-drawer="${activeTab}"]`);
	if (!sidebar) return;
	const open = !sidebar.classList.contains('drawer-open');
	closeDrawer();
	if (open) {
		sidebar.classList.add('drawer-open');
		const backdrop = qs('#drawer-backdrop');
		backdrop.hidden = false;
		backdrop.classList.add('open');
	}
}
