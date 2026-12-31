import { closeDrawer } from '../layout/drawer.ts';
import { openConfirmModal, openModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { wireEditorEvents, type EditAction, type Tool } from './events.ts';
import { decode, surface } from './canvas.ts';
import { wireImageExplorer } from './explorer.ts';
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
	const strip = get('tabs');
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
	type Picture = ReturnType<typeof createPicture>;
	const pictures: Picture[] = [];
	const explorer = wireImageExplorer(openFiles);
	let current: Picture;
	let opening = false;
	let untitled = 0;

	function numeric(id: string) {
		const field = input(id);
		const value = Math.round(field.valueAsNumber || Number(field.min));
		return Math.max(Number(field.min), Math.min(Number(field.max), value));
	}
	function active() {
		return root.classList.contains('active') && !document.getElementById('app-shell').hidden
			&& Boolean(document.getElementById('modal-backdrop').hidden);
	}

	function locked() {
		return opening || current.controller.busy || current.editor.dragging;
	}
	function createPicture(canvas: HTMLCanvasElement, image?: File, starter = false) {
		const controller = wireEditorEvents(canvas, {
			active: () => !opening && current.canvas === canvas && active(),
			tool: () => tool, refresh, insertText, error: toast,
			stroke: () => ({ width: numeric('width'), color: color.value, fill: input('fill').checked }),
			tolerance: () => numeric('tolerance')
		}, image?.name.replace(/\.[^.]+$/, '') || 'Haint');
		const { editor } = controller;
		const tab = document.createElement('div');
		tab.className = 'term-tab';
		tab.innerHTML = '<button role="tab" aria-controls="haint-stage"></button><span class="tab-dirty" hidden>●</span><button class="close-x">×</button>';
		const button = tab.querySelector('button');
		const close = tab.querySelector<HTMLButtonElement>('.close-x');
		const dirty = tab.querySelector<HTMLElement>('.tab-dirty');
		const title = image?.name || (starter ? '제목 없음' : '제목 없음 ' + ++untitled);
		button.textContent = title;
		button.title = image?.webkitRelativePath || title;
		close.setAttribute('aria-label', title + ' 닫기');
		const picture = {
			canvas, image, controller, editor, tab, button, dirty, title, starter,
			saved: editor.revision, zoom: 1, fit: true, left: 0, top: 0,
			width: canvas.width, height: canvas.height
		};
		tab.onclick = event => {
			if (locked()) return;
			if (event.target === close) void closePicture(picture);
			else activate(picture);
		};
		button.onkeydown = event => {
			if (locked() || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
			event.preventDefault();
			const next = pictures.indexOf(picture) + (event.key === 'ArrowLeft' ? -1 : 1);
			activate(pictures[(next + pictures.length) % pictures.length]);
			current.button.focus();
		};
		return picture;
	}
	function activate(picture: Picture) {
		if (current) {
			current.left = stage.scrollLeft;
			current.top = stage.scrollTop;
			current.tab.classList.remove('active');
			current.button.setAttribute('aria-selected', 'false');
			current.button.tabIndex = -1;
		}
		current = picture;
		const { canvas, button, tab } = current;
		canvas.id = 'haint-canvas';
		canvas.tabIndex = 0;
		canvas.setAttribute('aria-label', '그림 편집 캔버스');
		paper.replaceChildren(canvas, overlay);
		tab.classList.add('active');
		button.setAttribute('aria-selected', 'true');
		button.tabIndex = 0;
		tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		explorer.select(current.image);
		get('name').textContent = current.image ? current.editor.name : current.title;
		get('size').textContent = `${canvas.width} × ${canvas.height} px`;
		setTool(tool);
		refresh();
		layout();
		stage.scrollTo(current.left, current.top);
	}
	function removePicture(picture: Picture) {
		pictures.splice(pictures.indexOf(picture), 1);
		picture.controller.dispose();
		picture.tab.remove();
	}
	function addPicture(picture: Picture) {
		if (current?.starter && !current.editor.canUndo() && !current.editor.canRedo() && !current.editor.selection) {
			removePicture(current);
		}
		pictures.push(picture);
		strip.append(picture.tab);
		activate(picture);
	}
	function blank(width = 1280, height = 720, transparent = false, starter = false) {
		const ctx = surface(width, height);
		if (!transparent) {
			ctx.fillStyle = '#fff';
			ctx.fillRect(0, 0, width, height);
		}
		addPicture(createPicture(ctx.canvas, undefined, starter));
	}
	async function closePicture(picture: Picture) {
		if (picture.saved !== picture.editor.revision && !await openConfirmModal({
			title: '그림 닫기', message: `“${picture.title}”의 저장하지 않은 변경 사항을 버릴까요?`,
			confirmLabel: '버리고 닫기', danger: true
		})) return;
		const index = pictures.indexOf(picture);
		removePicture(picture);
		if (picture !== current) return;
		current = null;
		if (pictures.length) activate(pictures[index] || pictures[index - 1]);
		else blank(1280, 720, false, true);
	}

	function layout() {
		if (!stage.clientWidth || !stage.clientHeight) return;
		const { canvas } = current;
		if (current.fit) current.zoom = Math.min(1, Math.max(1, stage.clientWidth - 36) / canvas.width, Math.max(1, stage.clientHeight - 36) / canvas.height);
		const { zoom } = current;
		paper.style.width = Math.max(1, canvas.width * zoom) + 'px';
		paper.style.height = Math.max(1, canvas.height * zoom) + 'px';
		get('zoom').textContent = Math.round(zoom * 100) + '%';
	}
	function setTool(next: Tool) {
		tool = next;
		for (const button of tools) button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
		for (const group of options) group.hidden = !group.dataset.options.split(' ').includes(tool);
		get('hint').textContent = hints[tool];
		current.canvas.style.cursor = tool === 'text' ? 'text' : 'crosshair';
	}
	function refresh() {
		const { editor, canvas } = current;
		current.dirty.hidden = current.saved === editor.revision;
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
		if (current.width !== canvas.width || current.height !== canvas.height) {
			current.width = canvas.width;
			current.height = canvas.height;
			current.fit = true;
			get('size').textContent = `${canvas.width} × ${canvas.height} px`;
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
					current.canvas.focus({ preventScroll: true });
				} catch (error) {
					toast(error.message);
				}
			};
			requestAnimationFrame(() => form.querySelector<HTMLInputElement>('input, textarea')?.focus());
		});
	}
	function dimensions(create: boolean) {
		const { canvas, editor } = current;
		dialog(create ? '새 그림 만들기' : '이미지 크기 변경', `
			<div class="field-row">
				<label class="field">가로 (px)<input name="w" type="number" min="1" max="16384" required value="${create ? 1280 : canvas.width}"></label>
				<label class="field">세로 (px)<input name="h" type="number" min="1" max="16384" required value="${create ? 720 : canvas.height}"></label>
			</div>
			<label><input name="option" type="checkbox" ${create ? '' : 'checked'}> ${create ? '투명 배경' : '가로세로 비율 유지'}</label>`,
			create ? '만들기' : '적용', form => {
				const w = form.w.valueAsNumber, h = form.h.valueAsNumber;
				if (create) {
					blank(w, h, form.option.checked);
					setTool('brush');
				} else editor.resize(w, h);
				current.fit = true;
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
			'삽입', form => current.editor.text(at, form.content.value, color.value, numeric('font')));
	}
	function save() {
		const type = get<HTMLSelectElement>('format').value;
		const picture = current;
		const { name, revision } = picture.editor;
		void download(picture.canvas, name, type).then(() => {
			picture.saved = revision;
			picture.dirty.hidden = picture.editor.revision === revision;
		}).catch(error => toast(error.message));
	}
	async function openFiles(images: File[]) {
		if (!images.length || locked()) return;
		opening = true;
		try {
			for (const image of images) {
				get('hint').textContent = '이미지를 여는 중…';
				try {
					const existing = pictures.find(picture => picture.image === image);
					if (existing) activate(existing);
					else addPicture(createPicture(await decode(image), image));
					if (active()) closeDrawer();
				} catch (error) {
					toast(error.message);
				}
			}
		} finally {
			opening = false;
			get('hint').textContent = hints[tool];
		}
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
	stage.ondragover = e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); };
	stage.ondrop = e => {
		e.preventDefault();
		explorer.addFiles(Array.from(e.dataTransfer.files));
	};
	root.addEventListener('click', event => {
		const button = (event.target as Element).closest<HTMLButtonElement>('.haint-bar button');
		if (!button || locked()) return;
		const { editor, controller } = current;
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
			current.fit = action === 'fit';
			if (action === 'actual') current.zoom = 1;
			if (action === 'in') current.zoom = Math.min(8, current.zoom * 1.25);
			if (action === 'out') current.zoom = Math.max(0.01, current.zoom / 1.25);
			layout();
		}
		refresh();
	});
	window.addEventListener('keydown', event => {
		if (active() && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
			event.preventDefault();
			if (!locked()) save();
		}
	});
	blank(1280, 720, false, true);
	new ResizeObserver(layout).observe(stage);
	chooseColor();
}
