import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// ── Native Host OS Local Filesystem (Windows C:\, D:\ / macOS / Linux) ────
function listHostDrives() {
	if (process.platform !== 'win32') return ['/'];
	const drives = [];
	for (let code = 65; code <= 90; code++) {
		const root = `${String.fromCharCode(code)}:\\`;
		try {
			if (existsSync(root)) drives.push(root);
		} catch { /* ignore inaccessible drive */ }
	}
	return drives.length ? drives : ['C:\\'];
}

export function resolveHostLocalPath(rawPath: string) {
	const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
	if (!trimmed || trimmed === '.' || trimmed === '~') {
		if (process.platform === 'win32') {
			return existsSync('D:\\') ? 'D:\\' : (homedir() || 'C:\\');
		}
		return homedir() || '/';
	}
	if (process.platform === 'win32' && /^[a-zA-Z]:$/.test(trimmed)) {
		return `${trimmed.toUpperCase()}\\`;
	}
	return resolve(trimmed);
}

function parentHostLocalPath(fullPath: string) {
	const parent = dirname(fullPath);
	return parent === fullPath ? null : parent;
}

export async function listHostLocalDir(rawPath: string) {
	const targetDir = resolveHostLocalPath(rawPath);
	const dirents = await readdir(targetDir, { withFileTypes: true });
	const entries = await Promise.all(dirents.map(async d => {
		const childPath = join(targetDir, d.name);
		let size = 0;
		let mtime = 0;
		let isDirectory = d.isDirectory();
		try {
			const st = await stat(childPath);
			size = st.size;
			mtime = Math.round(st.mtimeMs);
			isDirectory = st.isDirectory();
		} catch { /* skip locked system entry metadata */ }
		return { name: d.name, path: childPath, isDirectory, size, mtime };
	}));
	entries.sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		return a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' });
	});
	return {
		path: targetDir,
		parentPath: parentHostLocalPath(targetDir),
		isWindows: process.platform === 'win32',
		drives: listHostDrives(),
		entries
	};
}

export async function openHostExplorer(rawPath: string, options: Record<string, any> = {}) {
	const target = resolveHostLocalPath(rawPath);
	const st = await stat(target).catch((): null => null);
	if (!st) {
		throw new Error(`경로를 찾을 수 없습니다: ${target}`);
	}
	const revealFile = !st.isDirectory() || Boolean(options.select);

	if (process.platform === 'win32') {
		const explorerExe = join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
		const args = revealFile ? [`/select,"${target}"`] : [`"${target}"`];
		const child = spawn(explorerExe, args, {
			detached: true,
			stdio: 'ignore',
			windowsHide: false,
			windowsVerbatimArguments: true
		});
		child.on('error', () => undefined);
		child.unref();
		return target;
	}
	if (process.platform === 'darwin') {
		const args = revealFile ? ['-R', target] : [target];
		const child = spawn('open', args, { detached: true, stdio: 'ignore' });
		child.on('error', () => undefined);
		child.unref();
		return target;
	}
	const dirToOpen = st.isDirectory() ? target : dirname(target);
	const child = spawn('xdg-open', [dirToOpen], { detached: true, stdio: 'ignore' });
	child.on('error', () => undefined);
	child.unref();
	return dirToOpen;
}
