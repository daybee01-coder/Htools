// 화면에서 쓰는 도메인 타입. 종류에 따라 달라지는 속성은 인덱스 시그니처로 허용한다.

/** 탭을 담는 화면 분할 트리. 메모와 SSH 작업 영역이 함께 쓴다. */
export interface PaneNode {
	type: 'pane';
	id: string;
	tabIds: string[];
	activeTabId: string | null;
}

export interface SplitNode {
	type: 'split';
	id: string;
	direction: 'vertical' | 'horizontal';
	sizes: number[];
	children: LayoutNode[];
}

export type LayoutNode = PaneNode | SplitNode;

export interface NoteItem {
	id: string;
	uid: string;
	name: string;
	format: string;
	parent?: string | null;
	pinned?: boolean;
	children?: NoteItem[];
	[key: string]: any;
}

export interface OpenNote {
	id: string;
	name: string;
	content: string;
	rev?: string;
	[key: string]: any;
}

export interface NoteEditorOwner {
	note: OpenNote;
	dirty: boolean;
	editCount: number;
	closed: boolean;
	autoSaveTimer: any;
	savingPromise: Promise<void> | null;
	bn: any;
	textarea: HTMLTextAreaElement | null;
	[key: string]: any;
}

export interface NoteTab extends NoteEditorOwner {
	tabId: string;
	stageEl: HTMLElement;
}

export interface NoteWindow extends NoteEditorOwner {
	winId: string;
	el: HTMLElement;
	minimized: boolean;
	maximized: boolean;
	zIndex: number;
}

export interface InlineNoteEdit {
	action: string;
	id: string;
	name?: string;
	format: string;
	[key: string]: any;
}

export interface SshFolder {
	id: string;
	parentId: string | null;
	name: string;
	[key: string]: any;
}

export interface SshSession {
	id: string;
	parentId?: string | null;
	sessionName: string;
	[key: string]: any;
}

/** SSH 터미널 탭(kind: 'ssh') 또는 원격 파일 편집 탭(kind: 'file'). */
export interface WorkspaceTab {
	tabId: string;
	kind: string;
	title: string;
	[key: string]: any;
}

export interface FileEntry {
	name: string;
	path: string;
	isDirectory: boolean;
	size: number;
	mtime: number;
	[key: string]: any;
}

export interface SqlTab {
	id: string;
	title: string;
	sql: string;
	profileId: string | null;
	[key: string]: any;
}

export interface ResultTab {
	id: string;
	title: string;
	result: any;
	[key: string]: any;
}

export interface MenuItem {
	label?: string;
	[key: string]: any;
}
