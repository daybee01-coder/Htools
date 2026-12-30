import { Client as SshClient } from 'ssh2';
import { buildSshConnectConfig } from './connection.ts';
import type { PersistentTerminal, SshSession, TerminalClient } from './types.ts';

export const MAX_SSH_SCROLLBACK_BYTES = 256 * 1024;
export const DETACHED_SSH_TTL_MS = 30 * 60 * 1000;

/**
 * Creates a persistent SSH terminal instance (supports detach/reattach + scrollback replay)
 * decoupled from any specific WebSocket library (`wsClient` only needs `sendJson(obj)` & `close()`).
 */
export function createPersistentSshEntry(terminalId: string, session: SshSession, onDestroy: () => void) {
	const client = new SshClient();
	const entry: PersistentTerminal = {
		terminalId,
		sessionId: session.id || terminalId,
		sessionName: session.sessionName || session.hostName,
		client,
		stream: null,
		wsClient: null,
		scrollback: [],
		scrollbackBytes: 0,
		status: 'connecting',
		statusMessage: `${session.userName}@${session.hostName}:${session.portNumber || 22} 연결 중...`,
		hasConnectedOnce: false,
		detachedAt: null,
		idleTimer: null,
		closed: false,
		cols: 100,
		rows: 30,
		pushOutput(chunkStr: string) {
			if (!chunkStr) return;
			entry.scrollback.push(chunkStr);
			entry.scrollbackBytes += Buffer.byteLength(chunkStr, 'utf8');
			while (entry.scrollbackBytes > MAX_SSH_SCROLLBACK_BYTES && entry.scrollback.length > 1) {
				const dropped = entry.scrollback.shift();
				entry.scrollbackBytes -= Buffer.byteLength(dropped, 'utf8');
			}
			entry.wsClient?.sendJson({ type: 'output', data: chunkStr });
		},
		setStatus(state: string, message: string) {
			entry.status = state;
			entry.statusMessage = message;
			entry.wsClient?.sendJson({ type: 'status', state, message, terminalId: entry.terminalId });
		},
		writeInput(data: string) {
			if (!entry.closed && entry.stream && typeof data === 'string') {
				entry.stream.write(data);
			}
		},
		resize(cols: number, rows: number) {
			const c = Math.max(10, Math.min(400, Number(cols) || 80));
			const r = Math.max(4, Math.min(200, Number(rows) || 24));
			entry.cols = c;
			entry.rows = r;
			if (!entry.closed && entry.stream) {
				entry.stream.setWindow(r, c, 0, 0);
			}
		},
		attachClient(wsClient: TerminalClient) {
			if (entry.idleTimer) {
				clearTimeout(entry.idleTimer);
				entry.idleTimer = null;
			}
			entry.detachedAt = null;
			const prev = entry.wsClient;
			entry.wsClient = wsClient;
			if (prev && prev !== wsClient) {
				try { prev.close(); } catch { /* ignore */ }
			}
			wsClient.sendJson({
				type: 'status',
				state: entry.status,
				message: entry.statusMessage,
				terminalId: entry.terminalId,
				reattached: entry.hasConnectedOnce
			});
			if (entry.scrollback.length) {
				wsClient.sendJson({ type: 'output', data: entry.scrollback.join('') });
			}
		},
		detachClient(wsClient: TerminalClient) {
			if (entry.wsClient !== wsClient) return;
			entry.wsClient = null;
			if (entry.closed) return;
			entry.detachedAt = Date.now();
			if (entry.idleTimer) clearTimeout(entry.idleTimer);
			entry.idleTimer = setTimeout(() => entry.destroy(), DETACHED_SSH_TTL_MS);
			entry.idleTimer.unref?.();
		},
		destroy() {
			if (entry.closed) return;
			entry.closed = true;
			if (entry.idleTimer) {
				clearTimeout(entry.idleTimer);
				entry.idleTimer = null;
			}
			onDestroy?.();
			try { entry.stream?.end(); } catch { /* ignore */ }
			try { entry.client.end(); } catch { /* ignore */ }
			const cur = entry.wsClient;
			entry.wsClient = null;
			if (cur) {
				try { cur.close(); } catch { /* ignore */ }
			}
		}
	};

	client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
		finish(prompts.map(() => session.password || ''));
	});

	client.on('ready', () => {
		entry.hasConnectedOnce = true;
		entry.setStatus('connected', `${entry.sessionName} 연결됨`);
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

	return entry;
}
