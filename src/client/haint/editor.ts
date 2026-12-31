import { drawShape, drawText, extract, resize, surface, type Shape, type Stroke } from './canvas.ts';
import { createHistory, type Frame } from './history.ts';
import { enhance, mosaic, rectangle, removeBackground, type Point, type Rect } from './pixels.ts';

export type DragTool = Shape | 'brush' | 'eraser' | 'select';

export function createEditor(canvas: HTMLCanvasElement, name = 'Haint') {
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) throw new Error('캔버스를 만들 수 없습니다.');
	const history = createHistory();
	let revision = Symbol();
	let selection: Rect | null = null;
	let drag: { tool: DragTool; start: Point; last: Point; style: Stroke; before: Frame | null; previousSelection: Rect | null } | null = null;

	function snapshot(): Frame {
		return { pixels: ctx.getImageData(0, 0, canvas.width, canvas.height), name, selection, revision };
	}

	function record(before = snapshot()) {
		history.record(before);
		revision = Symbol();
	}

	function restore(frame: Frame) {
		if (!frame) return;
		canvas.width = frame.pixels.width;
		canvas.height = frame.pixels.height;
		ctx.putImageData(frame.pixels, 0, 0);
		selection = frame.selection;
		name = frame.name;
		revision = frame.revision;
	}

	function replace(image: HTMLCanvasElement, title = name) {
		record();
		canvas.width = image.width;
		canvas.height = image.height;
		ctx.drawImage(image, 0, 0);
		selection = null;
		name = title;
	}

	function move(point: Point) {
		if (!drag) return;
		const { tool, start, last, style, before } = drag;
		if (tool === 'select') {
			const rect = rectangle(start, point);
			selection = rect.width && rect.height ? rect : null;
		} else if (tool === 'brush' || tool === 'eraser') {
			ctx.save();
			if (tool === 'eraser') ctx.globalCompositeOperation = 'destination-out';
			if (last.x === point.x && last.y === point.y) {
				ctx.fillStyle = style.color;
				ctx.beginPath();
				ctx.arc(point.x, point.y, style.width / 2, 0, 2 * Math.PI);
				ctx.fill();
			} else drawShape(ctx, 'line', last, point, style);
			ctx.restore();
		} else {
			ctx.putImageData(before.pixels, 0, 0);
			drawShape(ctx, tool, start, point, style);
		}
		drag.last = point;
	}

	function filter(apply: (image: ImageData) => void) {
		const { x, y, width, height } = selection ?? { x: 0, y: 0, width: canvas.width, height: canvas.height };
		const image = ctx.getImageData(x, y, width, height);
		apply(image);
		record();
		ctx.putImageData(image, x, y);
	}

	return {
		get name() { return name; },
		get revision() { return revision; },
		get selection() { return selection; },
		get dragging() { return !!drag; },
		canUndo: history.canUndo,
		canRedo: history.canRedo,
		undo() { if (history.canUndo()) restore(history.undo(snapshot())); },
		redo() { if (history.canRedo()) restore(history.redo(snapshot())); },
		open: replace,
		blank(width: number, height: number, transparent: boolean) {
			const blank = surface(width, height);
			if (!transparent) {
				blank.fillStyle = '#fff';
				blank.fillRect(0, 0, width, height);
			}
			replace(blank.canvas, 'Haint');
		},
		resize(width: number, height: number) { replace(resize(canvas, width, height)); },
		selectAll() { selection = { x: 0, y: 0, width: canvas.width, height: canvas.height }; },
		deselect() { selection = null; },
		copy() { return selection && extract(canvas, selection); },
		crop() { if (selection) replace(extract(canvas, selection)); },
		clear() {
			if (!selection) return;
			record();
			ctx.clearRect(selection.x, selection.y, selection.width, selection.height);
			selection = null;
		},
		paste(image: HTMLCanvasElement) {
			const { x, y } = selection ?? { x: 0, y: 0 };
			const width = Math.max(canvas.width, x + image.width);
			const height = Math.max(canvas.height, y + image.height);
			if (canvas.width !== width || canvas.height !== height) {
				const enlarged = surface(width, height);
				enlarged.drawImage(canvas, 0, 0);
				replace(enlarged.canvas);
			} else record();
			ctx.drawImage(image, x, y);
			selection = { x, y, width: image.width, height: image.height };
		},
		text(at: Point, value: string, color: string, size: number) {
			if (!value.trim()) return;
			record();
			drawText(ctx, at, value, color, size);
			selection = null;
		},
		mosaic(size: number) { if (selection) filter(image => mosaic(image, size)); },
		enhance() { filter(enhance); },
		removeBackground(at: Point, tolerance: number) {
			const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
			if (!removeBackground(image, at, tolerance)) return;
			record();
			ctx.putImageData(image, 0, 0);
			selection = null;
		},
		begin(tool: DragTool, point: Point, style: Stroke) {
			drag = { tool, start: point, last: point, style, before: tool === 'select' ? null : snapshot(), previousSelection: selection };
			selection = null;
			move(point);
		},
		move,
		finish(point: Point) {
			if (!drag) return;
			move(point);
			if (drag.tool !== 'select') record(drag.before);
			drag = null;
		},
		cancel() {
			if (drag?.before) restore(drag.before);
			else selection = drag?.previousSelection ?? null;
			drag = null;
		}
	};
}
