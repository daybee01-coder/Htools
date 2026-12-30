import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { posix as posixPath, resolve } from 'node:path';
import { promisify } from 'node:util';
import { wslHomeCache, wslRootCache } from './websocket.ts';

const execFileAsync = promisify(execFile);
const HIDDEN_DISTROS = new Set(['docker-desktop', 'docker-desktop-data']);

export function decodeWslOutput(buf: Buffer) {
	if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
		return buf.subarray(2).toString('utf16le');
	}
	let nullCount = 0;
	for (let i = 1; i < buf.length; i += 2) {
		if (buf[i] === 0x00) nullCount++;
	}
	if (buf.length > 4 && nullCount > buf.length / 4) {
		return buf.toString('utf16le');
	}
	return buf.toString('utf8');
}

export async function listLocalTargets() {
	if (process.platform === 'win32') {
		let distros: any[] = [];
		try {
			const { stdout } = await execFileAsync(
				'reg.exe',
				['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss', '/s', '/v', 'DistributionName'],
				{ windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 1024 }
			);
			const text = stdout.toString('utf8').replace(/\0/g, '');
			distros = [...new Set(
				text.split(/\r?\n/)
					.map(line => /DistributionName\s+REG_SZ\s+(.+)$/i.exec(line)?.[1]?.trim())
					.filter(name => name && !HIDDEN_DISTROS.has(name))
			)].sort((a, b) => a.localeCompare(b));
		} catch {
			// Fall back to wsl.exe -l -q
		}
		if (!distros.length) {
			try {
				const { stdout } = await execFileAsync('wsl.exe', ['-l', '-q'], {
					windowsHide: true,
					encoding: 'buffer',
					maxBuffer: 1024 * 1024
				});
				distros = decodeWslOutput(stdout)
					.split(/\r?\n/)
					.map((line: string) => line.replace(/\0/g, '').trim())
					.filter((line: string) => line.length > 0 && !HIDDEN_DISTROS.has(line));
			} catch {
				distros = [];
			}
		}
		return {
			platform: process.platform,
			targets: distros.map((name: string) => ({ id: name, name: `WSL: ${name}`, distro: name, kind: 'wsl' }))
		};
	}

	const shellName = (process.env.SHELL || '/bin/bash').split('/').pop() || 'sh';
	return {
		platform: process.platform,
		targets: [{ id: 'local', name: `Local (${shellName})`, distro: null as any, kind: 'local' }]
	};
}

export function sanitizeDistroName(name: string) {
	if (!name || typeof name !== 'string' || /[\\/\0\r\n]/.test(name)) {
		throw new Error('유효하지 않은 WSL 배포판 이름입니다.');
	}
	return name;
}

async function resolveWslUncRoot(distro: string) {
	const clean = sanitizeDistroName(distro);
	if (wslRootCache.has(clean)) return wslRootCache.get(clean);
	for (const prefix of [`\\\\wsl.localhost\\${clean}`, `\\\\wsl$\\${clean}`]) {
		if (existsSync(prefix)) {
			wslRootCache.set(clean, prefix);
			return prefix;
		}
	}
	// Wake distro once if not yet started
	await execFileAsync('wsl.exe', ['-d', clean, '--', 'true'], { windowsHide: true }).catch((): undefined => undefined);
	for (const prefix of [`\\\\wsl.localhost\\${clean}`, `\\\\wsl$\\${clean}`]) {
		if (existsSync(prefix)) {
			wslRootCache.set(clean, prefix);
			return prefix;
		}
	}
	throw new Error(`WSL 파일시스템(${clean})에 접근할 수 없습니다.`);
}

async function resolveTargetHome(target: string) {
	if (process.platform === 'win32') {
		const clean = sanitizeDistroName(target);
		if (wslHomeCache.has(clean)) return wslHomeCache.get(clean);
		try {
			const { stdout } = await execFileAsync('wsl.exe', ['-d', clean, '--', 'sh', '-lc', 'printf %s "$HOME"'], {
				windowsHide: true,
				encoding: 'buffer'
			});
			const home = decodeWslOutput(stdout).replace(/\0/g, '').trim() || '/';
			wslHomeCache.set(clean, home);
			return home;
		} catch {
			return '/';
		}
	}
	return homedir() || '/';
}

export async function resolveFsPath(target: string, rawPath: string) {
	let posixTarget = typeof rawPath === 'string' && rawPath.trim() ? rawPath.trim() : '.';
	if (posixTarget === '.' || posixTarget === '~') {
		posixTarget = await resolveTargetHome(target);
	}
	const normalized = posixPath.normalize(posixTarget.startsWith('/') ? posixTarget : `/${posixTarget}`);

	if (process.platform === 'win32') {
		const root = await resolveWslUncRoot(target);
		const rel = normalized.replace(/^\/+/, '').replace(/\//g, '\\');
		const fsPath = rel ? `${root}\\${rel}` : `${root}\\`;
		return { posix: normalized, fsPath };
	}

	const abs = resolve(normalized);
	const real = await realpath(abs).catch(() => abs);
	return { posix: real, fsPath: real };
}
