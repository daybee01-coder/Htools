import type { Rect } from './pixels.ts';

export interface Frame {
	pixels: ImageData;
	selection: Rect | null;
	name: string;
	revision: symbol;
}

export function createHistory(maxBytes = 96 * 1024 * 1024) {
	const past: Frame[] = [];
	const future: Frame[] = [];

	function push(stack: Frame[], frame: Frame) {
		stack.push(frame);
		let bytes = 0;
		for (let i = stack.length - 1; i >= 0; i--) {
			bytes += stack[i].pixels.data.byteLength;
			if (bytes > maxBytes && i < stack.length - 1) {
				stack.splice(0, i + 1);
				break;
			}
		}
		if (stack.length > 40) stack.shift();
	}

	return {
		canUndo: () => past.length > 0,
		canRedo: () => future.length > 0,
		record(frame: Frame) {
			push(past, frame);
			future.length = 0;
		},
		undo(current: Frame) {
			if (!past.length) return null;
			push(future, current);
			return past.pop();
		},
		redo(current: Frame) {
			if (!future.length) return null;
			push(past, current);
			return future.pop();
		}
	};
}
