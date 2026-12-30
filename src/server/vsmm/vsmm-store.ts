import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import {
	blocksToMarkdown,
	markdownToBlocksDocument,
	newPage,
	nextNotificationTime,
	noteContentToPlainText,
	plainTextToBlocksDocument,
	readBlocks,
	reminderText
} from './note-blocks.ts';
import {
	buildTree,
	collectSubtreeIds,
	emptyMeta,
	hasSiblingWithName,
	isDescendant,
	META_FILE_NAME,
	parseMeta,
	reconcileMeta,
	REMINDERS_FILE_NAME,
	serializeMeta,
	sha256
} from './note-meta.ts';
import {
	displayName,
	extractNoteFilePrefix,
	generateFilePrefix,
	generateUid,
	noteFormat,
	noteName,
	noteSuffix,
	PAGE_EXTENSION,
	TEXT_PAGE_EXTENSION,
	validName
} from './note-names.ts';
import type { NoteFormat, NoteMeta, Reminder } from './types.ts';
import type { HttpError } from '../http/request.ts';

const REMINDER_SNOOZE_MS = 60 * 60 * 1000;

/**
 * VSMM Blob Store — stores notes in the configured `blobDir` together with the `.vsmm-meta.json` hierarchy.
 */
export class VsmmStore {
	private readonly rootDir: string;
	private queue: Promise<unknown>;

	constructor(rootDir: string) {
		this.rootDir = rootDir;
		this.queue = Promise.resolve();
	}

	serialize<T>(task: () => Promise<T>): Promise<T> {
		const next = this.queue.then(task, task);
		this.queue = next.then((): undefined => undefined, (): undefined => undefined);
		return next;
	}

	validateNoteId(id: string) {
		if (typeof id !== 'string' || !id || isAbsolute(id)) {
			throw new Error('유효하지 않은 메모 경로입니다.');
		}
		const normalized = id.replace(/\\/g, '/');
		const parts = normalized.split('/');
		if (parts.some(seg => !seg || seg === '.' || seg === '..' || seg.startsWith('.') || /[:]/.test(seg))) {
			throw new Error('메모 폴더 바깥의 경로에는 접근할 수 없습니다.');
		}
		if (!noteSuffix(normalized)) {
			throw new Error('지원하지 않는 메모 확장자입니다.');
		}
		return normalized;
	}

	async ensureRoot() {
		await mkdir(this.rootDir, { recursive: true });
	}

	async resolveNotePath(id: string, mustExist = true) {
		await this.ensureRoot();
		const cleanId = this.validateNoteId(id);
		const target = join(this.rootDir, cleanId);
		const rootReal = await realpath(this.rootDir);
		if (mustExist) {
			const [canonical, info] = await Promise.all([realpath(target), lstat(target)]);
			const rel = relative(rootReal, canonical);
			if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || !info.isFile()) {
				throw new Error('메모에 접근할 수 없습니다.');
			}
			return { cleanId, filePath: canonical, stat: info };
		}
		const rel = relative(this.rootDir, target);
		if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) {
			throw new Error('메모 폴더 바깥에는 저장할 수 없습니다.');
		}
		return { cleanId, filePath: target, stat: null };
	}

	async scanNotes() {
		await this.ensureRoot();
		const found: any[] = [];
		const walk = async (rel: string) => {
			const dir = rel ? join(this.rootDir, rel) : this.rootDir;
			let entries;
			try {
				entries = await readdir(dir, { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of entries) {
				if (entry.name.startsWith('.')) continue;
				const childRel = rel ? `${rel}/${entry.name}` : entry.name;
				if (entry.isDirectory()) {
					await walk(childRel);
				} else if (entry.isFile() && noteSuffix(entry.name)) {
					found.push(childRel);
				}
			}
		};
		await walk('');
		return found;
	}

	async readMetaFile() {
		try {
			const raw = await readFile(join(this.rootDir, META_FILE_NAME), 'utf8');
			return parseMeta(raw);
		} catch {
			return emptyMeta();
		}
	}

	async writeMetaFile(meta: NoteMeta) {
		await this.ensureRoot();
		await writeFile(join(this.rootDir, META_FILE_NAME), serializeMeta(meta), 'utf8');
	}

	async readReminders() {
		try {
			const raw = await readFile(join(this.rootDir, REMINDERS_FILE_NAME), 'utf8');
			return JSON.parse(raw).map(([uid, dueAt, reminderId = 'legacy', completed = false, snoozedUntil = null]: Reminder) => [uid, dueAt, reminderId, completed, snoozedUntil]);
		} catch (error) {
			if (error.code === 'ENOENT') {
				return [];
			}
			throw error;
		}
	}

	async writeReminders(reminders: any) {
		const target = join(this.rootDir, REMINDERS_FILE_NAME);
		const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`;
		try {
			await writeFile(temp, JSON.stringify(reminders) + '\n', 'utf8');
			await rename(temp, target);
		} finally {
			await unlink(temp).catch((): undefined => undefined);
		}
	}

	async getReminders() {
		return this.serialize(async () => {
			const reminders: any[] = [];
			const completedReminders: any[] = [];
			let nextNotificationAt = null;
			for (const reminder of await this.readReminders()) {
				const [uid, dueAt, reminderId, completed] = reminder;
				(completed ? completedReminders : reminders).push([uid, dueAt, reminderId]);
				const time = nextNotificationTime(reminder);
				if (time !== null && (nextNotificationAt === null || time < nextNotificationAt)) {
					nextNotificationAt = time;
				}
			}
			return { reminders, completedReminders, nextNotificationAt, serverTime: Date.now() };
		});
	}

	async setReminder(uid: string, dueAt: number, reminderId = 'legacy') {
		return this.serialize(async () => {
			if (typeof reminderId !== 'string' || !/^(?:legacy|[a-f0-9]{32})$/.test(reminderId)) {
				throw new Error('유효하지 않은 알림 ID입니다.');
			}
			if (dueAt !== null && (!Number.isSafeInteger(dueAt) || Math.abs(dueAt) > 8_640_000_000_000_000)) {
				throw new Error('유효한 날짜와 시간을 선택하세요.');
			}
			const { meta } = await this.syncMetaUnlocked();
			if (!uid || !Object.values(meta.notes).some(entry => entry.uid === uid)) {
				const error: HttpError = new Error('알림을 설정할 메모를 찾을 수 없습니다.');
				error.statusCode = 404;
				throw error;
			}
			const stored = await this.readReminders();
			const matches = ([noteUid, , id]: Reminder) => noteUid === uid && id === reminderId;
			if ((stored.find(matches)?.[1] ?? null) === dueAt) {
				return;
			}
			const reminders = stored.filter((reminder: any) => !matches(reminder));
			if (dueAt !== null) {
				reminders.push([uid, dueAt, reminderId, dueAt <= Date.now()]);
			}
			await this.writeReminders(reminders);
		});
	}

	/** Notifies once more in an hour without changing the scheduled date. */
	async snoozeReminder(uid: string, reminderId = 'legacy') {
		return this.serialize(async () => {
			const reminders = await this.readReminders();
			const index = reminders.findIndex(([noteUid, , id, completed]: Reminder) => noteUid === uid && id === reminderId && completed);
			if (index < 0) {
				const error: HttpError = new Error('다시 알릴 알림을 찾을 수 없습니다.');
				error.statusCode = 404;
				throw error;
			}
			const snoozedUntil = Date.now() + REMINDER_SNOOZE_MS;
			reminders[index][4] = snoozedUntil;
			await this.writeReminders(reminders);
			return snoozedUntil;
		});
	}

	async readReminderText(noteId: string, reminderId: string) {
		try {
			const { filePath } = await this.resolveNotePath(noteId, true);
			return reminderText(readBlocks(await readFile(filePath, 'utf8')), reminderId);
		} catch {
			// The notification is still useful without the note text.
			return '';
		}
	}

	async claimDueReminders() {
		return this.serialize(async () => {
			const reminders = await this.readReminders();
			const now = Date.now();
			const isDue = (reminder: any) => {
				const time = nextNotificationTime(reminder);
				return time !== null && time <= now;
			};
			if (!reminders.some(isDue)) {
				return [];
			}
			const { meta } = await this.syncMetaUnlocked();
			const noteIds = new Map(Object.entries(meta.notes).map(([id, entry]) => [entry.uid, id]));
			const updated = [];
			const notifications = [];
			for (const reminder of reminders) {
				if (!isDue(reminder)) {
					updated.push(reminder);
					continue;
				}
				const [uid, dueAt, reminderId] = reminder;
				const id = noteIds.get(uid);
				if (id) {
					updated.push([uid, dueAt, reminderId, true]);
					notifications.push({ uid, reminderId, dueAt, name: displayName(id), text: await this.readReminderText(id, reminderId) });
				}
			}
			await this.writeReminders(updated);
			return notifications.sort((a, b) => a.dueAt - b.dueAt);
		});
	}

	async collectTimestamps(ids: string[]) {
		const map = new Map();
		await Promise.all(ids.map(async (id: string) => {
			try {
				const info = await lstat(join(this.rootDir, id));
				const modifiedAt = Number.isFinite(info.mtimeMs) ? info.mtimeMs : 0;
				const createdAt = Number.isFinite(info.birthtimeMs) && info.birthtimeMs > 0
					? info.birthtimeMs
					: (Number.isFinite(info.ctimeMs) && info.ctimeMs > 0 ? info.ctimeMs : modifiedAt);
				map.set(id, { createdAt, modifiedAt });
			} catch {
				map.set(id, { createdAt: 0, modifiedAt: 0 });
			}
		}));
		return map;
	}

	async syncMetaUnlocked() {
		const [discovered, stored] = await Promise.all([this.scanNotes(), this.readMetaFile()]);
		const { meta, changed } = reconcileMeta(stored, discovered);
		if (changed) {
			await this.writeMetaFile(meta);
		}
		return { meta, discovered };
	}

	async getTree(sort = { by: 'name', direction: 'asc' }) {
		return this.serialize(async () => {
			const { meta, discovered } = await this.syncMetaUnlocked();
			const timestamps = await this.collectTimestamps(discovered);
			const { notes, favorites } = buildTree(meta, timestamps, sort);
			return { rootDir: this.rootDir, notes, favorites, meta, serverTime: Date.now() };
		});
	}

	async getNote(id: string) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const { cleanId, filePath, stat } = await this.resolveNotePath(id, true);
			const content = await readFile(filePath, 'utf8');
			const format = noteFormat(cleanId);
			const suffix = noteSuffix(cleanId).toLowerCase();
			let markdown = content;
			if (suffix === PAGE_EXTENSION) {
				try {
					markdown = blocksToMarkdown(readBlocks(content));
				} catch {
					markdown = content;
				}
			}
			return {
				id: cleanId,
				uid: meta.notes[cleanId]?.uid ?? '',
				name: displayName(cleanId),
				format,
				extension: suffix,
				content,
				markdown,
				mtimeMs: Math.round(stat.mtimeMs),
				rev: sha256(content)
			};
		});
	}

	async createNote({ name, parentId = null, format = 'markdown', content, explicitId }: { name: string; parentId?: string | null; format?: NoteFormat; content?: string; explicitId?: string }) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const resolvedParent = parentId && meta.notes[parentId] ? parentId : null;
			const targetFormat = format === 'text' ? 'text' : 'markdown';
			let cleanId;
			let targetPath;
			let finalContent;

			if (explicitId) {
				const validated = await this.resolveNotePath(explicitId, false);
				cleanId = validated.cleanId;
				targetPath = validated.filePath;
				await mkdir(dirname(targetPath), { recursive: true });
				finalContent = typeof content === 'string'
					? content
					: (noteFormat(cleanId) === 'text' ? '' : newPage(displayName(cleanId)));
				await writeFile(targetPath, finalContent, 'utf8');
			} else {
				const trimmed = typeof name === 'string' ? name.trim() : '';
				const stem = noteName(trimmed);
				if (!validName(stem)) {
					throw new Error('200자 이내의 유효한 메모 이름을 입력하세요.');
				}
				if (hasSiblingWithName(meta, resolvedParent, stem, targetFormat)) {
					throw new Error(`이름이 "${stem}"인 메모가 이미 있습니다.`);
				}
				const ext = targetFormat === 'text' ? TEXT_PAGE_EXTENSION : PAGE_EXTENSION;
				finalContent = typeof content === 'string'
					? (targetFormat === 'text' ? content : (content.trim().startsWith('{') ? content : markdownToBlocksDocument(content, stem)))
					: (targetFormat === 'text' ? '' : newPage(stem));

				let written = null;
				for (let attempt = 0; attempt < 8; attempt++) {
					const candidateName = `${generateFilePrefix()}${stem}${ext}`;
					const candidatePath = join(this.rootDir, candidateName);
					try {
						await writeFile(candidatePath, finalContent, { flag: 'wx', encoding: 'utf8' });
						written = { cleanId: candidateName, targetPath: candidatePath };
						break;
					} catch (error) {
						if (error?.code !== 'EEXIST') throw error;
					}
				}
				if (!written) {
					throw new Error(`이름이 "${stem}"인 메모를 생성할 수 없습니다.`);
				}
				cleanId = written.cleanId;
				targetPath = written.targetPath;
			}

			let maxOrder = -1;
			for (const entry of Object.values(meta.notes)) {
				if (entry.parent === resolvedParent && entry.order > maxOrder) {
					maxOrder = entry.order;
				}
			}
			const uid = meta.notes[cleanId]?.uid ?? generateUid();
			const nextMeta = {
				version: 1,
				notes: {
					...meta.notes,
					[cleanId]: { uid, parent: resolvedParent, order: maxOrder + 1 }
				},
				favorites: [...meta.favorites]
			};
			await this.writeMetaFile(nextMeta);
			const stat = await lstat(targetPath);
			return {
				id: cleanId,
				uid,
				name: displayName(cleanId),
				format: noteFormat(cleanId),
				content: finalContent,
				mtimeMs: Math.round(stat.mtimeMs),
				rev: sha256(finalContent)
			};
		});
	}

	/**
	 * Saves note content (raw `.vsmm`/`.txt`/`.md`, or markdown).
	 */
	async saveNote({ id, content, markdown, expectedRev, force = true }: { id: string; content?: string; markdown?: string; expectedRev?: string; force?: boolean }) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const { cleanId, filePath } = await this.resolveNotePath(id, false);
			await mkdir(dirname(filePath), { recursive: true });

			let existingContent;
			try {
				existingContent = await readFile(filePath, 'utf8');
			} catch {
				existingContent = undefined;
			}

			if (!force && expectedRev && existingContent !== undefined) {
				const currentRev = sha256(existingContent);
				if (currentRev !== expectedRev) {
					const err: HttpError = new Error('다른 위치에서 메모가 수정되었습니다. 새로 읽어온 뒤 다시 저장하세요.');
					err.statusCode = 409;
					err.currentRev = currentRev;
					throw err;
				}
			}

			const suffix = noteSuffix(cleanId).toLowerCase();
			let nextContent;
			if (typeof content === 'string') {
				nextContent = content;
			} else if (typeof markdown === 'string') {
				nextContent = suffix === PAGE_EXTENSION
					? markdownToBlocksDocument(markdown, displayName(cleanId))
					: markdown;
			} else {
				throw new Error('저장할 메모 내용이 없습니다.');
			}

			await writeFile(filePath, nextContent, 'utf8');

			let updatedMeta = meta;
			if (!meta.notes[cleanId]) {
				const discovered = await this.scanNotes();
				updatedMeta = reconcileMeta(meta, discovered).meta;
				await this.writeMetaFile(updatedMeta);
			}

			const stat = await lstat(filePath);
			return {
				id: cleanId,
				uid: updatedMeta.notes[cleanId]?.uid ?? '',
				name: displayName(cleanId),
				format: noteFormat(cleanId),
				mtimeMs: Math.round(stat.mtimeMs),
				rev: sha256(nextContent)
			};
		});
	}

	async renameOrConvert({ id, newName, format }: { id: string; newName: string; format?: NoteFormat }) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const { cleanId: oldId, filePath: oldPath } = await this.resolveNotePath(id, true);
			const oldSuffix = noteSuffix(oldPath);
			const oldFormat = noteFormat(oldSuffix);

			let finalContent;

			const stem = noteName(typeof newName === 'string' && newName.trim() ? newName.trim() : displayName(oldId));
			if (!validName(stem)) {
				throw new Error('200자 이내의 유효한 메모 이름을 입력하세요.');
			}
			const targetFormat = format === 'text' || format === 'markdown' ? format : oldFormat;
			const parentId = meta.notes[oldId]?.parent ?? null;
			if (hasSiblingWithName(meta, parentId, stem, targetFormat, oldId)) {
				throw new Error(`이름이 "${stem}"인 메모가 이미 있습니다.`);
			}
			const ext = targetFormat === 'text' ? TEXT_PAGE_EXTENSION : (oldFormat === 'markdown' ? oldSuffix : PAGE_EXTENSION);
			const prefix = extractNoteFilePrefix(basename(oldPath)) || generateFilePrefix();
			const targetPath = join(dirname(oldPath), `${prefix}${stem}${ext}`);
			const newId = relative(this.rootDir, targetPath).split(sep).join('/');

			const raw = await readFile(oldPath, 'utf8');
			if (targetFormat !== oldFormat) {
				finalContent = targetFormat === 'text'
					? noteContentToPlainText(raw, oldSuffix)
					: plainTextToBlocksDocument(raw, stem);
				await writeFile(targetPath, finalContent, 'utf8');
				if (oldPath.toLowerCase() !== targetPath.toLowerCase()) {
					await unlink(oldPath).catch((): undefined => undefined);
				}
			} else {
				if (oldPath !== targetPath) {
					await rename(oldPath, targetPath);
				}
				finalContent = raw;
			}

			const nextNotes: Record<string, any> = {};
			for (const [k, v] of Object.entries(meta.notes)) {
				const tk = k === oldId ? newId : k;
				const tp = v.parent === oldId ? newId : v.parent;
				nextNotes[tk] = { ...v, parent: tp };
			}
			const nextMeta = {
				version: 1,
				notes: nextNotes,
				favorites: meta.favorites.map(fav => fav === oldId ? newId : fav)
			};
			await this.writeMetaFile(nextMeta);
			const stat = await lstat(targetPath);
			return {
				oldId,
				id: newId,
				uid: nextMeta.notes[newId]?.uid ?? '',
				name: displayName(newId),
				format: noteFormat(newId),
				mtimeMs: Math.round(stat.mtimeMs),
				rev: sha256(finalContent)
			};
		});
	}

	async moveNotes(ids: string[], targetParent: string | null) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const parent = targetParent && meta.notes[targetParent] ? targetParent : null;
			const nextNotes = { ...meta.notes };
			const moved = [];
			for (const id of ids) {
				const entry = nextNotes[id];
				if (!entry) continue;
				if (parent === id || (parent && isDescendant(meta, parent, id))) continue;
				if (hasSiblingWithName({ ...meta, notes: nextNotes }, parent, displayName(id), noteFormat(id), id)) {
					throw new Error(`이름이 "${displayName(id)}"인 메모가 이미 있습니다.`);
				}
				let maxOrder = -1;
				for (const [otherId, other] of Object.entries(nextNotes)) {
					if (otherId !== id && other.parent === parent && other.order > maxOrder) {
						maxOrder = other.order;
					}
				}
				nextNotes[id] = { ...entry, parent, order: maxOrder + 1 };
				moved.push(id);
			}
			const nextMeta = { version: 1, notes: nextNotes, favorites: [...meta.favorites] };
			await this.writeMetaFile(nextMeta);
			return { moved, meta: nextMeta };
		});
	}

	async setFavorites(ids: string[], pinned: boolean) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			let favs = [...meta.favorites];
			for (const id of ids) {
				if (!meta.notes[id]) continue;
				favs = favs.filter(item => item !== id);
				if (pinned) favs.push(id);
			}
			const nextMeta = { version: 1, notes: { ...meta.notes }, favorites: favs };
			await this.writeMetaFile(nextMeta);
			return { favorites: favs, meta: nextMeta };
		});
	}

	/** Moves a favorite before another one, or to the end when `beforeId` is null. */
	async moveFavorite(id: string, beforeId: string | null = null) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			if (!meta.favorites.includes(id) || (beforeId !== null && !meta.favorites.includes(beforeId))) {
				const error: HttpError = new Error('즐겨찾기에서 메모를 찾을 수 없습니다.');
				error.statusCode = 404;
				throw error;
			}
			if (id === beforeId) {
				return { favorites: meta.favorites };
			}
			const favorites = meta.favorites.filter(item => item !== id);
			favorites.splice(beforeId === null ? favorites.length : favorites.indexOf(beforeId), 0, id);
			await this.writeMetaFile({ version: 1, notes: { ...meta.notes }, favorites });
			return { favorites };
		});
	}

	async duplicateNotes(ids: string[], targetParent: string | null) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const createdIds = [];
			let nextMeta = { version: 1, notes: { ...meta.notes }, favorites: [...meta.favorites] };
			for (const id of ids) {
				if (!meta.notes[id]) continue;
				const { filePath } = await this.resolveNotePath(id, true);
				const content = await readFile(filePath, 'utf8');
				const suffix = noteSuffix(filePath) || PAGE_EXTENSION;
				const format = noteFormat(suffix);
				const parent = targetParent !== undefined ? (targetParent && nextMeta.notes[targetParent] ? targetParent : null) : (meta.notes[id]?.parent ?? null);
				const base = displayName(id);
				let candidate = `${base} 복사본`;
				let n = 2;
				while (hasSiblingWithName(nextMeta, parent, candidate, format)) {
					candidate = `${base} 복사본 ${n++}`;
				}
				const fileName = `${generateFilePrefix()}${candidate}${suffix}`;
				await writeFile(join(this.rootDir, fileName), content, 'utf8');
				let maxOrder = -1;
				for (const entry of Object.values(nextMeta.notes)) {
					if (entry.parent === parent && entry.order > maxOrder) maxOrder = entry.order;
				}
				nextMeta.notes[fileName] = { uid: generateUid(), parent, order: maxOrder + 1 };
				createdIds.push(fileName);
			}
			await this.writeMetaFile(nextMeta);
			return { createdIds, meta: nextMeta };
		});
	}

	async deleteNotes(ids: string[], includeSubtree = true) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const targets = new Set<string>();
			for (const id of ids) {
				if (includeSubtree && meta.notes[id]) {
					for (const sub of collectSubtreeIds(meta, id)) targets.add(sub);
				} else {
					targets.add(id);
				}
			}
			const deleted: string[] = [];
			for (const id of targets) {
				try {
					const { cleanId, filePath } = await this.resolveNotePath(id, true);
					await unlink(filePath);
					deleted.push(cleanId);
				} catch {
					// Already missing
				}
			}
			const nextNotes: Record<string, any> = {};
			for (const [id, entry] of Object.entries(meta.notes)) {
				if (!targets.has(id)) {
					nextNotes[id] = {
						...entry,
						parent: entry.parent && targets.has(entry.parent) ? null : entry.parent
					};
				}
			}
			const nextMeta = {
				version: 1,
				notes: nextNotes,
				favorites: meta.favorites.filter(id => !targets.has(id))
			};
			await this.writeMetaFile(nextMeta);
			return { deleted, meta: nextMeta };
		});
	}
}
