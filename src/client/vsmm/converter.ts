import DOMPurify from 'dompurify';
import { api } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { closeDrawer } from '../layout/drawer.ts';

const TEMPLATE_TARGETS: Record<string, any> = {
	html: ['md', 'text'],
	md: ['html', 'text'],
	text: ['html', 'md', 'unicode', 'json'],
	unicode: ['text'],
	json: ['text']
};
const FORMAT_LABELS: Record<string, any> = { html: 'HTML', md: 'Markdown', text: '텍스트', unicode: '유니코드', json: 'JSON 객체' };
const FORMAT_PLACEHOLDERS: Record<string, any> = {
	html: '여기에 HTML 내용을 입력하세요…',
	md: '여기에 Markdown 내용을 입력하세요…',
	text: '여기에 일반 텍스트, key: value 또는 탭 구분 표 데이터를 입력하세요…',
	unicode: '여기에 유니코드 이스케이프(예: \\uAC00\\uB098\\uB2E4)를 입력하세요…',
	json: '여기에 JSON 객체를 입력하세요…'
};

// ── Dedicated Template Converter Page ─────────
export function openConverterPage() {
	closeDrawer();
	state.vsmm.converterOpen = true;
	qs('#vsmm-note-stage').hidden = true;
	qs('#vsmm-converter-stage').hidden = false;
	syncConverterUi();
	void runConverter();
}

function formatStats(text: string) {
	const lines = text ? text.split(/\r?\n/).length : 0;
	return `${lines} 줄 · ${text.length} 자`;
}

export function syncConverterUi() {
	const c = state.vsmm.converter;
	const targets = TEMPLATE_TARGETS[c.source] || ['text'];
	if (!targets.includes(c.target)) c.target = targets[0];

	qs('#conv-source').value = c.source;
	const targetSel = qs('#conv-target');
	targetSel.replaceChildren();
	for (const fmt of targets) {
		const opt = document.createElement('option');
		opt.value = fmt;
		opt.textContent = FORMAT_LABELS[fmt];
		if (fmt === c.target) opt.selected = true;
		targetSel.append(opt);
	}

	qs('#conv-ascii-wrap').hidden = !(c.source === 'text' && c.target === 'unicode');
	qs('#conv-preserve-ascii').checked = c.preserveAscii;
	qs('#conv-source-label').textContent = FORMAT_LABELS[c.source];
	qs('#conv-target-label').textContent = FORMAT_LABELS[c.target];
	qs('#conv-input').placeholder = FORMAT_PLACEHOLDERS[c.source];

	const canPreview = c.target === 'html' || c.target === 'md';
	qs('#conv-view-seg').hidden = !canPreview;
	if (!canPreview) c.viewMode = 'code';
	qsa('[data-conv-view]').forEach(btn => btn.classList.toggle('active', btn.dataset.convView === c.viewMode));
	qs('#conv-output').hidden = c.viewMode === 'preview';
	qs('#conv-preview').hidden = c.viewMode !== 'preview';
}

export async function runConverter() {
	const c = state.vsmm.converter;
	const input = qs('#conv-input').value;
	qs('#conv-source-stats').textContent = formatStats(input);
	try {
		const res = await api('/api/vsmm/convert', {
			method: 'POST',
			body: { input, source: c.source, target: c.target, preserveAscii: c.preserveAscii }
		});
		c.output = res.output || '';
		c.previewHtml = res.previewHtml || '';
		qs('#conv-output').value = c.output;
		qs('#conv-target-stats').textContent = formatStats(c.output);
		qs('#conv-preview').innerHTML = DOMPurify.sanitize(c.previewHtml) || '<p class="muted">미리볼 내용이 아직 없습니다.</p>';
	} catch (err) {
		qs('#conv-output').value = err.message;
	}
}
