import { decode, encode } from './canvas.ts';

export async function copyImage(image: HTMLCanvasElement) {
	if (!navigator.clipboard?.write || !window.ClipboardItem) {
		throw new Error('이미지 복사는 HTTPS 또는 localhost에서 지원됩니다.');
	}
	try {
		await navigator.clipboard.write([new ClipboardItem({ 'image/png': encode(image) })]);
	} catch {
		throw new Error('이미지를 복사하지 못했습니다. 클립보드 권한을 확인하세요.');
	}
}

export async function readImage() {
	if (!navigator.clipboard?.read) throw new Error('편집 화면에서 Ctrl+V로 이미지를 붙여넣으세요.');
	const items = await navigator.clipboard.read().catch(() => {
		throw new Error('클립보드 권한을 확인하거나 Ctrl+V로 붙여넣으세요.');
	});
	for (const item of items) {
		const type = item.types.find(type => type.startsWith('image/'));
		if (type) return decode(await item.getType(type));
	}
	throw new Error('클립보드에 이미지가 없습니다.');
}

export async function download(canvas: HTMLCanvasElement, name: string, type: string) {
	const blob = await encode(canvas, type);
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = `${name}.${type === 'image/jpeg' ? 'jpg' : type.slice(6)}`;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 30000);
}
