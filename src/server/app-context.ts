import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AccessControl } from './auth/access-control.ts';
import type { CryptoVault } from './auth/crypto-vault.ts';
import type { SessionManager } from './auth/session-manager.ts';
import type { HtoolsConfig } from './config.ts';
import type { DbconnService } from './dbconn/dbconn-service.ts';
import type { SqlStore } from './dbconn/sql-store.ts';
import type { VsmmStore } from './vsmm/vsmm-store.ts';
import type { VsshService } from './vssh/vssh-service.ts';

/** 서버가 시작할 때 한 번 만들어 모든 라우트가 함께 쓰는 서비스 모음. */
export interface AppContext {
	config: HtoolsConfig;
	vault: CryptoVault;
	sessions: SessionManager;
	access: AccessControl;
	vsmm: VsmmStore;
	sqlStore: SqlStore;
	vssh: VsshService;
	dbconn: DbconnService;
}

export interface RouteRequest {
	app: AppContext;
	req: IncomingMessage;
	res: ServerResponse;
	url: URL;
	pathname: string;
}
