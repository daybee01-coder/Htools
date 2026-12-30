import { posix as posixPath } from 'node:path';
import { Client as SshClient, type FileEntryWithStats, type SFTPWrapper } from 'ssh2';
import { buildSshConnectConfig } from './connection.ts';
import type { SshSession } from './types.ts';

export async function withSshSftp<T>(session: SshSession, fn: (sftp: SFTPWrapper) => Promise<T>) {
	return new Promise<T>((resolve, reject) => {
		const client = new SshClient();
		let settled = false;
		const finish = (err: Error, value?: T) => {
			if (settled) return;
			settled = true;
			try { client.end(); } catch { /* ignore */ }
			if (err) reject(err);
			else resolve(value);
		};

		client.on('keyboard-interactive', (_n, _i, _l, prompts, done) => {
			done(prompts.map(() => session.password || ''));
		});
		client.on('error', err => finish(err));
		client.on('ready', () => {
			client.sftp(async (err, sftp) => {
				if (err) return finish(err);
				try {
					const result = await fn(sftp);
					finish(null, result);
				} catch (opErr) {
					finish(opErr);
				}
			});
		});

		try {
			client.connect(buildSshConnectConfig(session));
		} catch (err) {
			finish(err);
		}
	});
}

export async function sftpListWithSession(session: SshSession, remotePath = '.') {
	return withSshSftp(session, async (sftp: SFTPWrapper) => {
		const resolvedPath = await new Promise<string>((resolve, reject) => {
			sftp.realpath(remotePath || '.', (err: Error, abs) => err ? reject(err) : resolve(abs));
		});
		const list = await new Promise<FileEntryWithStats[]>((resolve, reject) => {
			sftp.readdir(resolvedPath, (err: Error, entries) => err ? reject(err) : resolve(entries));
		});
		const entries = list.map((item: FileEntryWithStats) => ({
			name: item.filename,
			path: posixPath.join(resolvedPath, item.filename),
			isDirectory: (item.attrs.mode & 0o170000) === 0o040000,
			size: item.attrs.size,
			mtime: (item.attrs.mtime || 0) * 1000,
			mode: (item.attrs.mode & 0o777).toString(8).padStart(3, '0')
		})).sort((a: any, b: any) => {
			if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
			return a.name.localeCompare(b.name);
		});
		return { path: resolvedPath, entries };
	});
}

export async function sftpMkdirWithSession(session: SshSession, remotePath: string) {
	return withSshSftp(session, (sftp: SFTPWrapper) => new Promise<{ ok: true; size?: number }>((resolve, reject) => {
		sftp.mkdir(remotePath, (err: Error) => err ? reject(err) : resolve({ ok: true }));
	}));
}

export async function sftpRenameWithSession(session: SshSession, oldPath: string, newPath: string) {
	return withSshSftp(session, (sftp: SFTPWrapper) => new Promise<{ ok: true; size?: number }>((resolve, reject) => {
		sftp.rename(oldPath, newPath, (err: Error) => err ? reject(err) : resolve({ ok: true }));
	}));
}

export async function sftpDeleteWithSession(session: SshSession, remotePath: string, isDirectory = false) {
	return withSshSftp(session, async (sftp: SFTPWrapper) => {
		const removeRecursive = async (target: string, isDir: boolean) => {
			if (!isDir) {
				await new Promise<void>((res, rej) => sftp.unlink(target, (err: Error) => err ? rej(err) : res()));
				return;
			}
			const entries = await new Promise<FileEntryWithStats[]>((res, rej) => sftp.readdir(target, (err: Error, list: any[]) => err ? rej(err) : res(list)));
			for (const item of entries) {
				const childPath = posixPath.join(target, item.filename);
				const childIsDir = (item.attrs.mode & 0o170000) === 0o040000;
				await removeRecursive(childPath, childIsDir);
			}
			await new Promise<void>((res, rej) => sftp.rmdir(target, (err: Error) => err ? rej(err) : res()));
		};
		await removeRecursive(remotePath, isDirectory);
		return { ok: true };
	});
}

export async function sftpReadBufferWithSession(session: SshSession, remotePath: string, maxBytes = 20 * 1024 * 1024) {
	return withSshSftp(session, (sftp: SFTPWrapper) => new Promise<Buffer>((resolve, reject) => {
		const chunks: Buffer[] = [];
		let total = 0;
		const stream = sftp.createReadStream(remotePath);
		stream.on('data', (chunk: Buffer) => {
			total += chunk.length;
			if (total > maxBytes) {
				stream.destroy(new Error(`파일 크기가 제한(${Math.round(maxBytes / 1024 / 1024)}MB)을 초과했습니다.`));
				return;
			}
			chunks.push(chunk);
		});
		stream.on('error', reject);
		stream.on('end', () => resolve(Buffer.concat(chunks)));
	}));
}

export async function sftpWriteBufferWithSession(session: SshSession, remotePath: string, buffer: Buffer) {
	return withSshSftp(session, (sftp: SFTPWrapper) => new Promise<{ ok: true; size?: number }>((resolve, reject) => {
		const stream = sftp.createWriteStream(remotePath);
		stream.on('error', reject);
		stream.on('close', () => resolve({ ok: true, size: buffer.length }));
		stream.end(buffer);
	}));
}
