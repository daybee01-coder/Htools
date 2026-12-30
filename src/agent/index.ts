import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalWslBridge } from './bridge.ts';

const AGENT_DIR = join(homedir(), '.vshoon');
const AGENT_CFG_FILE = join(AGENT_DIR, 'htools-agent.json');
const AGENT_PID_FILE = join(AGENT_DIR, 'htools-agent.pid');

function getCurrentScriptPath() {
	if (typeof __filename === 'string' && __filename) return __filename;
	if (typeof import.meta?.url === 'string' && import.meta.url) return fileURLToPath(import.meta.url);
	return resolve(process.argv[1] || 'htools-agent.cjs');
}

function getInstalledScriptPath(currentScript: string) {
	return join(AGENT_DIR, currentScript.endsWith('.cjs') ? 'htools-agent.cjs' : 'htools-agent.mjs');
}

function isRunningAsMain() {
	if (typeof require === 'function' && typeof module === 'object' && require.main === module) {
		return true;
	}
	try {
		return Boolean(process.argv[1] && resolve(process.argv[1]) === resolve(getCurrentScriptPath()));
	} catch {
		return false;
	}
}

function loadOrCreateAgentToken() {
	try {
		if (existsSync(AGENT_CFG_FILE)) {
			const parsed = JSON.parse(readFileSync(AGENT_CFG_FILE, 'utf8'));
			if (typeof parsed.token === 'string' && parsed.token.length >= 24) {
				return parsed.token;
			}
		}
	} catch { /* regenerate */ }
	const token = randomBytes(24).toString('hex');
	mkdirSync(AGENT_DIR, { recursive: true });
	writeFileSync(AGENT_CFG_FILE, JSON.stringify({ token }, null, '\t') + '\n', { encoding: 'utf8', mode: 0o600 });
	try { chmodSync(AGENT_CFG_FILE, 0o600); } catch { /* Windows ignores chmod */ }
	return token;
}

function readRunningPid() {
	try {
		if (!existsSync(AGENT_PID_FILE)) return null;
		const pid = Number.parseInt(readFileSync(AGENT_PID_FILE, 'utf8').trim(), 10);
		if (!Number.isInteger(pid) || pid <= 0) return null;
		process.kill(pid, 0);
		return pid;
	} catch {
		return null;
	}
}

function stopBackgroundAgent() {
	const pid = readRunningPid();
	if (!pid) {
		try { if (existsSync(AGENT_PID_FILE)) unlinkSync(AGENT_PID_FILE); } catch { /* ignore */ }
		return false;
	}
	try { process.kill(pid, 'SIGTERM'); } catch { /* ignore */ }
	try { if (existsSync(AGENT_PID_FILE)) unlinkSync(AGENT_PID_FILE); } catch { /* ignore */ }
	return true;
}

function startBackgroundAgent(scriptPath: string, port: number, token: string) {
	const existing = readRunningPid();
	if (existing) {
		console.log(`[htools-agent] 이미 백그라운드 실행 중입니다 (PID ${existing})`);
		console.log(`[htools-agent] 주소: http://127.0.0.1:${port}`);
		console.log(`[htools-agent] 토큰: ${token}`);
		return;
	}
	const child = spawn(process.execPath, [scriptPath, '--serve'], {
		detached: true,
		stdio: 'ignore',
		windowsHide: true,
		env: { ...process.env, HTOOLS_AGENT_PORT: String(port), HTOOLS_AGENT_TOKEN: token }
	});
	child.unref();
	mkdirSync(AGENT_DIR, { recursive: true });
	writeFileSync(AGENT_PID_FILE, `${child.pid}\n`, 'utf8');
	console.log(`[htools-agent] 백그라운드에서 실행을 시작했습니다 (PID ${child.pid}) — 이제 cmd 창을 닫아도 연결이 유지됩니다.`);
	console.log(`[htools-agent] 주소: http://127.0.0.1:${port}`);
	console.log(`[htools-agent] 토큰: ${token}`);
	console.log(`[htools-agent] 중지: node ${scriptPath.endsWith('.cjs') ? 'htools-agent.cjs' : 'htools-agent.mjs'} --stop`);
}

// Standalone CLI entry: `node htools-agent.cjs [--start | --stop | --status | --install | --uninstall]`
if (isRunningAsMain()) {
	(async () => {
		const args = new Set(process.argv.slice(2));
		const port = Number(process.env.HTOOLS_AGENT_PORT) || 3081;
		const token = process.env.HTOOLS_AGENT_TOKEN || loadOrCreateAgentToken();
		const currentScript = getCurrentScriptPath();
		const installedScript = getInstalledScriptPath(currentScript);

		if (args.has('--stop')) {
			const stopped = stopBackgroundAgent();
			console.log(stopped ? '[htools-agent] 백그라운드 브리지를 종료했습니다.' : '[htools-agent] 실행 중인 백그라운드 브리지가 없습니다.');
			process.exit(0);
		}

		if (args.has('--status')) {
			const pid = readRunningPid();
			console.log(pid
				? `[htools-agent] 실행 중 (PID ${pid}) · http://127.0.0.1:${port}\n[htools-agent] 토큰: ${token}`
				: '[htools-agent] 중지됨');
			process.exit(0);
		}

		if (args.has('--install')) {
			stopBackgroundAgent();
			mkdirSync(AGENT_DIR, { recursive: true });
			if (resolve(currentScript) !== resolve(installedScript)) {
				copyFileSync(currentScript, installedScript);
			}
			console.log(`[htools-agent] 에이전트를 설치했습니다: ${installedScript}`);
			startBackgroundAgent(installedScript, port, token);
			if (process.platform === 'win32') {
				console.log('[htools-agent] 재부팅 시 자동 실행하려면 Windows 작업 스케줄러에 아래 프로그램을 등록하세요:');
				console.log(`  프로그램: ${process.execPath}`);
				console.log(`  인수:     "${installedScript}" --serve`);
			}
			process.exit(0);
		}

		if (args.has('--uninstall')) {
			stopBackgroundAgent();
			if (existsSync(installedScript)) {
				try { unlinkSync(installedScript); } catch { /* ignore */ }
			}
			console.log('[htools-agent] 백그라운드 에이전트를 중지 및 정리했습니다.');
			console.log('[htools-agent] Windows 작업 스케줄러에 등록한 작업이 있다면 작업 스케줄러에서 삭제하세요.');
			process.exit(0);
		}

		if (args.has('--start') || args.has('-d') || args.has('--daemon')) {
			startBackgroundAgent(currentScript, port, token);
			process.exit(0);
		}

		// Default foreground (`--serve` or plain run)
		mkdirSync(AGENT_DIR, { recursive: true });
		writeFileSync(AGENT_PID_FILE, `${process.pid}\n`, 'utf8');
		const bridge = createLocalWslBridge({ port, token });
		const info = await bridge.start();
		if (!args.has('--serve')) {
			console.log(`[htools-agent] 로컬 브리지(WSL · SSH · DB) 실행 중: ${info.url}`);
			console.log(`[htools-agent] 브리지 토큰 (Htools 설정에 1회 입력): ${info.token}`);
			console.log(`[htools-agent] 팁: 창을 닫아도 유지하려면 node ${currentScript.endsWith('.cjs') ? 'htools-agent.cjs' : 'htools-agent.mjs'} --install`);
		}
		const shutdown = async () => {
			try { if (existsSync(AGENT_PID_FILE)) unlinkSync(AGENT_PID_FILE); } catch { /* ignore */ }
			await bridge.close();
			process.exit(0);
		};
		process.on('SIGINT', shutdown);
		process.on('SIGTERM', shutdown);
	})();
}
