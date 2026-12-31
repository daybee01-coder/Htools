import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { blocksToMarkdown, blocksToPlainText, markdownToBlocksDocument, readBlocks } from '../../src/server/vsmm/note-blocks.ts';
import { convertTemplate } from '../../src/server/vsmm/template-converter.ts';
import { VsmmStore } from '../../src/server/vsmm/vsmm-store.ts';
import { startServer, tempDir } from '../helpers/server.mjs';

const outline = notes => notes.map(note => note.children?.length ? { [note.name]: outline(note.children) } : note.name);
const byOrder = async store => outline((await store.getTree({ by: 'manual', direction: 'asc' })).notes);

async function makeStore(t) {
	const store = new VsmmStore(tempDir());
	const add = (name, parentId = null, options = {}) => store.createNote({ name, parentId, format: 'text', content: `${name} 본문`, ...options });
	return { store, add };
}

test('[N2-2] 다른 메모 아래와 최상위로 옮기면 맨 뒤에 놓인다', async t => {
	const { store, add } = await makeStore(t);
	const [a, b, c] = [await add('가'), await add('나'), await add('다')];
	await add('하위', a.id);
	const { moved, meta } = await store.moveNotes([c.id, b.id], a.id);
	assert.deepEqual(moved, [c.id, b.id]);
	const orders = Object.values(meta.notes).filter(note => note.parent === a.id).map(note => note.order);
	assert.deepEqual([meta.notes[c.id].order, meta.notes[b.id].order], [1, 2]);
	assert.equal(new Set(orders).size, 3);
	const back = await store.moveNotes([c.id], null);
	assert.equal(back.meta.notes[c.id].parent, null);
	assert.ok(back.meta.notes[c.id].order > back.meta.notes[a.id].order);
	assert.equal((await store.getNote(c.id)).content, '다 본문');
});

test('[N2-2] 자기 자신과 하위 메모 아래로는 옮기지 않는다', async t => {
	const { store, add } = await makeStore(t);
	const a = await add('부모');
	const b = await add('자식', a.id);
	const c = await add('손자', b.id);
	for (const target of [a.id, b.id, c.id]) {
		const { moved, meta } = await store.moveNotes([a.id], target);
		assert.deepEqual(moved, []);
		assert.equal(meta.notes[a.id].parent, null);
	}
	assert.deepEqual(await byOrder(store), [{ 부모: [{ 자식: ['손자'] }] }]);
});

test('[N2-2] 옮길 위치에 같은 이름이 있으면 하나도 옮기지 않는다', async t => {
	const { store, add } = await makeStore(t);
	const target = await add('폴더');
	await add('겹침', target.id);
	const [free, clash] = [await add('자유'), await add('겹침')];
	await assert.rejects(store.moveNotes([free.id, clash.id], target.id), /이미 있습니다/);
	const { meta } = await store.getTree();
	assert.deepEqual([meta.notes[free.id].parent, meta.notes[clash.id].parent], [null, null]);
	const markdown = await store.createNote({ name: '겹침', format: 'markdown' });
	assert.deepEqual((await store.moveNotes([markdown.id], target.id)).moved, [markdown.id], '형식이 다르면 같은 이름도 옮긴다');
});

test('[N1-5] 복제한 이름이 겹치면 번호를 붙인다', async t => {
	const { store, add } = await makeStore(t);
	const note = await add('회의');
	for (let i = 0; i < 3; i++) await store.duplicateNotes([note.id]);
	const { notes } = await store.getTree();
	assert.deepEqual(notes.map(item => item.name).sort(), ['회의', '회의 복사본', '회의 복사본 2', '회의 복사본 3']);
	for (const item of notes) assert.equal((await store.getNote(item.id)).content, '회의 본문');
});

test('[N2-1] 이름 안의 숫자를 크기순으로 정렬한다', async t => {
	const { store, add } = await makeStore(t);
	for (const name of ['회의 10', '회의 2', '회의 1', '회의 20']) await add(name);
	const names = async direction => (await store.getTree({ by: 'name', direction })).notes.map(note => note.name);
	assert.deepEqual(await names('asc'), ['회의 1', '회의 2', '회의 10', '회의 20']);
	assert.deepEqual(await names('desc'), ['회의 20', '회의 10', '회의 2', '회의 1']);
});

test('[N8-1] 폴더 밖 경로의 메모 ID를 거부한다', async t => {
	const root = tempDir();
	writeFileSync(join(root, 'secret.txt'), '비밀');
	mkdirSync(join(root, 'notes'));
	const store = new VsmmStore(join(root, 'notes'));
	symlinkSync(join(root, 'secret.txt'), join(root, 'notes', 'link.txt'));
	for (const id of ['../secret.txt', join(root, 'secret.txt'), '..\\secret.txt', 'a/../../secret.txt', '.vsmm-meta.json', 'link.txt', '', null]) {
		await assert.rejects(store.getNote(id), undefined, `읽기 ${id}`);
	}
	for (const id of ['../secret.txt', join(root, 'secret.txt'), '..\\secret.txt']) {
		await assert.rejects(store.saveNote({ id, content: '덮어씀' }), undefined, `저장 ${id}`);
		assert.deepEqual((await store.deleteNotes([id])).deleted, [], `삭제 ${id}`);
	}
	assert.equal(readFileSync(join(root, 'secret.txt'), 'utf8'), '비밀');
});

test('[N8-1] 메타 파일이 깨져도 메모 파일을 잃지 않는다', async t => {
	const { store, add } = await makeStore(t);
	const parent = await add('부모');
	await add('자식', parent.id);
	for (const broken of ['{', '[]', '{"version":1,"notes":null}', '']) {
		writeFileSync(join(store.rootDir, '.vsmm-meta.json'), broken);
		const { notes } = await store.getTree();
		assert.deepEqual(outline(notes).flatMap(item => typeof item === 'string' ? item : [...Object.keys(item), ...Object.values(item)].flat()).sort(), ['부모', '자식'], broken);
	}
	assert.equal(readdirSync(store.rootDir).filter(name => name.endsWith('.txt')).length, 2);
});

test('[N8-1] 동시에 쓰는 요청을 순서대로 처리한다', async t => {
	const { store, add } = await makeStore(t);
	const created = await Promise.all(Array.from({ length: 20 }, (_, index) => add(`메모 ${index}`)));
	const { meta } = await store.getTree();
	assert.deepEqual(created.map(note => meta.notes[note.id].order), created.map((_, index) => index));
	const { id } = created[0];
	await Promise.all(Array.from({ length: 20 }, (_, index) => store.saveNote({ id, content: `저장 ${index}` })));
	assert.equal((await store.getNote(id)).content, '저장 19');
	const clash = await Promise.allSettled([add('같은 이름'), add('같은 이름')]);
	assert.deepEqual(clash.map(result => result.status).sort(), ['fulfilled', 'rejected']);
});

test('[N1-1][N1-3][N1-4][N2-2][N2-3] API로 만들고 이름·형식·위치·즐겨찾기를 바꾸고 지운다', async t => {
	const { api } = await startServer(t);
	const create = async body => (await api('POST', '/api/vsmm/notes', body)).data;
	const parent = await create({ name: '업무', format: 'text' });
	const note = await create({ name: '할 일', format: 'text', content: '첫 줄' });
	const renamed = await api('POST', '/api/vsmm/notes/rename', { id: note.id, newName: '오늘 할 일', format: 'markdown' });
	assert.deepEqual([renamed.status, renamed.data.name, renamed.data.format, renamed.data.uid], [200, '오늘 할 일', 'markdown', note.uid]);
	const { id } = renamed.data;
	assert.match((await api('GET', `/api/vsmm/note?id=${encodeURIComponent(id)}`)).data.markdown, /첫 줄/);
	assert.ok((await api('GET', `/api/vsmm/note?id=${encodeURIComponent(note.id)}`)).status >= 400, '이전 ID는 없어진다');
	assert.deepEqual((await api('POST', '/api/vsmm/notes/move', { ids: [id], targetParent: parent.id })).data.moved, [id]);
	assert.deepEqual((await api('POST', '/api/vsmm/notes/favorite', { ids: [id, parent.id], pinned: true })).data.favorites, [id, parent.id]);
	assert.deepEqual((await api('POST', '/api/vsmm/notes/favorite/move', { id: parent.id, beforeId: id })).data.favorites, [parent.id, id]);
	const removed = await api('POST', '/api/vsmm/notes/delete', { ids: [parent.id] });
	assert.deepEqual(removed.data.deleted.sort(), [parent.id, id].sort());
	const tree = (await api('GET', '/api/vsmm/tree')).data;
	assert.deepEqual([tree.notes, tree.favorites], [[], []]);
});

test('[N6-1][N6-2] API로 알림을 저장·조회·발송하고 미룬다', async t => {
	const { api, instance } = await startServer(t);
	const note = (await api('POST', '/api/vsmm/notes', { name: '약속', format: 'text' })).data;
	const reminderId = 'a'.repeat(32);
	const dueAt = Date.now() + 60_000;
	const save = body => api('PUT', '/api/vsmm/reminders', { uid: note.uid, reminderId, ...body });
	assert.equal((await save({ dueAt })).status, 200);
	const listed = (await api('GET', '/api/vsmm/reminders')).data;
	assert.deepEqual([listed.reminders, listed.nextNotificationAt], [[[note.uid, dueAt, reminderId]], dueAt]);
	assert.deepEqual((await api('POST', '/api/vsmm/reminders/due', {})).data.notifications, []);
	await instance.vsmm.writeReminders([[note.uid, 1000, reminderId, false, null]]);
	const due = (await api('POST', '/api/vsmm/reminders/due', {})).data.notifications;
	assert.deepEqual(due.map(item => [item.uid, item.name, item.dueAt]), [[note.uid, '약속', 1000]]);
	const { snoozedUntil } = (await api('POST', '/api/vsmm/reminders/snooze', { uid: note.uid, reminderId })).data;
	assert.ok(Math.abs(snoozedUntil - Date.now() - 3_600_000) < 5000);
	assert.equal((await api('GET', '/api/vsmm/reminders')).data.nextNotificationAt, snoozedUntil);
	assert.equal((await save({ dueAt: null })).status, 200);
	assert.deepEqual((await api('GET', '/api/vsmm/reminders')).data.completedReminders, []);
	assert.equal((await api('PUT', '/api/vsmm/reminders', { uid: '없음', dueAt, reminderId })).status, 404);
	assert.equal((await save({ dueAt: '내일' })).status, 400);
});

test('[N1-4] 열려 있던 하위 메모를 저장해도 삭제한 메모가 되살아나지 않는다', { todo: '보류한 버그: 삭제한 파일을 다시 만든다' }, async t => {
	const { store, add } = await makeStore(t);
	const parent = await add('부모');
	const child = await add('자식', parent.id);
	await store.deleteNotes([parent.id]);
	await store.saveNote({ id: child.id, content: '늦은 저장' }).catch(() => {});
	assert.deepEqual((await store.getTree()).notes, []);
});

test('[N5-5] 표·목록·코드 블록을 바꿔도 내용이 남는다', () => {
	const markdown = '# 제목\n\n- 하나\n  - 둘\n\n1. 첫째\n2. 둘째\n\n- [x] 끝냄\n\n```js\nconst a = 1;\n```\n\n| 이름 | 값 |\n| --- | --- |\n| 가 | 10 |\n';
	const blocks = readBlocks(markdownToBlocksDocument(markdown, '제목'));
	const again = blocksToMarkdown(blocks);
	const text = blocksToPlainText(blocks);
	for (const word of ['제목', '하나', '둘', '첫째', '둘째', '끝냄', 'const a = 1;', '이름', '값', '가', '10']) {
		assert.ok(again.includes(word), `Markdown에 ${word}가 없음\n${again}`);
		assert.ok(text.includes(word), `텍스트에 ${word}가 없음\n${text}`);
	}
	assert.match(again, /```js\nconst a = 1;\n```/);
	assert.match(again, /\[x\] 끝냄/i);
	assert.equal(blocksToMarkdown(readBlocks(markdownToBlocksDocument(again, '제목'))), again, '다시 바꿔도 같다');
});

test('[N7-1] 표와 중첩 목록, HTML과 JSON을 바꾼다', () => {
	const html = '<h2>제목</h2><ul><li>하나<ul><li>둘</li></ul></li></ul><ol><li>첫째</li></ol><table><tr><th>이름</th><th>값</th></tr><tr><td>가</td><td>1 &lt; 2</td></tr></table><pre><code>a  b</code></pre>';
	const markdown = convertTemplate(html, 'html', 'md');
	assert.match(markdown, /^## 제목/m);
	assert.match(markdown, /^[-*] 하나\n +[-*] 둘/m);
	assert.match(markdown, /^1\. 첫째/m);
	assert.match(markdown, /^\| *이름 *\| *값 *\|\n\| *:?-+/m);
	assert.match(markdown, /```\na {2}b\n```/);
	const text = convertTemplate(html, 'html', 'text');
	for (const word of ['제목', '하나', '둘', '첫째', '이름', '1 < 2', 'a  b']) assert.ok(text.includes(word), `${word}\n${text}`);
	assert.doesNotMatch(text, /<\/?[a-z]/);
	assert.equal(convertTemplate(convertTemplate('안녕\nHi', 'text', 'unicode'), 'unicode', 'text'), '안녕\nHi');
	const encoded = convertTemplate('따옴표 "a"\n줄', 'text', 'json');
	assert.doesNotThrow(() => JSON.parse(encoded));
	assert.equal(convertTemplate(encoded, 'json', 'text'), '따옴표 "a"\n줄');
	assert.match(convertTemplate('**굵게** [링크](https://a.test)', 'md', 'text'), /굵게 링크/);
	assert.equal(convertTemplate('<script>alert(1)</script><p>본문</p>', 'html', 'text').includes('alert'), false);
	assert.equal(convertTemplate(convertTemplate('* 별표 # 기호', 'text', 'md'), 'md', 'text').trim(), '* 별표 # 기호');
});
