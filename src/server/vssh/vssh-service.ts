import { randomUUID } from 'node:crypto';
import { Client as SshClient } from 'ssh2';
import { buildSshConnectConfig } from '../../shared/ssh/connection.ts';
import {
	sftpDeleteWithSession,
	sftpListWithSession,
	sftpMkdirWithSession,
	sftpReadBufferWithSession,
	sftpRenameWithSession,
	sftpWriteBufferWithSession
} from '../../shared/ssh/sftp.ts';
import type { CryptoVault } from '../auth/crypto-vault.ts';
import type { WebSocket } from 'ws';

const STORE_NAME = 'vssh-sessions';
const MAX_SCROLLBACK_BYTES = 256 * 1024;
const DETACHED_SESSION_TTL_MS = 30 * 60 * 1000;

/** 폴더와 세션을 함께 담는 노드. type으로 구분한다. */
type VsshNode = any;

interface VsshStore {
	version: number;
	nodes: VsshNode[];
}

function defaultStore(): VsshStore {
	return { version: 1, nodes: [] };
}

function sanitizeSessionForList(node: any) {
	return {
		type: 'session',
		id: node.id,
		parentId: node.parentId ?? null,
		sessionType: node.sessionType === 'wsl' ? 'wsl' : 'ssh',
		wslTarget: node.wslTarget || '',
		sessionName: node.sessionName,
		hostName: node.hostName,
		portNumber: node.portNumber,
		userName: node.userName,
		authMethod: node.authMethod || 'password',
		privateKeyPath: node.privateKeyPath || '',
		encoding: node.encoding || 'UTF-8',
		useLocalBridge: node.useLocalBridge === true,
		hasPassword: Boolean(node.password),
		hasPrivateKey: Boolean(node.privateKey),
		hasPassphrase: Boolean(node.passphrase)
	};
}

/**
 * Encrypted VSsh session store + live SSH PTY WebSocket & SFTP operations.
 * Credentials are stored encrypted on disk via CryptoVault (`vssh-sessions.enc`)
 * and decrypted in memory only using the unlocked session key.
 */
export class VsshService {
	private readonly vault: CryptoVault;
	private readonly liveTerminals: Map<string, any>;

	constructor(vault: CryptoVault) {
		this.vault = vault;
		/** @type {Map<string, any>} */
		this.liveTerminals = new Map();
	}

	listLiveTerminals() {
		const list = [];
		for (const entry of this.liveTerminals.values()) {
			if (entry.closed) continue;
			list.push({
				terminalId: entry.terminalId,
				sessionId: entry.sessionId,
				sessionName: entry.sessionName,
				status: entry.status,
				attached: Boolean(entry.ws && entry.ws.readyState === 1),
				detachedAt: entry.detachedAt
			});
		}
		return list;
	}

	closeTerminal(terminalId: string) {
		const entry = this.liveTerminals.get(terminalId);
		if (!entry) return false;
		entry.destroy();
		return true;
	}

	closeAllTerminals() {
		for (const entry of [...this.liveTerminals.values()]) {
			entry.destroy();
		}
		this.liveTerminals.clear();
	}

	readStore(key: Buffer): VsshStore {
		const data = this.vault.readEncrypted(STORE_NAME, key, defaultStore);
		if (!data || !Array.isArray(data.nodes)) {
			return defaultStore();
		}
		return data;
	}

	writeStore(key: Buffer, store: VsshStore) {
		this.vault.writeEncrypted(STORE_NAME, store, key);
	}

	listTree(key: Buffer) {
		const store = this.readStore(key);
		const folders = store.nodes
			.filter((n: any) => n.type === 'folder')
			.map((n: any) => ({ type: 'folder', id: n.id, parentId: n.parentId ?? null, name: n.name }))
			.sort((a: any, b: any) => a.name.localeCompare(b.name, 'ko'));
		const sessions = store.nodes
			.filter((n: any) => n.type === 'session')
			.map(sanitizeSessionForList)
			.sort((a: any, b: any) => a.sessionName.localeCompare(b.sessionName, 'ko'));
		return { folders, sessions };
	}

	getSessionDecrypted(key: Buffer, id: string) {
		const store = this.readStore(key);
		const found = store.nodes.find((n: any) => n.type === 'session' && n.id === id);
		if (!found) {
			throw new Error('SSH 세션을 찾을 수 없습니다.');
		}
		return found;
	}

	addFolder(key: Buffer, { name, parentId = null }: { name: string; parentId?: string | null }) {
		const trimmed = typeof name === 'string' ? name.trim() : '';
		if (!trimmed) throw new Error('폴더 이름을 입력하세요.');
		const store = this.readStore(key);
		const node = { type: 'folder', id: randomUUID(), parentId: parentId || null, name: trimmed };
		store.nodes.push(node);
		this.writeStore(key, store);
		return node;
	}

	renameFolder(key: Buffer, id: string, name: string) {
		const trimmed = typeof name === 'string' ? name.trim() : '';
		if (!trimmed) throw new Error('폴더 이름을 입력하세요.');
		const store = this.readStore(key);
		const folder = store.nodes.find((n: any) => n.type === 'folder' && n.id === id);
		if (!folder) throw new Error('폴더를 찾을 수 없습니다.');
		folder.name = trimmed;
		this.writeStore(key, store);
		return folder;
	}

	moveFolder(key: Buffer, id: string, parentId: string | null = null) {
		const targetParentId = parentId || null;
		const store = this.readStore(key);
		const folder = store.nodes.find((n: any) => n.type === 'folder' && n.id === id);
		if (!folder) throw new Error('폴더를 찾을 수 없습니다.');
		if (targetParentId) {
			if (targetParentId === id) {
				throw new Error('폴더를 자기 자신 안으로 이동할 수 없습니다.');
			}
			const targetFolder = store.nodes.find((n: any) => n.type === 'folder' && n.id === targetParentId);
			if (!targetFolder) throw new Error('대상 폴더를 찾을 수 없습니다.');
			// Prevent circular hierarchy
			let cursor = targetFolder;
			const seen = new Set([id]);
			while (cursor) {
				if (seen.has(cursor.id)) {
					throw new Error('상위 폴더를 하위 폴더로 이동할 수 없습니다.');
				}
				seen.add(cursor.id);
				cursor = cursor.parentId ? store.nodes.find((n: any) => n.type === 'folder' && n.id === cursor.parentId) : null;
			}
		}
		folder.parentId = targetParentId;
		this.writeStore(key, store);
		return { type: 'folder', id: folder.id, parentId: folder.parentId, name: folder.name };
	}

	moveSession(key: Buffer, id: string, parentId: string | null = null) {
		const targetParentId = parentId || null;
		const store = this.readStore(key);
		const session = store.nodes.find((n: any) => n.type === 'session' && n.id === id);
		if (!session) throw new Error('세션을 찾을 수 없습니다.');
		if (targetParentId) {
			const targetFolder = store.nodes.find((n: any) => n.type === 'folder' && n.id === targetParentId);
			if (!targetFolder) throw new Error('대상 폴더를 찾을 수 없습니다.');
		}
		session.parentId = targetParentId;
		this.writeStore(key, store);
		return sanitizeSessionForList(session);
	}

	deleteFolder(key: Buffer, id: string) {
		const store = this.readStore(key);
		const ids = new Set([id]);
		let grew = true;
		while (grew) {
			grew = false;
			for (const n of store.nodes) {
				if (n.type === 'folder' && n.parentId && ids.has(n.parentId) && !ids.has(n.id)) {
					ids.add(n.id);
					grew = true;
				}
			}
		}
		store.nodes = store.nodes.filter((n: any) => !ids.has(n.id) && !(n.parentId && ids.has(n.parentId)));
		this.writeStore(key, store);
	}

	saveSession(key: Buffer, input: any, existingId: string | null = null) {
		const sessionType = input.sessionType === 'wsl' ? 'wsl' : 'ssh';
		const sessionName = String(input.sessionName || '').trim();
		if (!sessionName) throw new Error('세션 이름을 입력하세요.');

		const wslTarget = sessionType === 'wsl' ? String(input.wslTarget || input.hostName || '').trim() : '';
		let hostName = String(input.hostName || '').trim();
		let userName = String(input.userName || '').trim();
		let portNumber = Number.parseInt(String(input.portNumber ?? 22), 10);

		if (sessionType === 'wsl') {
			if (!wslTarget) throw new Error('WSL 배포판 이름을 입력하세요.');
			hostName = wslTarget;
			userName = 'WSL';
			portNumber = 0;
		} else {
			if (!hostName) throw new Error('호스트를 입력하세요.');
			if (!userName) throw new Error('사용자명을 입력하세요.');
			if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
				throw new Error('포트는 1~65535 사이여야 합니다.');
			}
		}
		const authMethod = input.authMethod === 'openssh-key' || input.authMethod === 'ppk' ? input.authMethod : 'password';

		const store = this.readStore(key);
		if (existingId) {
			const idx = store.nodes.findIndex((n: any) => n.type === 'session' && n.id === existingId);
			if (idx === -1) throw new Error('세션을 찾을 수 없습니다.');
			const prev = store.nodes[idx];
			const updated = {
				...prev,
				parentId: input.parentId !== undefined ? (input.parentId || null) : prev.parentId,
				sessionType,
				wslTarget,
				sessionName,
				hostName,
				portNumber,
				userName,
				authMethod,
				privateKeyPath: typeof input.privateKeyPath === 'string' ? input.privateKeyPath.trim() : prev.privateKeyPath,
				encoding: typeof input.encoding === 'string' && input.encoding ? input.encoding : (prev.encoding || 'UTF-8'),
				useLocalBridge: sessionType === 'wsl' ? true : input.useLocalBridge === true,
				password: input.clearPassword ? '' : (typeof input.password === 'string' && input.password.length > 0 ? input.password : prev.password),
				privateKey: input.clearPrivateKey ? '' : (typeof input.privateKey === 'string' && input.privateKey.length > 0 ? input.privateKey : prev.privateKey),
				passphrase: input.clearPassphrase ? '' : (typeof input.passphrase === 'string' && input.passphrase.length > 0 ? input.passphrase : prev.passphrase)
			};
			store.nodes[idx] = updated;
			this.writeStore(key, store);
			return sanitizeSessionForList(updated);
		}

		const node = {
			type: 'session',
			id: randomUUID(),
			parentId: input.parentId || null,
			sessionType,
			wslTarget,
			sessionName,
			hostName,
			portNumber,
			userName,
			authMethod,
			privateKeyPath: typeof input.privateKeyPath === 'string' ? input.privateKeyPath.trim() : '',
			encoding: typeof input.encoding === 'string' && input.encoding ? input.encoding : 'UTF-8',
			useLocalBridge: sessionType === 'wsl' ? true : input.useLocalBridge === true,
			password: typeof input.password === 'string' ? input.password : '',
			privateKey: typeof input.privateKey === 'string' ? input.privateKey : '',
			passphrase: typeof input.passphrase === 'string' ? input.passphrase : ''
		};
		store.nodes.push(node);
		this.writeStore(key, store);
		return sanitizeSessionForList(node);
	}

	deleteSession(key: Buffer, id: string) {
		const store = this.readStore(key);
		store.nodes = store.nodes.filter((n: any) => n.id !== id);
		this.writeStore(key, store);
	}

	/**
	 * Opens or reattaches to an interactive SSH shell bridged over WebSocket.
	 * When `terminalId` is supplied, the underlying SSH connection & PTY remain alive across
	 * browser refreshes or accidental navigation (up to DETACHED_SESSION_TTL_MS) and replay
	 * buffered scrollback upon reattach. Explicit `{ type: 'close' }` or `closeTerminal()`
	 * terminates the SSH session immediately.
	 */
	attachTerminalWebSocket(ws: WebSocket, key: Buffer, sessionId: string, overridePassword: string, options: { terminalId?: string; reconnect?: boolean } = {}) {
		const terminalId = (typeof options.terminalId === 'string' && options.terminalId.trim())
			? options.terminalId.trim().slice(0, 128)
			: randomUUID();
		const forceReconnect = Boolean(options.reconnect);

		if (forceReconnect && this.liveTerminals.has(terminalId)) {
			this.liveTerminals.get(terminalId).destroy();
		}

		const attachSocketToEntry = (entry: any, socket: WebSocket) => {
			if (entry.idleTimer) {
				clearTimeout(entry.idleTimer);
				entry.idleTimer = null;
			}
			entry.detachedAt = null;
			const prevWs = entry.ws;
			entry.ws = socket;
			if (prevWs && prevWs !== socket && prevWs.readyState <= 1) {
				try { prevWs.close(1000, 'reattached'); } catch { /* ignore */ }
			}

			const sendToSocket = (payload: any) => {
				if (socket.readyState === 1) {
					socket.send(JSON.stringify(payload));
				}
			};

			sendToSocket({
				type: 'status',
				state: entry.status,
				message: entry.statusMessage,
				terminalId: entry.terminalId,
				reattached: entry.hasConnectedOnce
			});
			if (entry.scrollback.length) {
				sendToSocket({ type: 'output', data: entry.scrollback.join('') });
			}

			socket.on('message', (raw: Buffer) => {
				let msg;
				try {
					msg = JSON.parse(raw.toString('utf8'));
				} catch {
					return;
				}
				if (msg.type === 'input' && typeof msg.data === 'string' && entry.stream) {
					entry.stream.write(msg.data);
				} else if (msg.type === 'resize') {
					const cols = Math.max(10, Math.min(400, Number(msg.cols) || 80));
					const rows = Math.max(4, Math.min(200, Number(msg.rows) || 24));
					entry.cols = cols;
					entry.rows = rows;
					if (entry.stream) {
						entry.stream.setWindow(rows, cols, 0, 0);
					}
				} else if (msg.type === 'close') {
					entry.destroy();
				}
			});

			const handleDetach = () => {
				if (entry.ws !== socket) return;
				entry.ws = null;
				if (entry.closed) return;
				entry.detachedAt = Date.now();
				if (entry.idleTimer) clearTimeout(entry.idleTimer);
				entry.idleTimer = setTimeout(() => {
					entry.destroy();
				}, DETACHED_SESSION_TTL_MS);
				entry.idleTimer.unref?.();
			};

			socket.on('close', handleDetach);
			socket.on('error', handleDetach);
		};

		const existing = this.liveTerminals.get(terminalId);
		if (existing && !existing.closed && existing.sessionId === sessionId) {
			attachSocketToEntry(existing, ws);
			return;
		}

		let session;
		try {
			session = { ...this.getSessionDecrypted(key, sessionId) };
			if (typeof overridePassword === 'string' && overridePassword) {
				session.password = overridePassword;
			}
		} catch (error) {
			ws.send(JSON.stringify({ type: 'status', state: 'error', message: error.message }));
			ws.close();
			return;
		}

		const client = new SshClient();
		const entry = {
			terminalId,
			sessionId,
			sessionName: session.sessionName,
			client,
			stream: null as any,
			ws: null as any,
			scrollback: [] as any[],
			scrollbackBytes: 0,
			status: 'connecting',
			statusMessage: `${session.userName}@${session.hostName}:${session.portNumber} 연결 중...`,
			hasConnectedOnce: false,
			detachedAt: null as any,
			idleTimer: null as any,
			closed: false,
			cols: 100,
			rows: 30,
			pushOutput: (chunkStr: string) => {
				if (!chunkStr) return;
				entry.scrollback.push(chunkStr);
				entry.scrollbackBytes += Buffer.byteLength(chunkStr, 'utf8');
				while (entry.scrollbackBytes > MAX_SCROLLBACK_BYTES && entry.scrollback.length > 1) {
					const dropped = entry.scrollback.shift();
					entry.scrollbackBytes -= Buffer.byteLength(dropped, 'utf8');
				}
				if (entry.ws?.readyState === 1) {
					entry.ws.send(JSON.stringify({ type: 'output', data: chunkStr }));
				}
			},
			setStatus: (state: string, message: string) => {
				entry.status = state;
				entry.statusMessage = message;
				if (entry.ws?.readyState === 1) {
					entry.ws.send(JSON.stringify({ type: 'status', state, message, terminalId: entry.terminalId }));
				}
			},
			destroy: () => {
				if (entry.closed) return;
				entry.closed = true;
				if (entry.idleTimer) {
					clearTimeout(entry.idleTimer);
					entry.idleTimer = null;
				}
				this.liveTerminals.delete(terminalId);
				try { entry.stream?.end(); } catch { /* ignore */ }
				try { entry.client.end(); } catch { /* ignore */ }
				if (entry.ws && entry.ws.readyState <= 1) {
					try { entry.ws.close(); } catch { /* ignore */ }
				}
				entry.ws = null;
			}
		};

		this.liveTerminals.set(terminalId, entry);
		attachSocketToEntry(entry, ws);

		client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
			finish(prompts.map(() => session.password || ''));
		});

		client.on('ready', () => {
			entry.hasConnectedOnce = true;
			entry.setStatus('connected', `${session.sessionName} 연결됨`);
			client.shell({ term: 'xterm-256color', cols: entry.cols, rows: entry.rows }, (err, sh) => {
				if (err) {
					entry.setStatus('error', `셸 시작 실패: ${err.message}`);
					entry.destroy();
					return;
				}
				entry.stream = sh;
				sh.setEncoding('utf8').on('data', entry.pushOutput);
				sh.stderr?.setEncoding('utf8').on('data', entry.pushOutput);
				sh.on('close', () => {
					entry.setStatus('disconnected', '원격 셸이 종료되었습니다.');
					entry.destroy();
				});
			});
		});

		client.on('error', err => {
			entry.setStatus('error', `SSH 오류: ${err.message}`);
			entry.destroy();
		});

		client.on('close', () => {
			if (!entry.closed) {
				entry.setStatus('disconnected', 'SSH 연결이 종료되었습니다.');
				entry.destroy();
			}
		});

		try {
			client.connect(buildSshConnectConfig(session));
		} catch (error) {
			entry.setStatus('error', `연결 초기화 실패: ${error.message}`);
			entry.destroy();
		}
	}

	async sftpList(key: Buffer, sessionId: string, remotePath = '.') {
		return sftpListWithSession(this.getSessionDecrypted(key, sessionId), remotePath);
	}

	async sftpMkdir(key: Buffer, sessionId: string, remotePath: string) {
		return sftpMkdirWithSession(this.getSessionDecrypted(key, sessionId), remotePath);
	}

	async sftpRename(key: Buffer, sessionId: string, oldPath: string, newPath: string) {
		return sftpRenameWithSession(this.getSessionDecrypted(key, sessionId), oldPath, newPath);
	}

	async sftpDelete(key: Buffer, sessionId: string, remotePath: string, isDirectory = false) {
		return sftpDeleteWithSession(this.getSessionDecrypted(key, sessionId), remotePath, isDirectory);
	}

	async sftpReadBuffer(key: Buffer, sessionId: string, remotePath: string, maxBytes = 20 * 1024 * 1024) {
		return sftpReadBufferWithSession(this.getSessionDecrypted(key, sessionId), remotePath, maxBytes);
	}

	async sftpWriteBuffer(key: Buffer, sessionId: string, remotePath: string, buffer: Buffer) {
		return sftpWriteBufferWithSession(this.getSessionDecrypted(key, sessionId), remotePath, buffer);
	}
}
