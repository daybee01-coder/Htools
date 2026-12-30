import { spawn } from 'node:child_process';
import { sanitizeDistroName } from './wsl-targets.ts';
import type { SocketClient } from './websocket.ts';

const MAX_PTY_SCROLLBACK_BYTES = 256 * 1024;
const DETACHED_PTY_TTL_MS = 30 * 60 * 1000;

/**
 * Tiny Python stdlib PTY shim (runs inside WSL on Windows, or directly on Linux/macOS).
 * Reads line-delimited JSON commands from stdin:
 *   {"t":"i","d":"<base64>"} -> writes bytes to PTY master
 *   {"t":"r","c":100,"r":30} -> resizes PTY via TIOCSWINSZ
 * Streams raw PTY output directly to stdout.
 */
const PYTHON_PTY_SHIM = [
	'import base64,fcntl,json,os,pty,select,signal,struct,sys,termios',
	'shell=os.environ.get("SHELL") or "/bin/bash"',
	'if not os.path.exists(shell): shell="/bin/sh"',
	'pid,fd=pty.fork()',
	'if pid==0:',
	' os.environ["TERM"]="xterm-256color"',
	' os.environ.setdefault("COLORTERM","truecolor")',
	' os.execv(shell,[shell,"-l"])',
	'def set_size(cols,rows):',
	' try: fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack("HHHH",max(4,int(rows)),max(10,int(cols)),0,0))',
	' except Exception: pass',
	'set_size(100,30)',
	'in_fd=sys.stdin.fileno()',
	'out_fd=sys.stdout.fileno()',
	'buf=b""',
	'while True:',
	' rlist,_,_=select.select([fd,in_fd],[],[],0.5)',
	' if fd in rlist:',
	'  try: data=os.read(fd,8192)',
	'  except OSError: break',
	'  if not data: break',
	'  os.write(out_fd,data)',
	' if in_fd in rlist:',
	'  chunk=os.read(in_fd,8192)',
	'  if not chunk: break',
	'  buf+=chunk',
	'  while b"\\n" in buf:',
	'   line,buf=buf.split(b"\\n",1)',
	'   try:',
	'    msg=json.loads(line.decode("utf-8"))',
	'    if msg.get("t")=="i": os.write(fd,base64.b64decode(msg.get("d","")))',
	'    elif msg.get("t")=="r": set_size(msg.get("c",100),msg.get("r",30))',
	'   except Exception: pass',
	'try: os.kill(pid,signal.SIGHUP)',
	'except Exception: pass'
].join('\n');

// ── PTY Spawning (Persistent across browser reloads via terminalId) ───────
export type LocalPty = ReturnType<typeof createPersistentLocalPty>;

export function createPersistentLocalPty(terminalId: string, target: string, onDestroy: () => void) {
	let child;
	if (process.platform === 'win32') {
		const distro = sanitizeDistroName(target);
		child = spawn('wsl.exe', ['-d', distro, '--', 'python3', '-u', '-c', PYTHON_PTY_SHIM], {
			windowsHide: true,
			stdio: ['pipe', 'pipe', 'pipe']
		});
	} else {
		child = spawn('python3', ['-u', '-c', PYTHON_PTY_SHIM], {
			stdio: ['pipe', 'pipe', 'pipe'],
			env: { ...process.env, TERM: 'xterm-256color' }
		});
	}

	const entry = {
		terminalId,
		target,
		ws: null as any,
		closed: false,
		status: 'connected',
		statusMessage: `${target === 'local' ? 'Local Shell' : `WSL: ${target}`} 연결됨`,
		scrollback: [] as any[],
		scrollbackBytes: 0,
		idleTimer: null as any,
		hasAttachedOnce: false,
		pushOutput(chunkStr: string) {
			if (!chunkStr) return;
			entry.scrollback.push(chunkStr);
			entry.scrollbackBytes += Buffer.byteLength(chunkStr, 'utf8');
			while (entry.scrollbackBytes > MAX_PTY_SCROLLBACK_BYTES && entry.scrollback.length > 1) {
				const dropped = entry.scrollback.shift();
				entry.scrollbackBytes -= Buffer.byteLength(dropped, 'utf8');
			}
			entry.ws?.sendJson({ type: 'output', data: chunkStr });
		},
		writeInput(data: string) {
			if (entry.closed || !child.stdin?.writable) return;
			const payload = JSON.stringify({ t: 'i', d: Buffer.from(data, 'utf8').toString('base64') });
			child.stdin.write(`${payload}\n`);
		},
		resize(cols: number, rows: any[]) {
			if (entry.closed || !child.stdin?.writable) return;
			const payload = JSON.stringify({ t: 'r', c: Number(cols) || 100, r: Number(rows) || 30 });
			child.stdin.write(`${payload}\n`);
		},
		attachWs(ws: SocketClient) {
			if (entry.idleTimer) {
				clearTimeout(entry.idleTimer);
				entry.idleTimer = null;
			}
			const prevWs = entry.ws;
			entry.ws = ws;
			if (prevWs && prevWs !== ws) {
				try { prevWs.close(); } catch { /* ignore */ }
			}
			const reattached = entry.hasAttachedOnce;
			entry.hasAttachedOnce = true;
			ws.sendJson({ type: 'status', state: entry.status, message: entry.statusMessage, terminalId, reattached });
			if (entry.scrollback.length) {
				ws.sendJson({ type: 'output', data: entry.scrollback.join('') });
			}
		},
		detachWs(ws: SocketClient) {
			if (entry.ws !== ws) return;
			entry.ws = null;
			if (entry.closed) return;
			if (entry.idleTimer) clearTimeout(entry.idleTimer);
			entry.idleTimer = setTimeout(() => entry.cleanup(), DETACHED_PTY_TTL_MS);
			entry.idleTimer.unref?.();
		},
		cleanup() {
			if (entry.closed) return;
			entry.closed = true;
			if (entry.idleTimer) {
				clearTimeout(entry.idleTimer);
				entry.idleTimer = null;
			}
			onDestroy?.();
			try { child.stdin?.end(); } catch { /* ignore */ }
			try { child.kill(); } catch { /* ignore */ }
			const curWs = entry.ws;
			entry.ws = null;
			if (curWs) {
				try { curWs.close(); } catch { /* ignore */ }
			}
		}
	};

	child.stdout.setEncoding('utf8').on('data', entry.pushOutput);
	child.stderr.setEncoding('utf8').on('data', entry.pushOutput);
	child.on('error', err => {
		entry.status = 'error';
		entry.statusMessage = `WSL 실행 오류: ${err.message}`;
		entry.ws?.sendJson({ type: 'status', state: 'error', message: entry.statusMessage, terminalId });
		entry.cleanup();
	});
	child.on('close', () => {
		entry.status = 'disconnected';
		entry.statusMessage = 'WSL 셸이 종료되었습니다.';
		entry.ws?.sendJson({ type: 'status', state: 'disconnected', message: entry.statusMessage, terminalId });
		entry.cleanup();
	});

	return entry;
}
