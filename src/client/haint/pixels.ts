export interface Point { x: number; y: number }
export interface Rect extends Point { width: number; height: number }

export function rectangle(a: Point, b: Point): Rect {
	return {
		x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
		width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y)
	};
}

// Average premultiplied colors so transparent pixels don't darken a block.
export function mosaic({ data, width, height }: ImageData, size: number) {
	size = Math.max(2, Math.round(size));
	for (let y = 0; y < height; y += size) {
		for (let x = 0; x < width; x += size) {
			const right = Math.min(x + size, width);
			const bottom = Math.min(y + size, height);
			let red = 0, green = 0, blue = 0, alpha = 0;
			for (let row = y; row < bottom; row++) {
				for (let i = (row * width + x) * 4; i < (row * width + right) * 4; i += 4) {
					const a = data[i + 3];
					red += data[i] * a;
					green += data[i + 1] * a;
					blue += data[i + 2] * a;
					alpha += a;
				}
			}
			if (!alpha) continue;
			const color = [red / alpha, green / alpha, blue / alpha, alpha / ((right - x) * (bottom - y))];
			for (let row = y; row < bottom; row++) {
				for (let i = (row * width + x) * 4; i < (row * width + right) * 4; i += 4) data.set(color, i);
			}
		}
	}
}

// A mild unsharp mask plus contrast. Read neighbors from the original frame.
export function enhance({ data, width, height }: ImageData) {
	const source = data.slice();
	const stride = width * 4;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = y * stride + x * 4;
			if (!source[i + 3]) continue;
			const left = x ? i - 4 : i;
			const right = x < width - 1 ? i + 4 : i;
			const up = y ? i - stride : i;
			const down = y < height - 1 ? i + stride : i;
			for (let c = 0; c < 3; c++) {
				const value = source[i + c];
				const mean = ((source[left + 3] ? source[left + c] : value)
					+ (source[right + 3] ? source[right + c] : value)
					+ (source[up + 3] ? source[up + c] : value)
					+ (source[down + 3] ? source[down + c] : value)) / 4;
				data[i + c] = 128 + (value - 128) * 1.08 + (value - mean) * 0.55;
			}
		}
	}
}

// Mark visited pixels by clearing their alpha as they enter the queue.
export function removeBackground({ data, width, height }: ImageData, point: Point, tolerance: number) {
	const start = point.y * width + point.x;
	if (!data[start * 4 + 3]) return false;
	const red = data[start * 4], green = data[start * 4 + 1], blue = data[start * 4 + 2];
	const queue = new Uint32Array(width * height);
	let end = 0;
	function enqueue(pixel: number) {
		const i = pixel * 4;
		if (!data[i + 3] || Math.abs(data[i] - red) > tolerance
			|| Math.abs(data[i + 1] - green) > tolerance || Math.abs(data[i + 2] - blue) > tolerance) return;
		data.fill(0, i, i + 4);
		queue[end++] = pixel;
	}
	enqueue(start);
	for (let head = 0; head < end; head++) {
		const p = queue[head];
		if (p % width) enqueue(p - 1);
		if (p % width < width - 1) enqueue(p + 1);
		if (p >= width) enqueue(p - width);
		if (p < width * (height - 1)) enqueue(p + width);
	}
	return true;
}
