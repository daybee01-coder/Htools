/** 두 칸 사이의 분할선을 만든다. 끌면 node.sizes와 두 칸의 비율을 함께 바꾼다. */
export function createPaneSplitter(node: any, container: HTMLElement, firstSlot: HTMLElement, secondSlot: HTMLElement) {
	const horizontal = node.direction === 'horizontal';
	const splitter = document.createElement('div');
	splitter.className = horizontal ? 'pane-splitter-v' : 'pane-splitter-h';
	splitter.title = '드래그해 분할 영역 크기 조절 (더블클릭 50:50 초기화)';

	const setSizes = (first: number, second: number) => {
		node.sizes = [first, second];
		firstSlot.style.flex = `${first} 1 0`;
		secondSlot.style.flex = `${second} 1 0`;
	};
	const pointerPos = (e: PointerEvent) => (horizontal ? e.clientX : e.clientY);

	let pointerId: number | null = null;
	let startPos = 0;
	let startFirst = node.sizes[0];
	splitter.addEventListener('pointerdown', e => {
		if (e.button !== 0) return;
		e.preventDefault();
		pointerId = e.pointerId;
		startPos = pointerPos(e);
		startFirst = node.sizes[0];
		splitter.classList.add('dragging');
		splitter.setPointerCapture(pointerId);
	});
	splitter.addEventListener('pointermove', e => {
		if (pointerId !== e.pointerId) return;
		const rect = container.getBoundingClientRect();
		const total = Math.max(1, horizontal ? rect.width : rect.height);
		const deltaPct = ((pointerPos(e) - startPos) / total) * 100;
		const nextFirst = Math.max(15, Math.min(85, startFirst + deltaPct));
		setSizes(nextFirst, 100 - nextFirst);
	});
	const endDrag = (e: PointerEvent) => {
		if (pointerId !== e.pointerId) return;
		pointerId = null;
		splitter.classList.remove('dragging');
		if (splitter.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
	};
	splitter.addEventListener('pointerup', endDrag);
	splitter.addEventListener('pointercancel', endDrag);
	splitter.addEventListener('dblclick', () => setSizes(50, 50));
	return splitter;
}
