import { createHash } from 'node:crypto';
import { compareNoteNames, displayName, generateUid, noteFormat } from './note-names.ts';
import type { NoteMeta, NoteSort, NoteTimestamps, NoteTreeItem } from './types.ts';

export const META_FILE_NAME = '.vsmm-meta.json';
export const REMINDERS_FILE_NAME = '.vsmm-reminders.json';

export function emptyMeta(): NoteMeta {
	return { version: 1, notes: {}, favorites: [] };
}

export function parseMeta(raw: string): NoteMeta {
	if (!raw) return emptyMeta();
	try {
		const parsed = JSON.parse(raw.replace(/^\ufeff/, ''));
		if (!parsed || parsed.version !== 1 || !parsed.notes || typeof parsed.notes !== 'object') {
			return emptyMeta();
		}
		const notes: NoteMeta['notes'] = {};
		for (const [id, entry] of Object.entries<any>(parsed.notes)) {
			if (!id || !entry || typeof entry !== 'object') continue;
			const uid = typeof entry.uid === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(entry.uid) ? entry.uid : '';
			if (!uid) continue;
			const parent = typeof entry.parent === 'string' && entry.parent && entry.parent !== id ? entry.parent : null;
			const order = typeof entry.order === 'number' && Number.isFinite(entry.order) ? entry.order : 0;
			notes[id] = { uid, parent, order };
		}
		const favorites = Array.isArray(parsed.favorites)
			? parsed.favorites.filter((id: string) => typeof id === 'string' && !!id)
			: [];
		return { version: 1, notes, favorites };
	} catch {
		return emptyMeta();
	}
}

export function serializeMeta(meta: NoteMeta) {
	return JSON.stringify(meta, undefined, '\t') + '\n';
}

export function sha256(text: string) {
	return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function reconcileMeta(meta: NoteMeta, discoveredPaths: string[]) {
	const present = new Set(discoveredPaths);
	const oldNotes = meta.notes;
	const nextNotes: NoteMeta['notes'] = {};
	const usedUids = new Set();
	let changed = false;

	const resolveParent = (id: string) => {
		const visited = new Set([id]);
		let current = oldNotes[id]?.parent ?? null;
		while (current) {
			if (visited.has(current)) return null;
			visited.add(current);
			if (present.has(current)) return current;
			current = oldNotes[current]?.parent ?? null;
		}
		return null;
	};

	const sorted = [...present].sort((a, b) => compareNoteNames(displayName(a), displayName(b)) || a.localeCompare(b));
	let nextOrder = 0;
	for (const id of sorted) {
		const existing = oldNotes[id];
		if (existing && existing.parent === null && existing.order >= nextOrder) {
			nextOrder = existing.order + 1;
		}
	}

	const uniqueUid = () => {
		let candidate = generateUid();
		while (usedUids.has(candidate)) candidate = generateUid();
		return candidate;
	};

	for (const id of sorted) {
		const existing = oldNotes[id];
		if (existing) {
			const parent = resolveParent(id);
			let uid = existing.uid;
			if (!uid || usedUids.has(uid)) {
				uid = uniqueUid();
				changed = true;
			}
			usedUids.add(uid);
			if (parent !== existing.parent) changed = true;
			nextNotes[id] = { uid, parent, order: existing.order };
		} else {
			const uid = uniqueUid();
			usedUids.add(uid);
			nextNotes[id] = { uid, parent: null, order: nextOrder++ };
			changed = true;
		}
	}

	if (Object.keys(oldNotes).length !== Object.keys(nextNotes).length) {
		changed = true;
	}

	for (const id of Object.keys(nextNotes)) {
		const seen = new Set([id]);
		let current = nextNotes[id].parent;
		while (current) {
			if (seen.has(current)) {
				nextNotes[id] = { ...nextNotes[id], parent: null };
				changed = true;
				break;
			}
			seen.add(current);
			current = nextNotes[current]?.parent ?? null;
		}
	}

	const seenFav = new Set();
	const nextFavorites = [];
	for (const id of meta.favorites) {
		if (present.has(id) && !seenFav.has(id)) {
			seenFav.add(id);
			nextFavorites.push(id);
		}
	}
	if (nextFavorites.length !== meta.favorites.length || nextFavorites.some((id, idx) => meta.favorites[idx] !== id)) {
		changed = true;
	}

	return { meta: { version: 1, notes: nextNotes, favorites: nextFavorites }, changed };
}

function noteBreadcrumb(meta: NoteMeta, id: string) {
	const parts = [];
	const seen = new Set([id]);
	let current = meta.notes[id]?.parent ?? null;
	while (current && !seen.has(current) && meta.notes[current]) {
		seen.add(current);
		parts.unshift(displayName(current));
		current = meta.notes[current].parent;
	}
	return parts.join(' / ');
}

export function buildTree(meta: NoteMeta, timestamps: Map<string, NoteTimestamps>, sort: NoteSort = { by: 'name', direction: 'asc' }) {
	const pinned = new Set(meta.favorites);
	const childrenByParent = new Map<string | null, string[]>();
	for (const [id, entry] of Object.entries(meta.notes)) {
		const key = entry.parent && meta.notes[entry.parent] ? entry.parent : null;
		const bucket = childrenByParent.get(key) || [];
		bucket.push(id);
		childrenByParent.set(key, bucket);
	}

	const dir = sort.direction === 'desc' ? -1 : 1;
	const compareIds = (a: string, b: string) => {
		let primary = 0;
		if (sort.by === 'created') {
			primary = ((timestamps.get(a)?.createdAt ?? 0) - (timestamps.get(b)?.createdAt ?? 0)) * dir;
		} else if (sort.by === 'modified') {
			primary = ((timestamps.get(a)?.modifiedAt ?? 0) - (timestamps.get(b)?.modifiedAt ?? 0)) * dir;
		} else {
			primary = compareNoteNames(displayName(a), displayName(b)) * dir;
		}
		return primary || compareNoteNames(displayName(a), displayName(b)) || a.localeCompare(b);
	};

	const build = (parentId: string | null, ancestors: Set<string>): NoteTreeItem[] => {
		const ids = [...(childrenByParent.get(parentId) || [])].sort(compareIds);
		return ids.map(id => {
			const entry = meta.notes[id];
			const ts = timestamps.get(id);
			const nextAncestors = new Set(ancestors);
			nextAncestors.add(id);
			const children = ancestors.has(id) ? [] : build(id, nextAncestors);
			return {
				id,
				uid: entry.uid,
				name: displayName(id),
				format: noteFormat(id),
				parent: parentId,
				pinned: pinned.has(id),
				hasChildren: children.length > 0,
				createdAt: ts?.createdAt ?? 0,
				modifiedAt: ts?.modifiedAt ?? 0,
				children
			};
		});
	};

	const notes = build(null, new Set());
	const favorites = [...meta.favorites]
		.filter(id => !!meta.notes[id])
		.map(id => ({
			id,
			uid: meta.notes[id].uid,
			name: displayName(id),
			format: noteFormat(id),
			breadcrumb: noteBreadcrumb(meta, id)
		}));
	return { notes, favorites };
}

export function hasSiblingWithName(meta: NoteMeta, parentId: string | null, name: string, format: string, excludeId?: string) {
	const normalizedParent = parentId && meta.notes[parentId] ? parentId : null;
	const needle = name.trim().toLowerCase();
	for (const [id, entry] of Object.entries(meta.notes)) {
		if (id === excludeId) continue;
		const entryParent = entry.parent && meta.notes[entry.parent] ? entry.parent : null;
		if (entryParent === normalizedParent && noteFormat(id) === format && displayName(id).toLowerCase() === needle) {
			return true;
		}
	}
	return false;
}

export function isDescendant(meta: NoteMeta, candidateId: string, ancestorId: string) {
	const seen = new Set();
	let current = candidateId;
	while (current && !seen.has(current)) {
		if (current === ancestorId) return true;
		seen.add(current);
		current = meta.notes[current]?.parent ?? null;
	}
	return false;
}

export function collectSubtreeIds(meta: NoteMeta, rootId: string) {
	if (!meta.notes[rootId]) return [];
	const out: string[] = [];
	const seen = new Set();
	const visit = (id: string) => {
		if (seen.has(id)) return;
		seen.add(id);
		for (const [childId, entry] of Object.entries(meta.notes)) {
			if (entry.parent === id) visit(childId);
		}
		out.push(id);
	};
	visit(rootId);
	return out;
}
