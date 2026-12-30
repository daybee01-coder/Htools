import { api } from '../core/api.ts';
import { copyTextToClipboard } from '../core/clipboard.ts';
import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { toast } from '../ui/toast.ts';
import { openConverterPage, runConverter, syncConverterUi } from './converter.ts';
import { clampVsmmFloatingWindows } from './floating-windows.ts';
import { openVsmmNote, reloadVsmmNote, showVsmmNoteStage } from './note-tabs.ts';
import {
	beginVsmmInline,
	defaultTimestampName,
	loadVsmmTree,
	openVsmmRootMenu,
	renderVsmmTree
} from './tree.ts';

export function wireVsmmEvents() {
	// ── VSMM events ───────────────────────────────────────────────────────
	qs('#vsmm-new-md').addEventListener('click', () => beginVsmmInline('newNote', '', 'markdown'));
	qs('#vsmm-new-txt').addEventListener('click', () => beginVsmmInline('newNote', '', 'text'));
	qs('#vsmm-empty-new').addEventListener('click', () => beginVsmmInline('newNote', '', 'markdown'));
	qs('#vsmm-reload-all').addEventListener('click', (): any => void reloadVsmmNote(state.vsmm.activeNote?.id));
	const vsmmEditorArea = qs('#view-vsmm .editor-area');
	if (vsmmEditorArea && typeof ResizeObserver === 'function') {
		new ResizeObserver(() => clampVsmmFloatingWindows()).observe(vsmmEditorArea);
	}
	window.addEventListener('resize', clampVsmmFloatingWindows);
	qs('#vsmm-open-converter').addEventListener('click', openConverterPage);
	qs('#vsmm-search').addEventListener('input', (e: any) => { state.vsmm.search = e.target.value; renderVsmmTree(); });
	qs('#vsmm-sort').addEventListener('change', (e: any) => {
		const [by, direction] = e.target.value.split(':');
		state.vsmm.sort = { by, direction };
		void loadVsmmTree();
	});
	qs('#vsmm-tree').addEventListener('dblclick', (e: MouseEvent) => {
		if (!(e.target instanceof Element) || e.target.closest('.tree-row, form, button')) return;
		beginVsmmInline('newNote', '', 'markdown');
	});
	qs('#vsmm-tree').addEventListener('contextmenu', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('.tree-row')) return;
		e.preventDefault();
		e.stopPropagation();
		openVsmmRootMenu(e.clientX, e.clientY);
	});
	qsa('.drop-root-zone').forEach(zone => {
		zone.addEventListener('dragover', (e: DragEvent) => {
			if (!state.vsmm.draggingId) return;
			if (e.target instanceof Element && e.target.closest('.tree-row')) return;
			e.preventDefault();
			zone.classList.add('drop-target');
		});
		zone.addEventListener('dragleave', () => zone.classList.remove('drop-target'));
		zone.addEventListener('drop', async (e: DragEvent) => {
			zone.classList.remove('drop-target');
			if (!state.vsmm.draggingId) return;
			if (e.target instanceof Element && e.target.closest('.tree-row')) return;
			e.preventDefault();
			const srcId = state.vsmm.draggingId;
			state.vsmm.draggingId = null;
			await api('/api/vsmm/notes/move', { method: 'POST', body: { ids: [srcId], targetParent: null } });
			await loadVsmmTree();
		});
	});
}

export function wireConverterEvents() {
	// ── Template Converter Page events ────────────────────────────────────
	qs('#conv-source').addEventListener('change', (e: any) => { state.vsmm.converter.source = e.target.value; syncConverterUi(); void runConverter(); });
	qs('#conv-target').addEventListener('change', (e: any) => { state.vsmm.converter.target = e.target.value; syncConverterUi(); void runConverter(); });
	qs('#conv-swap').addEventListener('click', () => {
		const c = state.vsmm.converter;
		const prevSource = c.source;
		c.source = c.target;
		c.target = prevSource;
		qs('#conv-input').value = c.output;
		syncConverterUi();
		void runConverter();
	});
	qs('#conv-preserve-ascii').addEventListener('change', (e: any) => { state.vsmm.converter.preserveAscii = e.target.checked; void runConverter(); });
	qsa('[data-conv-view]').forEach(btn => btn.addEventListener('click', () => {
		state.vsmm.converter.viewMode = btn.dataset.convView;
		syncConverterUi();
	}));
	qs('#conv-input').addEventListener('input', (): any => void runConverter());
	qs('#conv-copy').addEventListener('click', () => {
		void copyTextToClipboard(state.vsmm.converter.output);
		toast('변환 결과를 클립보드에 복사했습니다.');
	});
	qs('#conv-save').addEventListener('click', async () => {
		const c = state.vsmm.converter;
		const isMd = c.target === 'md';
		const name = defaultTimestampName(isMd ? 'markdown' : 'text').replace(/\.(?:md|txt)$/, '');
		const created = await api('/api/vsmm/notes', {
			method: 'POST',
			body: { name, format: isMd ? 'markdown' : 'text', content: c.output }
		});
		await loadVsmmTree();
		await openVsmmNote(created.id);
		toast('변환 결과를 새 노트로 저장했습니다.');
	});
	qs('#conv-clear').addEventListener('click', () => { qs('#conv-input').value = ''; void runConverter(); });
	qs('#conv-close').addEventListener('click', showVsmmNoteStage);
}
