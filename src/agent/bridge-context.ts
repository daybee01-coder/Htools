import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LocalPty } from './local-pty.ts';
import type { PersistentTerminal, SshSession } from '../shared/ssh/types.ts';

/** 살아 있는 터미널과 SSH 접속정보. 브리지가 실행되는 동안 메모리에만 둔다. */
export interface BridgeState {
	livePtys: Map<string, LocalPty>;
	liveSshTerminals: Map<string, PersistentTerminal>;
	sshTickets: Map<string, { session: SshSession; createdAt: number }>;
	sshSessionsById: Map<string, SshSession>;
}

export interface BridgeRequest {
	bridge: BridgeState;
	req: IncomingMessage;
	res: ServerResponse;
	urlObj: URL;
	pathname: string;
}
