export type NoteFormat = 'markdown' | 'text';

export interface NoteMetaEntry {
	uid: string;
	parent: string | null;
	order: number;
}

/** `.vsmm-meta.json`의 내용. */
export interface NoteMeta {
	version: number;
	notes: Record<string, NoteMetaEntry>;
	favorites: string[];
}

export interface NoteSort {
	by: string;
	direction: string;
}

export interface NoteTimestamps {
	createdAt: number;
	modifiedAt: number;
}

export interface NoteTreeItem extends NoteTimestamps {
	id: string;
	uid: string;
	name: string;
	format: NoteFormat;
	parent: string | null;
	pinned: boolean;
	hasChildren: boolean;
	children: NoteTreeItem[];
}

/** BlockNote 블록. 종류마다 속성이 달라 느슨하게 둔다. */
export interface NoteBlock {
	id?: string;
	type?: string;
	props?: Record<string, any>;
	content?: any;
	children?: NoteBlock[];
	[key: string]: any;
}

/** [메모 uid, 알림 시각, 알림 id, 완료 여부, 다시 알림 시각] */
export type Reminder = [string, number, string?, boolean?, (number | null)?];
