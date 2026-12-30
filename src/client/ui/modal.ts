import { qs } from '../core/dom.ts';

let modalDragPos: any = null;

// ── Internal Modals (Transparent backdrop, never closes on outside click, draggable) ─
export function applyModalPosition() {
	const dialog = qs('#modal-backdrop .modal-dialog');
	if (!dialog) return;
	if (!modalDragPos) {
		dialog.classList.remove('positioned');
		dialog.style.left = '';
		dialog.style.top = '';
		return;
	}
	dialog.classList.add('positioned');
	const rect = dialog.getBoundingClientRect();
	const w = rect.width || 420;
	const h = rect.height || 240;
	const left = Math.max(8, Math.min(window.innerWidth - Math.min(w, 120), modalDragPos.left));
	const top = Math.max(8, Math.min(window.innerHeight - Math.min(h, 60), modalDragPos.top));
	modalDragPos = { left, top };
	dialog.style.left = `${Math.round(left)}px`;
	dialog.style.top = `${Math.round(top)}px`;
}

export function initModalDragging() {
	const header = qs('#modal-backdrop .modal-header');
	const dialog = qs('#modal-backdrop .modal-dialog');
	if (!header || !dialog) return;
	let pointerId: any = null;
	let offsetX = 0;
	let offsetY = 0;

	header.title = '드래그하여 위치 이동 (더블클릭: 가운데 정렬)';
	header.addEventListener('pointerdown', (e: PointerEvent) => {
		if (e.button !== 0) return;
		if (e.target instanceof Element && e.target.closest('button, input, select, a')) return;
		e.preventDefault();
		const rect = dialog.getBoundingClientRect();
		dialog.classList.add('positioned');
		dialog.style.left = `${Math.round(rect.left)}px`;
		dialog.style.top = `${Math.round(rect.top)}px`;
		modalDragPos = { left: rect.left, top: rect.top };
		offsetX = e.clientX - rect.left;
		offsetY = e.clientY - rect.top;
		pointerId = e.pointerId;
		header.setPointerCapture(pointerId);
	});
	header.addEventListener('pointermove', (e: PointerEvent) => {
		if (pointerId !== e.pointerId) return;
		const rect = dialog.getBoundingClientRect();
		const maxLeft = Math.max(8, window.innerWidth - Math.min(rect.width, 120));
		const maxTop = Math.max(8, window.innerHeight - 48);
		const left = Math.max(8 - Math.max(0, rect.width - 120), Math.min(maxLeft, e.clientX - offsetX));
		const top = Math.max(8, Math.min(maxTop, e.clientY - offsetY));
		modalDragPos = { left, top };
		dialog.style.left = `${Math.round(left)}px`;
		dialog.style.top = `${Math.round(top)}px`;
	});
	const endDrag = (e: any) => {
		if (pointerId !== e.pointerId) return;
		pointerId = null;
		if (header.hasPointerCapture(e.pointerId)) header.releasePointerCapture(e.pointerId);
	};
	header.addEventListener('pointerup', endDrag);
	header.addEventListener('pointercancel', endDrag);
	header.addEventListener('dblclick', (e: MouseEvent) => {
		if (e.target instanceof Element && e.target.closest('button')) return;
		modalDragPos = null;
		applyModalPosition();
	});
}

export function openModal(title: string, renderFn: (body: HTMLElement, close: () => void) => void) {
	qs('#modal-title').textContent = title;
	qs('#modal-close').onclick = null;
	const body = qs('#modal-body');
	body.replaceChildren();
	renderFn(body, closeModal);
	qs('#modal-backdrop').hidden = false;
	requestAnimationFrame(applyModalPosition);
}

export function closeModal() {
	qs('#modal-backdrop').hidden = true;
	qs('#modal-body').replaceChildren();
}

export function openConfirmModal({ title, message, confirmLabel = '확인', cancelLabel = '취소', danger = false }: any) {
	return new Promise(resolve => {
		let settled = false;
		const finish = (val: any) => {
			if (settled) return;
			settled = true;
			closeModal();
			resolve(val);
		};
		openModal(title, (body: HTMLElement) => {
			body.innerHTML = `
				<div class="stack-gap">
					<p id="m-confirm-msg" style="margin:0;line-height:1.55"></p>
					<div class="btn-row" style="justify-content:flex-end">
						<button type="button" class="btn" id="m-cancel"></button>
						<button type="button" class="btn ${danger ? 'danger' : 'primary'}" id="m-ok"></button>
					</div>
				</div>`;
			qs('#m-confirm-msg', body).textContent = message;
			qs('#m-cancel', body).textContent = cancelLabel;
			qs('#m-ok', body).textContent = confirmLabel;
			qs('#m-cancel', body).addEventListener('click', () => finish(false));
			qs('#m-ok', body).addEventListener('click', () => finish(true));
			qs('#modal-close').onclick = () => finish(false);
			qs('#m-ok', body).focus();
		});
	});
}

export function openThreeWayModal({ title, message, primaryLabel, secondaryLabel, cancelLabel = '취소' }: any) {
	return new Promise(resolve => {
		let settled = false;
		const finish = (val: any) => {
			if (settled) return;
			settled = true;
			closeModal();
			resolve(val);
		};
		openModal(title, (body: HTMLElement) => {
			body.innerHTML = `
				<div class="stack-gap">
					<p id="m-3way-msg" style="margin:0;line-height:1.55"></p>
					<div class="btn-row" style="justify-content:flex-end">
						<button type="button" class="btn" id="m-cancel"></button>
						<button type="button" class="btn danger" id="m-secondary"></button>
						<button type="button" class="btn primary" id="m-primary"></button>
					</div>
				</div>`;
			qs('#m-3way-msg', body).textContent = message;
			qs('#m-cancel', body).textContent = cancelLabel;
			qs('#m-secondary', body).textContent = secondaryLabel;
			qs('#m-primary', body).textContent = primaryLabel;
			qs('#m-cancel', body).addEventListener('click', () => finish('cancel'));
			qs('#m-secondary', body).addEventListener('click', () => finish('secondary'));
			qs('#m-primary', body).addEventListener('click', () => finish('primary'));
			qs('#modal-close').onclick = () => finish('cancel');
			qs('#m-primary', body).focus();
		});
	});
}

export function openPromptModal({ title, label, value = '', placeholder = '', confirmLabel = '확인' }: any) {
	return new Promise(resolve => {
		let settled = false;
		const finish = (val: any) => {
			if (settled) return;
			settled = true;
			closeModal();
			resolve(val);
		};
		openModal(title, (body: HTMLElement) => {
			body.innerHTML = `
				<form class="stack-gap">
					<label class="field"><span id="m-prompt-label"></span><input id="m-prompt-input" required></label>
					<div class="btn-row" style="justify-content:flex-end">
						<button type="button" class="btn" id="m-cancel">취소</button>
						<button type="submit" class="btn primary" id="m-ok"></button>
					</div>
				</form>`;
			qs('#m-prompt-label', body).textContent = label;
			const input = qs('#m-prompt-input', body);
			input.value = value;
			input.placeholder = placeholder;
			qs('#m-ok', body).textContent = confirmLabel;
			qs('#m-cancel', body).addEventListener('click', () => finish(null));
			qs('#modal-close').onclick = () => finish(null);
			qs('form', body).addEventListener('submit', (e: any) => {
				e.preventDefault();
				finish(input.value.trim());
			});
			setTimeout(() => { input.focus(); input.select(); }, 10);
		});
	});
}
