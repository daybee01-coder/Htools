import { rectangle, type Point, type Rect } from './pixels.ts';

export type Shape = 'line' | 'rectangle' | 'ellipse';
export interface Stroke {
	color: string;
	width: number;
	fill: boolean;
}

export function checkSize(width: number, height: number) {
	if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 16384) || width * height > 16777216) {
		throw new Error('가로·세로는 각각 1~16,384px, 전체는 1,677만 픽셀 이내로 지정하세요.');
	}
}

export function surface(width: number, height: number) {
	checkSize(width, height);
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d');
	if (!context) throw new Error('캔버스를 만들 수 없습니다.');
	return context;
}

export function extract(canvas: HTMLCanvasElement, area: Rect) {
	const { x, y, width, height } = area;
	const ctx = surface(width, height);
	ctx.drawImage(canvas, x, y, width, height, 0, 0, width, height);
	return ctx.canvas;
}

export function resize(canvas: HTMLCanvasElement, width: number, height: number) {
	const ctx = surface(width, height);
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(canvas, 0, 0, width, height);
	return ctx.canvas;
}

export function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, a: Point, b: Point, style: Stroke) {
	const { x, y, width, height } = rectangle(a, b);
	ctx.save();
	ctx.strokeStyle = ctx.fillStyle = style.color;
	ctx.lineWidth = style.width;
	ctx.lineCap = ctx.lineJoin = 'round';
	ctx.beginPath();
	if (shape === 'line') {
		ctx.moveTo(a.x, a.y);
		ctx.lineTo(b.x, b.y);
	} else if (shape === 'ellipse') {
		ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
	} else {
		ctx.rect(x, y, width, height);
	}
	if (style.fill && shape !== 'line') ctx.fill();
	else ctx.stroke();
	ctx.restore();
}

export function drawText(ctx: CanvasRenderingContext2D, at: Point, text: string, color: string, size: number) {
	ctx.save();
	ctx.fillStyle = color;
	ctx.font = `${size}px sans-serif`;
	ctx.textBaseline = 'top';
	text.split('\n').forEach((line, i) => ctx.fillText(line, at.x, at.y + size * 1.25 * i));
	ctx.restore();
}

export function encode(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
	if (type === 'image/jpeg') {
		const ctx = surface(canvas.width, canvas.height);
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(canvas, 0, 0);
		canvas = ctx.canvas;
	}
	return new Promise((resolve, reject) => {
		canvas.toBlob(blob => {
			if (blob?.type === type) resolve(blob);
			else reject(new Error('이 브라우저에서는 해당 형식으로 저장할 수 없습니다.'));
		}, type, 0.95);
	});
}

function convert(file: File): Promise<Blob> {
	return new Promise((resolve, reject) => {
		const worker = new Worker('/vendor/haint/convert.js', { type: 'module' });
		function finish(result?: Blob) {
			clearTimeout(timeout);
			worker.terminate();
			if (result) resolve(result);
			else reject(new Error('지원하지 않는 형식이거나 손상된 이미지입니다.'));
		}
		const timeout = setTimeout(() => finish(), 30000);
		worker.onmessage = e => finish(e.data);
		worker.onerror = () => finish();
		worker.postMessage(file);
	});
}

export async function decode(file: Blob): Promise<HTMLCanvasElement> {
	const url = URL.createObjectURL(file);
	try {
		const image = new Image();
		image.src = url;
		try {
			await image.decode();
		} catch {
			if (file instanceof File && file.size <= 64 * 1024 * 1024) return decode(await convert(file));
			throw new Error('이미지를 열 수 없습니다. 형식과 파일 크기를 확인하세요.');
		}
		const ctx = surface(image.naturalWidth, image.naturalHeight);
		ctx.drawImage(image, 0, 0);
		return ctx.canvas;
	} finally {
		URL.revokeObjectURL(url);
	}
}
