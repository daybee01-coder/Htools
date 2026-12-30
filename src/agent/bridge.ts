import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BridgeRequest, BridgeState } from './bridge-context.ts';
import { safeTokenEqual, sendJson } from './http.ts';
import { createPersistentLocalPty, type LocalPty } from './local-pty.ts';
import { handleDbRoutes } from './routes/db-routes.ts';
import { handleLocalFsRoutes } from './routes/local-fs-routes.ts';
import { handleSshRoutes } from './routes/ssh-routes.ts';
import { handleWslRoutes } from './routes/wsl-routes.ts';
import { attachRawWebSocket } from './websocket.ts';
import { listLocalTargets } from './wsl-targets.ts';
import { createPersistentSshEntry } from '../shared/ssh/persistent-terminal.ts';
import type { PersistentTerminal } from '../shared/ssh/types.ts';
import type { IncomingMessage } from 'node:http';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function createLocalWslBridge(options: { port?: number; token?: string } = {}) {
	const host = '127.0.0.1';
	const port = options.port ?? 3081;
	const token = options.token || randomBytes(24).toString('hex');

	function verifyToken(req: IncomingMessage, urlObj: URL) {
		const headerToken = req.headers['x-htools-agent-token'];
		const queryToken = urlObj.searchParams.get('token');
		const provided = typeof headerToken === 'string' && headerToken.trim()
			? headerToken.trim()
			: (queryToken || '').trim();
		return safeTokenEqual(provided, token);
	}

	const livePtys: BridgeState['livePtys'] = new Map();
	const liveSshTerminals: BridgeState['liveSshTerminals'] = new Map();
	const sshTickets: BridgeState['sshTickets'] = new Map();
	const sshSessionsById: BridgeState['sshSessionsById'] = new Map();
	const bridge: BridgeState = { livePtys, liveSshTerminals, sshTickets, sshSessionsById };

	const server = createServer(async (req, res) => {
		// Allow remote HTTPS/HTTP Htools pages to reach 127.0.0.1 cleanly (CORS + Chrome PNA)
		const origin = req.headers.origin;
		if (origin) {
			res.setHeader('Access-Control-Allow-Origin', origin);
			res.setHeader('Vary', 'Origin');
		} else {
			res.setHeader('Access-Control-Allow-Origin', '*');
		}
		res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
		res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Htools-Agent-Token');
		res.setHeader('Access-Control-Allow-Private-Network', 'true');

		if (req.method === 'OPTIONS') {
			res.writeHead(204);
			res.end();
			return;
		}

		const urlObj = new URL(req.url || '/', `http://${host}`);
		const pathname = urlObj.pathname;

		try {
			if (req.method === 'GET' && pathname === '/health') {
				sendJson(res, 200, { ok: true, service: 'htools-local-wsl-bridge', platform: process.platform, requiresToken: true });
				return;
			}

			if (!verifyToken(req, urlObj)) {
				sendJson(res, 401, { error: '유효한 로컬 브리지 토큰이 필요합니다.' });
				return;
			}

			if (req.method === 'GET' && pathname === '/api/wsl/distros') {
				sendJson(res, 200, await listLocalTargets());
				return;
			}

			const request: BridgeRequest = { bridge, req, res, urlObj, pathname };
			if (await handleLocalFsRoutes(request)) return;
			if (await handleWslRoutes(request)) return;
			if (await handleSshRoutes(request)) return;
			if (await handleDbRoutes(request)) return;

			sendJson(res, 404, { error: '알 수 없는 로컬 브리지 경로입니다.' });
		} catch (err) {
			sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
		}
	});

	server.on('upgrade', (req, socket, head) => {
		const urlObj = new URL(req.url || '/', `http://${host}`);
		const isWslWs = urlObj.pathname === '/ws/wsl';
		const isSshWs = urlObj.pathname === '/ws/ssh';
		if ((!isWslWs && !isSshWs) || !verifyToken(req, urlObj)) {
			socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
			socket.destroy();
			return;
		}
		const wsKey = req.headers['sec-websocket-key'];
		if (!wsKey || typeof wsKey !== 'string') {
			socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
			socket.destroy();
			return;
		}
		const accept = createHash('sha1').update(`${wsKey}${WS_GUID}`).digest('base64');
		socket.write([
			'HTTP/1.1 101 Switching Protocols',
			'Upgrade: websocket',
			'Connection: Upgrade',
			`Sec-WebSocket-Accept: ${accept}`,
			'\r\n'
		].join('\r\n'));

		if (isSshWs) {
			const rawTid = (urlObj.searchParams.get('terminalId') || '').trim().slice(0, 128);
			const terminalId = rawTid || `ssh-${randomBytes(8).toString('hex')}`;
			const ticketId = (urlObj.searchParams.get('ticketId') || '').trim();
			const forceReconnect = urlObj.searchParams.get('reconnect') === '1';

			if (forceReconnect && liveSshTerminals.has(terminalId)) {
				liveSshTerminals.get(terminalId).destroy();
			}

			let sshEntry: PersistentTerminal | null = null;
			const ws = attachRawWebSocket(socket, head, {
				onText(raw: string) {
					let msg: any;
					try { msg = JSON.parse(raw); } catch { return; }
					if (msg.type === 'input' && typeof msg.data === 'string') {
						sshEntry?.writeInput(msg.data);
					} else if (msg.type === 'resize') {
						sshEntry?.resize(msg.cols, msg.rows);
					} else if (msg.type === 'close') {
						sshEntry?.destroy();
					}
				},
				onClose() {
					if (sshEntry) {
						if (rawTid) {
							sshEntry.detachClient(ws);
						} else {
							sshEntry.destroy();
						}
					}
				}
			});

			const existing = liveSshTerminals.get(terminalId);
			if (existing && !existing.closed) {
				sshEntry = existing;
				sshEntry.attachClient(ws);
				return;
			}

			const ticket = sshTickets.get(ticketId);
			if (!ticket?.session) {
				ws.sendJson({ type: 'status', state: 'error', message: '로컬 브리지 SSH 연결 티켓이 만료되었거나 유효하지 않습니다.' });
				ws.close();
				return;
			}
			sshTickets.delete(ticketId);
			sshEntry = createPersistentSshEntry(terminalId, ticket.session, () => {
				liveSshTerminals.delete(terminalId);
			});
			liveSshTerminals.set(terminalId, sshEntry);
			sshEntry.attachClient(ws);
			return;
		}

		const target = urlObj.searchParams.get('target') || 'local';
		const rawTid = (urlObj.searchParams.get('terminalId') || '').trim().slice(0, 128);
		const terminalId = rawTid || `wsl-${randomBytes(8).toString('hex')}`;
		const forceReconnect = urlObj.searchParams.get('reconnect') === '1';

		if (forceReconnect && livePtys.has(terminalId)) {
			livePtys.get(terminalId).cleanup();
		}

		let ptyEntry: LocalPty | null = null;
		const ws = attachRawWebSocket(socket, head, {
			onText(raw: string) {
				let msg: any;
				try { msg = JSON.parse(raw); } catch { return; }
				if (msg.type === 'input' && typeof msg.data === 'string') {
					ptyEntry?.writeInput(msg.data);
				} else if (msg.type === 'resize') {
					ptyEntry?.resize(msg.cols, msg.rows);
				} else if (msg.type === 'close') {
					ptyEntry?.cleanup();
				}
			},
			onClose() {
				if (ptyEntry) {
					if (rawTid) {
						ptyEntry.detachWs(ws);
					} else {
						ptyEntry.cleanup();
					}
				}
			}
		});

		try {
			const existing = livePtys.get(terminalId);
			if (existing && !existing.closed && existing.target === target) {
				ptyEntry = existing;
				ptyEntry.attachWs(ws);
			} else {
				ptyEntry = createPersistentLocalPty(terminalId, target, () => {
					livePtys.delete(terminalId);
				});
				livePtys.set(terminalId, ptyEntry);
				ptyEntry.attachWs(ws);
			}
		} catch (err) {
			ws.sendJson({ type: 'status', state: 'error', message: err instanceof Error ? err.message : String(err) });
			ws.close();
		}
	});

	return {
		token,
		async start() {
			await new Promise<void>((resolveStart, rejectStart) => {
				server.once('error', rejectStart);
				server.listen(port, host, () => {
					server.off('error', rejectStart);
					resolveStart();
				});
			});
			const addr = server.address() as AddressInfo;
			return { host, port: addr.port, url: `http://${host}:${addr.port}`, token };
		},
		async close() {
			for (const p of [...livePtys.values()]) {
				try { p.cleanup(); } catch { /* ignore */ }
			}
			livePtys.clear();
			for (const s of [...liveSshTerminals.values()]) {
				try { s.destroy(); } catch { /* ignore */ }
			}
			liveSshTerminals.clear();
			sshTickets.clear();
			sshSessionsById.clear();
			await new Promise<void>(r => server.close(() => r()));
		}
	};
}
