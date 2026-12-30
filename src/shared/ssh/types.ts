import type { Client, ClientChannel } from 'ssh2';

export interface SshSession {
	id?: string;
	type?: 'session';
	parentId?: string | null;
	sessionType?: 'ssh' | 'wsl';
	wslTarget?: string;
	sessionName?: string;
	hostName: string;
	portNumber: number;
	userName: string;
	authMethod?: string;
	privateKeyPath?: string;
	encoding?: string;
	useLocalBridge?: boolean;
	password?: string;
	privateKey?: string;
	passphrase?: string;
}

/** 터미널 출력을 받는 쪽. WebSocket 구현에 의존하지 않는다. */
export interface TerminalClient {
	sendJson(payload: unknown): void;
	close(): void;
}

export interface PersistentTerminal {
	terminalId: string;
	sessionId: string;
	sessionName: string;
	client: Client;
	stream: ClientChannel | null;
	wsClient: TerminalClient | null;
	scrollback: string[];
	scrollbackBytes: number;
	status: string;
	statusMessage: string;
	hasConnectedOnce: boolean;
	detachedAt: number | null;
	idleTimer: NodeJS.Timeout | null;
	closed: boolean;
	cols: number;
	rows: number;
	pushOutput(chunk: string): void;
	setStatus(state: string, message: string): void;
	writeInput(data: string): void;
	resize(cols: number, rows: number): void;
	attachClient(client: TerminalClient): void;
	detachClient(client: TerminalClient): void;
	destroy(): void;
}
