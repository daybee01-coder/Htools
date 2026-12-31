import { openModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { wireEditorEvents, type EditAction, type Tool } from './events.ts';
import { download } from './files.ts';
import type { Point } from './pixels.ts';

const hints: Record<Tool, string> = {
	brush: '드래그해서 그리세요. 파일을 끌어 놓거나 Ctrl+V로 붙여넣을 수 있습니다.',
	eraser: '드래그한 부분을 투명하게 지웁니다.',
	line: '시작점에서 끝점까지 드래그하세요.',
	rectangle: '드래그해서 사각형을 그리세요.',
	ellipse: '드래그해서 타원을 그리세요.',
	text: '글자를 넣을 위치를 클릭하세요.',
	background: '클릭한 지점과 연결된 비슷한 색상을 투명하게 만듭니다.',
	select: '드래그해서 영역을 선택하세요. Esc로 해제합니다.'
};

export function wireHaintEvents() {
	const root = document.querySelector<HTMLElement>('#view-haint');
	const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#haint-' + id);
	const input = (id: string) => get<HTMLInputElement>(id);
	const canvas = get<HTMLCanvasElement>('canvas');
	const stage = get('stage');
	const paper = get('paper');
	const overlay = get('selection');
	const color = input('color');
	const file = input('file');
	const tools = root.querySelectorAll<HTMLButtonElement>('[data-tool]');
	const options = root.querySelectorAll<HTMLElement>('[data-options]');
	const selectedOnly = root.querySelectorAll<HTMLButtonElement>('[data-selection]');
	const undo = root.querySelector<HTMLButtonElement>('[data-edit="undo"]');
	const redo = root.querySelector<HTMLButtonElement>('[data-edit="redo"]');
	let tool: Tool = 'brush';
	let zoom = 1;
	let fit = true;
	let width = 0, height = 0;

	function numeric(id: string) {
		const field = input(id);
		const value = Math.round(field.valueAsNumber || Number(field.min));
		return Math.max(Number(field.min), Math.min(Number(field.max), value));
	}
	function active() {
		return root.classList.contains('active') && !document.getElementById('app-shell').hidden
			&& Boolean(document.getElementById('modal-backdrop').hidden);
	}

	const controller = wireEditorEvents(canvas, {
		active, tool: () => tool, refresh, insertText, error: toast,
		stroke: () => ({ width: numeric('width'), color: color.value, fill: input('fill').checked }),
		tolerance: () => numeric('tolerance')
	});
	const { editor } = controller;

	function layout() {
		if (!stage.clientWidth || !stage.clientHeight) return;
		if (fit) zoom = Math.min(1, Math.max(1, stage.clientWidth - 36) / canvas.width, Math.max(1, stage.clientHeight - 36) / canvas.height);
		paper.style.width = Math.max(1, canvas.width * zoom) + 'px';
		paper.style.height = Math.max(1, canvas.height * zoom) + 'px';
		get('zoom').textContent = Math.round(zoom * 100) + '%';
	}
	function setTool(next: Tool) {
		tool = next;
		for (const button of tools) button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
		for (const group of options) group.hidden = !group.dataset.options.split(' ').includes(tool);
		get('hint').textContent = hints[tool];
		canvas.style.cursor = tool === 'text' ? 'text' : 'crosshair';
	}
	function refresh() {
		const region = editor.selection;
		if (region && tool !== 'select') setTool('select');
		overlay.hidden = !region;
		if (region) {
			overlay.style.left = region.x / canvas.width * 100 + '%';
			overlay.style.top = region.y / canvas.height * 100 + '%';
			overlay.style.width = region.width / canvas.width * 100 + '%';
			overlay.style.height = region.height / canvas.height * 100 + '%';
		}
		get('region').textContent = region ? `선택 ${region.width} × ${region.height}` : '';
		for (const button of selectedOnly) button.disabled = !region;
		undo.disabled = !editor.canUndo();
		redo.disabled = !editor.canRedo();
		get('name').textContent = editor.name === 'Haint' ? '제목 없음' : editor.name;
		if (width !== canvas.width || height !== canvas.height) {
			width = canvas.width;
			height = canvas.height;
			fit = true;
			get('size').textContent = `${width} × ${height} px`;
			layout();
		}
	}

	function dialog(title: string, fields: string, submit: string, apply: (form: HTMLFormElement) => void) {
		openModal(title, (body, close) => {
			body.innerHTML = `<form class="stack-gap haint-dialog">${fields}
				<div class="btn-row">
					<button type="button" class="btn">취소</button>
					<button type="submit" class="btn primary">${submit}</button>
				</div></form>`;
			const form = body.querySelector('form');
			form.querySelector('button').onclick = close;
			form.onsubmit = event => {
				event.preventDefault();
				try {
					apply(form);
					close();
					refresh();
					canvas.focus({ preventScroll: true });
				} catch (error) {
					toast(error.message);
				}
			};
			requestAnimationFrame(() => form.querySelector<HTMLInputElement>('input, textarea')?.focus());
		});
	}
	function dimensions(create: boolean) {
		dialog(create ? '새 그림 만들기' : '이미지 크기 변경', `
			<div class="field-row">
				<label class="field">가로 (px)<input name="w" type="number" min="1" max="16384" required value="${create ? 1280 : canvas.width}"></label>
				<label class="field">세로 (px)<input name="h" type="number" min="1" max="16384" required value="${create ? 720 : canvas.height}"></label>
			</div>
			<label><input name="option" type="checkbox" ${create ? '' : 'checked'}> ${create ? '투명 배경' : '가로세로 비율 유지'}</label>`,
			create ? '만들기' : '적용', form => {
				const w = form.w.valueAsNumber, h = form.h.valueAsNumber;
				if (create) {
					editor.blank(w, h, form.option.checked);
					setTool('brush');
				} else editor.resize(w, h);
				fit = true;
				layout();
			});
		if (create) return;
		const form = document.querySelector<HTMLFormElement>('.haint-dialog');
		const sync = (from: HTMLInputElement, to: HTMLInputElement, factor: number) => {
			if (form.option.checked && from.valueAsNumber > 0) to.value = String(Math.max(1, Math.round(from.valueAsNumber * factor)));
		};
		form.w.oninput = form.option.onchange = () => sync(form.w, form.h, canvas.height / canvas.width);
		form.h.oninput = () => sync(form.h, form.w, canvas.width / canvas.height);
	}
	function insertText(at: Point) {
		dialog('글자 삽입', '<label class="field">내용<textarea name="content" rows="4" required></textarea></label>',
			'삽입', form => editor.text(at, form.content.value, color.value, numeric('font')));
	}
	function save() {
		const type = get<HTMLSelectElement>('format').value;
		void download(canvas, editor.name, type).catch(error => toast(error.message));
	}
	async function openFile(image: File) {
		if (!image || controller.busy || editor.dragging) return;
		get('hint').textContent = '이미지를 여는 중…';
		await controller.run('open', image);
		get('hint').textContent = hints[tool];
	}
	function chooseColor() {
		for (const button of get('swatches').querySelectorAll('button')) {
			button.setAttribute('aria-pressed', String(button.dataset.color === color.value));
		}
	}
	const palette = ['#202124', '#ffffff', '#88929e', '#e74343', '#ff9138', '#ffce36', '#29ad70', '#1686ed', '#8655df', '#ee65a5'];
	for (const hex of palette) {
		const button = document.createElement('button');
		button.dataset.color = hex;
		button.title = hex;
		button.setAttribute('aria-label', '색상 ' + hex);
		button.style.backgroundColor = hex;
		button.onclick = () => { color.value = hex; chooseColor(); };
		get('swatches').append(button);
	}
	color.oninput = chooseColor;
	for (const field of root.querySelectorAll<HTMLInputElement>('input[type="number"]')) {
		field.onchange = () => { field.value = String(numeric(field.id.slice(6))); };
	}
	file.onchange = () => {
		void openFile(file.files[0]);
		file.value = '';
	};
	stage.ondragover = e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); };
	stage.ondrop = e => {
		e.preventDefault();
		void openFile(e.dataTransfer.files[0]);
	};
	root.addEventListener('click', event => {
		const button = (event.target as Element).closest('button');
		if (!button || controller.busy || editor.dragging) return;
		const { action, edit, tool: next } = button.dataset;
		if (next) {
			if (next !== 'select') editor.deselect();
			setTool(next as Tool);
		} else if (edit) {
			void controller.run(edit as EditAction);
			return;
		} else if (action === 'new' || action === 'resize') dimensions(action === 'new');
		else if (action === 'open') file.click();
		else if (action === 'save') save();
		else if (action === 'mosaic') editor.mosaic(numeric('block'));
		else if (action) {
			fit = action === 'fit';
			if (action === 'actual') zoom = 1;
			if (action === 'in') zoom = Math.min(8, zoom * 1.25);
			if (action === 'out') zoom = Math.max(0.01, zoom / 1.25);
			layout();
		}
		refresh();
	});
	window.addEventListener('keydown', event => {
		if (active() && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
			event.preventDefault();
			if (!editor.dragging && !controller.busy) save();
		}
	});
	const context = canvas.getContext('2d');
	context.fillStyle = '#fff';
	context.fillRect(0, 0, canvas.width, canvas.height);
	new ResizeObserver(layout).observe(stage);
	chooseColor();
	setTool('brush');
	refresh();
}
