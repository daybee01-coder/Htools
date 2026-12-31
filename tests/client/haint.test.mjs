import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSize } from '../../src/client/haint/canvas.ts';
import { createHistory } from '../../src/client/haint/history.ts';
import { enhance, mosaic, rectangle, removeBackground } from '../../src/client/haint/pixels.ts';

function pixels(width, ...values) {
	return { width, height: values.length / width, data: new Uint8ClampedArray(values.flatMap(v => [v, v, v, 255])) };
}

test('[H1-1] 역방향 드래그도 좌상단부터 선택하고 잘못된 캔버스 크기를 거부한다', () => {
	assert.deepEqual(rectangle({ x: 12, y: 6 }, { x: 2, y: 9 }), { x: 2, y: 6, width: 10, height: 3 });
	checkSize(4096, 4096);
	for (const args of [[1, NaN], [0, 10], [10, -1], [2.5, 1], [16385, 1], [4096, 4097]]) {
		assert.throws(() => checkSize(...args));
	}
});

test('[H1-1] 모자이크는 블록 경계에서 잘린 부분과 투명도를 반영한다', () => {
	const image = pixels(3, 0, 80, 120, 40, 240, 160);
	image.data[19] = 0;
	mosaic(image, 2);
	assert.deepEqual([...image.data.slice(0, 12)], [40, 40, 40, 191, 40, 40, 40, 191, 140, 140, 140, 255]);
	assert.deepEqual(image.data.slice(0, 12), image.data.slice(12));
});

test('[H1-1] 보정은 경계의 대비를 높이고 투명도는 유지한다', () => {
	const image = pixels(3, 85, 170, 170);
	image.data[11] = 0;
	enhance(image);
	assert.ok(image.data[0] < 85 && image.data[4] > 170);
	assert.equal(image.data[11], 0);
});

test('[H1-1] 배경 제거는 색상 오차 이내로 이어진 부분만 투명하게 만든다', () => {
	const image = pixels(3, 20, 0, 200, 0, 195, 180, 10, 0, 200);
	assert.equal(removeBackground(image, { x: 2, y: 0 }, 10), true);
	assert.deepEqual([...image.data.filter((_, i) => i % 4 === 3)], [255, 255, 0, 255, 255, 255, 255, 255, 255]);
	assert.equal(removeBackground(image, { x: 2, y: 0 }, 10), false);
	removeBackground(image, { x: 1, y: 0 }, 10);
	assert.deepEqual([...image.data.filter((_, i) => i % 4 === 3)], [255, 0, 0, 255, 255, 255, 255, 255, 255]);
});

test('[H1-1] 이력은 메모리 한도에 맞춰 오래된 편집을 비우고 새 편집 시 다시 실행을 비운다', () => {
	const history = createHistory(8);
	const frames = [1, 2, 3, 4].map(v => ({ pixels: pixels(1, v) }));
	frames.slice(0, 3).forEach(history.record);
	assert.equal(history.undo(frames[3]), frames[2]);
	assert.equal(history.undo(frames[2]), frames[1]);
	assert.equal(history.canUndo(), false);
	assert.equal(history.redo(frames[1]), frames[2]);
	history.record(frames[2]);
	assert.equal(history.canRedo(), false);
});
