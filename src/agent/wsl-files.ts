import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveFsPath } from './wsl-targets.ts';

export async function listTargetDir(target: string, rawPath: string) {
	const { posix, fsPath } = await resolveFsPath(target, rawPath);
	const dirents = await readdir(fsPath, { withFileTypes: true });
	const entries = await Promise.all(dirents.map(async d => {
		const childFs = join(fsPath, d.name);
		const childPosix = posix === '/' ? `/${d.name}` : `${posix}/${d.name}`;
		let size = 0;
		let mtime = 0;
		let mode = d.isDirectory() ? '755' : '644';
		let isDirectory = d.isDirectory();
		try {
			const st = await stat(childFs);
			size = st.size;
			mtime = Math.round(st.mtimeMs);
			mode = (st.mode & 0o777).toString(8).padStart(3, '0');
			isDirectory = st.isDirectory();
		} catch {
			// Broken symlink or unreadable entry
		}
		return { name: d.name, path: childPosix, isDirectory, size, mtime, mode };
	}));
	entries.sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		return a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' });
	});
	return { path: posix, entries };
}
