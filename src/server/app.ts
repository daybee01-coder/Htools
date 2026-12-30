import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import type { AppContext, RouteRequest } from './app-context.ts';
import { createAccessControl } from './auth/access-control.ts';
import { CryptoVault } from './auth/crypto-vault.ts';
import { SessionManager } from './auth/session-manager.ts';
import { ensureStorageDirs, type HtoolsConfig, loadConfig } from './config.ts';
import { DbconnService } from './dbconn/dbconn-service.ts';
import { SqlStore } from './dbconn/sql-store.ts';
import { sendError, sendJson } from './http/response.ts';
import { handleAuthRoutes } from './routes/auth-routes.ts';
import { handleDbconnRoutes } from './routes/dbconn-routes.ts';
import { handleStaticRoutes } from './routes/static-routes.ts';
import { handleSystemRoutes } from './routes/system-routes.ts';
import { handleVsmmRoutes } from './routes/vsmm-routes.ts';
import { handleVsshRoutes } from './routes/vssh-routes.ts';
import { VsmmStore } from './vsmm/vsmm-store.ts';
import { VsshService } from './vssh/vssh-service.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';

export function createHtoolsServer(options: { config?: HtoolsConfig; configPath?: string } = {}) {
	const config = options.config ?? loadConfig(options.configPath);
	if (!config.sqlDir) {
		config.sqlDir = join(config.blobDir, 'sql');
	}
	ensureStorageDirs(config);

	const vault = new CryptoVault(config.vaultDir);
	const sessions = new SessionManager(config.sessionTtlHours);
	const vsmm = new VsmmStore(config.vsmmDir);
	const sqlStore = new SqlStore(config.sqlDir);
	const vssh = new VsshService(vault);
	const dbconn = new DbconnService(vault, config.dbDefaultMaxRows);
	const access = createAccessControl({ config, vault, sessions });
	const app: AppContext = { config, vault, sessions, access, vsmm, sqlStore, vssh, dbconn };

	const useTls = Boolean(config.tlsCert && config.tlsKey && existsSync(config.tlsCert) && existsSync(config.tlsKey));
	const requestHandler = async (req: IncomingMessage, res: ServerResponse) => {
		let url: URL;
		try {
			url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		} catch {
			sendJson(res, 400, { error: '잘못된 URL 요청입니다.' });
			return;
		}

		const pathname = url.pathname;

		try {
			const request: RouteRequest = { app, req, res, url, pathname };
			if (await handleSystemRoutes(request)) return;
			if (await handleAuthRoutes(request)) return;
			if (pathname.startsWith('/api/vsmm/')) return await handleVsmmRoutes(request);
			if (pathname.startsWith('/api/vssh/')) return await handleVsshRoutes(request);
			if (pathname.startsWith('/api/dbconn/')) return await handleDbconnRoutes(request);
			if (handleStaticRoutes(request)) return;

			sendJson(res, 404, { error: '요청한 리소스를 찾을 수 없습니다.' });
		} catch (error) {
			sendError(res, error);
		}
	};

	const server = useTls
		? createHttpsServer({ cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey) }, requestHandler)
		: createServer(requestHandler);

	// ── WebSocket: Interactive SSH PTY ────────────────────────────────────
	const wss = new WebSocketServer({ noServer: true });
	server.on('upgrade', (req, socket, head) => {
		let url: URL;
		try {
			url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		} catch {
			socket.destroy();
			return;
		}
		if (url.pathname !== '/ws/ssh') {
			socket.destroy();
			return;
		}
		const { session } = access.resolveSessionOrCloudflare(req, null);
		if (!session) {
			socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
			socket.destroy();
			return;
		}
		const sessionId = url.searchParams.get('sessionId') || '';
		const password = url.searchParams.get('password') || undefined;
		const terminalId = url.searchParams.get('terminalId') || undefined;
		const reconnect = url.searchParams.get('reconnect') === '1';
		wss.handleUpgrade(req, socket, head, ws => {
			vssh.attachTerminalWebSocket(ws, session.key, sessionId, password, { terminalId, reconnect });
		});
	});

	return {
		server,
		wss,
		config,
		vault,
		sessions,
		vsmm,
		sqlStore,
		vssh,
		dbconn,
		start() {
			return new Promise<AddressInfo>((resolveStart, rejectStart) => {
				server.once('error', rejectStart);
				server.listen(config.port, config.host, () => {
					server.off('error', rejectStart);
					resolveStart(server.address() as AddressInfo);
				});
			});
		},
		close() {
			vssh.closeAllTerminals();
			return new Promise<void>(resolveClose => {
				for (const client of wss.clients) {
					try { client.close(); } catch { /* ignore */ }
				}
				wss.close(() => {
					server.close(() => resolveClose());
				});
			});
		}
	};
}
