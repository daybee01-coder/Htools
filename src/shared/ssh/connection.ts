import { readFileSync } from 'node:fs';
import type { ConnectConfig } from 'ssh2';
import type { SshSession } from './types.ts';

export function buildSshConnectConfig(session: SshSession) {
	const cfg: ConnectConfig = {
		host: session.hostName,
		port: Number(session.portNumber) || 22,
		username: session.userName,
		readyTimeout: 20_000,
		keepaliveInterval: 15_000
	};
	if (session.authMethod === 'openssh-key' || session.authMethod === 'ppk') {
		if (session.privateKey && session.privateKey.trim()) {
			cfg.privateKey = session.privateKey;
		} else if (session.privateKeyPath && session.privateKeyPath.trim()) {
			cfg.privateKey = readFileSync(session.privateKeyPath.trim());
		}
		if (session.passphrase) {
			cfg.passphrase = session.passphrase;
		}
		if (session.password) {
			cfg.password = session.password;
		}
	} else {
		cfg.password = session.password || '';
		cfg.tryKeyboard = true;
	}
	return cfg;
}
