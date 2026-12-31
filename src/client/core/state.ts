import type { DbObjectRef, DbProfile } from '../../shared/db/types.ts';
import type {
	FileEntry,
	InlineNoteEdit,
	LayoutNode,
	NoteItem,
	NoteTab,
	NoteWindow,
	OpenNote,
	ResultTab,
	SqlTab,
	SshFolder,
	SshSession,
	WorkspaceTab
} from '../types.ts';

// ── State ─────────────────────────────────────────────────────────────────
export const state = {
	layout: { sidebarVisible: true },
	localBridge: {
		url: localStorage.getItem('htools.localBridge.url') || 'http://127.0.0.1:3081',
		token: localStorage.getItem('htools.localBridge.token') || ''
	},
	auth: { initialized: false, unlocked: false, info: null as any },
	vsmm: {
		notes: [] as NoteItem[],
		favorites: [] as NoteItem[],
		noteById: new Map() as Map<string, NoteItem>,
		sort: { by: 'name', direction: 'asc' },
		search: '',
		expanded: new Set() as Set<string>,
		selectedId: null as string | null,
		activeNote: null as OpenNote | null,
		tabs: [] as NoteTab[], // [{ tabId, note, dirty, autoSaveTimer, savingPromise, bn, textarea, stageEl, ... }]
		layout: null as LayoutNode | null, // recursive pane / split tree (same engine as VSsh)
		activePaneId: null as string | null,
		activeTabId: null as string | null,
		draggingTabId: null as string | null,
		rowClickTimer: null as ReturnType<typeof setTimeout> | null,
		converterOpen: false,
		converter: { source: 'md', target: 'html', preserveAscii: false, viewMode: 'code', output: '', previewHtml: '' },
		inlineEdit: null as InlineNoteEdit | null, // { action: 'newNote'|'newChildNote'|'rename', id, name, format }
		clipboard: null as { mode: 'copy' | 'cut'; ids: string[] } | null, // { mode: 'copy'|'cut', ids: [] }
		draggingId: null as string | null,
		draggingFavoriteId: undefined as string | undefined,
		wasBlurred: false,
		checkingExternal: false,
		ignoredRevs: new Map() as Map<string, any>,
		floatingWindows: [] as NoteWindow[], // [{ winId, note, dirty, autoSaveTimer, savingPromise, bn, textarea, el, rect, maximized, minimized, zIndex, ... }]
		windowZCounter: 1
	},
	vssh: {
		folders: [] as SshFolder[],
		sessions: [] as SshSession[],
		search: '',
		selectedSessionId: null as string | null,
		selectedFolderId: null as string | null,
		tabs: [] as WorkspaceTab[], // { tabId, kind: 'ssh'|'file', sessionId, title, ... }
		layout: null as LayoutNode | null, // recursive pane / split tree
		activePaneId: null as string | null,
		activeTabId: null as string | null,
		broadcastTabIds: new Set() as Set<string>, // SSH tabIds with sync/broadcast input enabled
		draggingTabId: null as string | null,
		sftpVisible: false,
		sftpShowHidden: false,
		sftpPathBySession: new Map() as Map<string, string>,
		sftpEntries: [] as FileEntry[],
		sftpSelectedPaths: new Set() as Set<string>,
		sftpLastSelectedPath: null as string | null,
		sftpRenamingPath: null as string | null,
		sftpSort: { by: 'name', direction: 'asc' },
		sftpDraggingPaths: [] as string[],
		localPaneVisible: localStorage.getItem('htools.sftp.localVisible') !== '0',
		localPath: '.',
		localParentPath: null as string | null,
		localIsWindows: false,
		localEntries: [] as FileEntry[],
		localSelectedPaths: new Set() as Set<string>,
		localLastSelectedPath: null as string | null,
		localRenamingPath: null as string | null,
		localSort: { by: 'name', direction: 'asc' },
		localDraggingPaths: [] as string[],
		collapsedFolders: new Set(loadLocalJson('htools.vssh.collapsedFolders', [])) as Set<string>,
		draggingTreeItem: null as any,
		clipboard: null as { mode: 'copy' | 'cut'; session: SshSession } | null // { mode: 'copy'|'cut', session }
	},
	dbconn: {
		folders: [] as string[],
		profiles: [] as DbProfile[],
		search: '',
		selectedFolder: '',
		activeProfileId: null as string | null,
		connectedProfileIds: new Set() as Set<string>,
		sessionRestored: false,
		maxRows: Number(localStorage.getItem('htools.db.maxRows')) || 1000,
		collapsedFolders: new Set(loadLocalJson('htools.db.collapsedFolders', [])) as Set<string>,
		draggingTreeItem: null as any,
		expandedProfiles: new Set() as Set<string>,
		expandedSchemas: new Set() as Set<string>,
		expandedCategories: new Set() as Set<string>,
		expandedTables: new Set() as Set<string>,
		selectedObjects: new Map() as Map<string, DbObjectRef>, // key -> { profileId, schema, name, kind, table?, dropArguments? }
		lastSelectedObjectKey: null as string | null,
		visibleObjectOrder: [] as { key: string; ref: DbObjectRef }[], // [{ key, ref }]
		catalogs: new Map() as Map<string, any>, // profileId -> catalog
		columnsCache: new Map() as Map<string, any[]>, // `${profileId}::${schema}.${table}` -> columns
		sqlTabs: [] as SqlTab[], // { id, title, sql, profileId }
		activeSqlTabId: null as string | null,
		resultTabs: [] as ResultTab[], // { id, title, result, error, pinned, sortCol, sortDir, selectedRows: Set, selectedCell }
		activeResultTabId: null as string | null,
		resultsVisible: true,
		history: loadLocalJson('htools.db.history', []) as any[],
		clipboardProfile: null as any
	}
};

export function loadLocalJson(key: string, fallback: any) {
	try {
		const raw = localStorage.getItem(key);
		return raw ? JSON.parse(raw) : fallback;
	} catch {
		return fallback;
	}
}
