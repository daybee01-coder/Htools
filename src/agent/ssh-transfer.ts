import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, posix as posixPath } from 'node:path';
import {
	sftpListWithSession,
	sftpMkdirWithSession,
	sftpReadBufferWithSession,
	sftpWriteBufferWithSession
} from '../shared/ssh/sftp.ts';
import type { SshSession } from '../shared/ssh/types.ts';

export async function uploadLocalPathToSshRecursive(session: SshSession, localSourcePath: string, remoteTargetDir: string) {
	const st = await stat(localSourcePath);
	const name = basename(localSourcePath);
	const remoteDest = remoteTargetDir === '/' ? `/${name}` : `${remoteTargetDir.replace(/\/+$/, '')}/${name}`;
	if (!st.isDirectory()) {
		const buf = await readFile(localSourcePath);
		await sftpWriteBufferWithSession(session, remoteDest, buf);
		return 1;
	}
	await sftpMkdirWithSession(session, remoteDest).catch((): undefined => undefined);
	const children = await readdir(localSourcePath);
	let count = 0;
	for (const child of children) {
		count += await uploadLocalPathToSshRecursive(session, join(localSourcePath, child), remoteDest);
	}
	return Math.max(1, count);
}

export async function downloadSshPathToLocalRecursive(session: SshSession, remoteSourcePath: string, localTargetDir: string) {
	const name = posixPath.basename(remoteSourcePath) || 'download';
	const localDest = join(localTargetDir, name);
	let isDir = false;
	try {
		await sftpListWithSession(session, remoteSourcePath);
		isDir = true;
	} catch {
		isDir = false;
	}
	if (!isDir) {
		const buf = await sftpReadBufferWithSession(session, remoteSourcePath);
		await mkdir(dirname(localDest), { recursive: true });
		await writeFile(localDest, buf);
		return 1;
	}
	await mkdir(localDest, { recursive: true });
	const listing = await sftpListWithSession(session, remoteSourcePath);
	let count = 0;
	for (const entry of listing.entries) {
		count += await downloadSshPathToLocalRecursive(session, entry.path, localDest);
	}
	return Math.max(1, count);
}
