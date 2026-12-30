import { api } from '../core/api.ts';
import { state } from '../core/state.ts';
import { basenameHostPath, joinHostPath, loadLocalFsDir } from './local-explorer.ts';
import { getCurrentSftpPath, joinPosixPath, loadSftpDir } from './remote-explorer.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi, prepareLocalBridgeSshSession } from '../vssh/local-bridge.ts';
import type { FileEntry } from '../types.ts';

async function uploadLocalEntryToServerSshRecursive(ctx: any, localEntry: FileEntry, remoteDir: string) {
	const remoteDest = joinPosixPath(remoteDir, localEntry.name);
	if (!localEntry.isDirectory) {
		const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
		const dlRes = await fetch(`${base}/api/local-fs/download?path=${encodeURIComponent(localEntry.path)}`, {
			headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' }
		});
		if (!dlRes.ok) throw new Error(`로컬 파일 읽기 실패 (${dlRes.status})`);
		const buf = await dlRes.arrayBuffer();
		const upRes = await fetch(`/api/vssh/sftp/upload?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(remoteDest)}`, {
			method: 'POST',
			credentials: 'include',
			body: buf
		});
		if (!upRes.ok) {
			const err = await upRes.json().catch(() => ({ error: `업로드 실패 (${upRes.status})` }));
			throw new Error(err.error || '업로드 실패');
		}
		return 1;
	}
	await api('/api/vssh/sftp/mkdir', { method: 'POST', body: { sessionId: ctx.sessionId, path: remoteDest } }).catch((): undefined => undefined);
	const listing = await bridgeApi(`/api/local-fs/list?path=${encodeURIComponent(localEntry.path)}`);
	let count = 0;
	for (const child of listing.entries || []) {
		count += await uploadLocalEntryToServerSshRecursive(ctx, child, remoteDest);
	}
	return Math.max(1, count);
}

export async function uploadLocalPathsToRemoteDir(ctx: any, localPaths: string[], remoteDir: string) {
	if (!ctx || !localPaths.length) return;
	toast(`${localPaths.length}개 항목을 원격으로 업로드 중...`);
	try {
		if (ctx.isLocalWsl) {
			for (const localPath of localPaths) {
				await bridgeApi('/api/local-fs/transfer-to-wsl', {
					method: 'POST',
					body: { localPath, wslTarget: ctx.wslTarget, remoteDir }
				});
			}
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			for (const localPath of localPaths) {
				await bridgeApi('/api/local-fs/transfer-to-ssh', {
					method: 'POST',
					body: { localPath, session, remoteDir }
				});
			}
		} else {
			const entryMap = new Map(state.vssh.localEntries.map(e => [e.path, e]));
			for (const localPath of localPaths) {
				const entry = (entryMap.get(localPath) || { path: localPath, name: basenameHostPath(localPath), isDirectory: false }) as FileEntry;
				await uploadLocalEntryToServerSshRecursive(ctx, entry, remoteDir);
			}
		}
		toast(`${localPaths.length}개 항목을 원격(${remoteDir})에 업로드했습니다.`);
		await loadSftpDir(getCurrentSftpPath(ctx.sessionId));
	} catch (err) {
		toast(`업로드 실패: ${err.message}`);
	}
}

async function downloadServerSshEntryToLocalRecursive(ctx: any, remoteEntry: FileEntry, localDir: string) {
	const localDest = joinHostPath(localDir, remoteEntry.name, state.vssh.localIsWindows);
	if (!remoteEntry.isDirectory) {
		const dlRes = await fetch(`/api/vssh/sftp/download?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(remoteEntry.path)}`, {
			credentials: 'include'
		});
		if (!dlRes.ok) throw new Error(`원격 파일 다운로드 실패 (${dlRes.status})`);
		const buf = await dlRes.arrayBuffer();
		const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
		const upRes = await fetch(`${base}/api/local-fs/upload?path=${encodeURIComponent(localDest)}`, {
			method: 'POST',
			headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' },
			body: buf
		});
		if (!upRes.ok) {
			const err = await upRes.json().catch(() => ({ error: `로컬 저장 실패 (${upRes.status})` }));
			throw new Error(err.error || '로컬 저장 실패');
		}
		return 1;
	}
	await bridgeApi('/api/local-fs/mkdir', { method: 'POST', body: { path: localDest } });
	const listing = await api(`/api/vssh/sftp/list?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(remoteEntry.path)}`);
	let count = 0;
	for (const child of listing.entries || []) {
		count += await downloadServerSshEntryToLocalRecursive(ctx, child, localDest);
	}
	return Math.max(1, count);
}

export async function downloadRemotePathsToLocalDir(ctx: any, remotePaths: string[], localDir: string) {
	if (!ctx || !remotePaths.length || !state.localBridge.token) return;
	toast(`${remotePaths.length}개 항목을 로컬로 다운로드 중...`);
	try {
		if (ctx.isLocalWsl) {
			for (const remotePath of remotePaths) {
				await bridgeApi('/api/local-fs/transfer-from-wsl', {
					method: 'POST',
					body: { wslTarget: ctx.wslTarget, remotePath, localDir }
				});
			}
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			for (const remotePath of remotePaths) {
				await bridgeApi('/api/local-fs/transfer-from-ssh', {
					method: 'POST',
					body: { session, remotePath, localDir }
				});
			}
		} else {
			const entryMap = new Map(state.vssh.sftpEntries.map(e => [e.path, e]));
			for (const remotePath of remotePaths) {
				const entry = (entryMap.get(remotePath) || { path: remotePath, name: remotePath.split('/').pop() || 'file', isDirectory: false }) as FileEntry;
				await downloadServerSshEntryToLocalRecursive(ctx, entry, localDir);
			}
		}
		toast(`${remotePaths.length}개 항목을 로컬(${localDir})에 다운로드했습니다.`);
		await loadLocalFsDir(state.vssh.localPath);
	} catch (err) {
		toast(`다운로드 실패: ${err.message}`);
	}
}
