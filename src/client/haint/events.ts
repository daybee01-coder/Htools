import { decode, type Stroke } from './canvas.ts';
import { createEditor, type DragTool } from './editor.ts';
import { copyImage, readImage } from './files.ts';
import type { Point } from './pixels.ts';

export type Tool = DragTool | 'text' | 'background';
export type EditAction = 'undo' | 'redo' | 'selectAll' | 'deselect' | 'clear' | 'crop' | 'enhance' | 'copy' | 'cut' | 'paste';

interface Controls {
	active(): boolean;
	tool(): Tool;
	stroke(): Stroke;
	tolerance(): number;
	insertText(at: Point): void;
	refresh(): void;
	error(message: string): void;
}

export function wireEditorEvents(canvas: HTMLCanvasElement, controls: Controls, name?: string) {
	const editor = createEditor(canvas, name);
	const listeners = new AbortController();
	let pointer: number | null = null;
	let busy = false;

	function position(e: PointerEvent, edge = false): Point {
		const rect = canvas.getBoundingClientRect();
		const scale = (n: number, extent: number, pixels: number) => Math.max(0, Math.min(
			edge ? pixels : pixels - 1, Math.round(n * pixels / extent)
		));
		return { x: scale(e.clientX - rect.left, rect.width, canvas.width), y: scale(e.clientY - rect.top, rect.height, canvas.height) };
	}

	canvas.addEventListener('pointerdown', e => {
		if (!controls.active() || busy || pointer !== null || e.button !== 0) return;
		e.preventDefault();
		canvas.focus({ preventScroll: true });
		const tool = controls.tool();
		const start = position(e, tool === 'select');
		if (tool === 'text') {
			controls.insertText(start);
		} else if (tool === 'background') {
			editor.removeBackground(start, controls.tolerance());
		} else {
			pointer = e.pointerId;
			canvas.setPointerCapture(pointer);
			editor.begin(tool, start, controls.stroke());
		}
		controls.refresh();
	});
	canvas.addEventListener('pointermove', e => {
		if (pointer !== e.pointerId) return;
		editor.move(position(e, true));
		controls.refresh();
	});
	canvas.addEventListener('pointerup', e => {
		if (pointer !== e.pointerId) return;
		editor.finish(position(e, true));
		pointer = null;
		controls.refresh();
	});
	function cancel() {
		editor.cancel();
		pointer = null;
		controls.refresh();
	}
	canvas.addEventListener('lostpointercapture', e => { if (pointer === e.pointerId) cancel(); });
	canvas.addEventListener('pointercancel', e => { if (pointer === e.pointerId) cancel(); });

	async function run(action: EditAction, file?: File) {
		if (busy || pointer !== null || !controls.active()) return;
		busy = true;
		try {
			if (action === 'copy' || action === 'cut') {
				const clip = editor.copy();
				if (!clip) throw new Error('먼저 영역을 선택하세요.');
				await copyImage(clip);
				if (action === 'cut' && controls.active()) editor.clear();
			} else if (action === 'paste') {
				const image = file ? await decode(file) : await readImage();
				if (!controls.active()) return;
				editor.paste(image);
			} else editor[action]();
		} catch (error) {
			controls.error(error instanceof Error ? error.message : '이미지를 처리할 수 없습니다.');
		} finally {
			busy = false;
			controls.refresh();
		}
	}

	function editable(target: EventTarget | null) {
		return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"]');
	}
	window.addEventListener('paste', e => {
		if (!controls.active() || e.defaultPrevented || editable(e.target)) return;
		const file = Array.from(e.clipboardData?.files ?? []).find(f => f.type.startsWith('image/'));
		if (!file) return;
		e.preventDefault();
		void run('paste', file);
	}, { signal: listeners.signal });
	window.addEventListener('keydown', e => {
		if (!controls.active() || e.defaultPrevented || e.isComposing || editable(e.target) || e.altKey) return;
		if (e.key === 'Escape' && !busy) {
			cancel();
			return;
		}
		const shortcuts: Record<string, EditAction> = { a: 'selectAll', c: 'copy', x: 'cut', z: e.shiftKey ? 'redo' : 'undo', y: 'redo' };
		const action = e.ctrlKey || e.metaKey ? shortcuts[e.key.toLowerCase()] : e.key === 'Delete' ? 'clear' : null;
		if (!action) return;
		e.preventDefault();
		void run(action);
	}, { signal: listeners.signal });

	return { editor, run, dispose: () => listeners.abort(), get busy() { return busy; } };
}
