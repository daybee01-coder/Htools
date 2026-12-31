import { api } from '../core/api.ts';
import type { NoteEditorOwner, OpenNote } from '../types.ts';

export async function saveVsmmNote(
	owner: NoteEditorOwner,
	onSaved: (noteId: string, savedNote: OpenNote, dirty: boolean) => void,
	onSuccess?: (name: string) => void
) {
	if (!owner || owner.closed) return;
	const task = saveInOrder(owner, onSaved, onSuccess);
	owner.savingPromise = task;
	try {
		await task;
	} finally {
		if (owner.savingPromise === task) owner.savingPromise = null;
	}
}

async function saveInOrder(
	owner: NoteEditorOwner,
	onSaved: (noteId: string, savedNote: OpenNote, dirty: boolean) => void,
	onSuccess?: (name: string) => void
) {
	// 앞선 저장이 끝난 뒤에 본문을 읽어, 이전 요청이 새 내용을 덮어쓰지 않게 한다.
	const previous = owner.savingPromise;
	const previousSaved = previous ? await previous.then(() => true, () => false) : false;
	if (owner.closed) return;
	clearTimeout(owner.autoSaveTimer);
	owner.autoSaveTimer = null;
	const note = owner.note;
	if (!note) return;
	if (previousSaved && !owner.dirty) {
		onSuccess?.(note.name);
		return;
	}

	let payload;
	let savedRawContent = note.content;
	if (note.format === 'text') {
		savedRawContent = owner.textarea ? owner.textarea.value : note.content;
		payload = { id: note.id, content: savedRawContent, force: true };
	} else if (owner.bn) {
		savedRawContent = owner.bn.getSerializedContent();
		payload = { id: note.id, content: savedRawContent, force: true };
	} else {
		const markdown = owner.textarea ? owner.textarea.value : (note.markdown ?? note.content);
		payload = { id: note.id, markdown, force: true };
	}

	const { editCount } = owner;
	const saved = await api('/api/vsmm/note', { method: 'PUT', body: payload });
	if (owner.closed) return;
	owner.note = { ...owner.note, rev: saved.rev, mtimeMs: saved.mtimeMs, content: savedRawContent };
	onSaved(note.id, owner.note, owner.editCount !== editCount);
	onSuccess?.(note.name);
}
