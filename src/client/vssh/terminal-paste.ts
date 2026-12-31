import { readTextFromClipboard } from '../core/clipboard.ts';
import { state } from '../core/state.ts';
import { getCurrentSftpPath, joinPosixPath } from '../sftp/remote-explorer.ts';
import { toast } from '../ui/toast.ts';
import {
	buildClipboardImageFileName,
	formatTerminalPastePayload,
	sanitizeDroppedFileName,
	shouldTreatAsImagePaste
} from './terminal-helpers.ts';
import { getBroadcastTargetTabs, pasteTextIntoTerminalTab } from './terminal.ts';
import { usesBracketedPaste } from './terminal-engine.ts';
import type { WorkspaceTab } from '../types.ts';

export function extractImageFromDataTransfer(dt: DataTransfer) {
	if (!dt) return null;
	if (dt.items) {
		let fallbackImg = null;
		for (const item of Array.from(dt.items)) {
			if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
				const file = item.getAsFile();
				if (file) {
					if (item.type === 'image/png') return file;
					if (!fallbackImg) fallbackImg = file;
				}
			}
		}
		if (fallbackImg) return fallbackImg;
	}
	if (dt.files) {
		for (const file of Array.from(dt.files)) {
			if (file.type && file.type.startsWith('image/')) return file;
		}
	}
	return null;
}

export async function readClipboardPayload() {
	try {
		if (navigator.clipboard?.read) {
			const items = await navigator.clipboard.read();
			let imageBlob = null;
			let plainText = '';
			for (const item of items) {
				if (!plainText && item.types.includes('text/plain')) {
					try {
						plainText = await (await item.getType('text/plain')).text();
					} catch { /* ignore */ }
				}
				if (!imageBlob) {
					const imgType = item.types.includes('image/png')
						? 'image/png'
						: item.types.find(t => t.startsWith('image/'));
					if (imgType) {
						try {
							imageBlob = await item.getType(imgType);
						} catch { /* ignore */ }
					}
				}
			}
			if (shouldTreatAsImagePaste(Boolean(imageBlob), plainText)) {
				return { kind: 'image', blob: imageBlob };
			}
			if (plainText) {
				return { kind: 'text', text: plainText };
			}
		}
	} catch {
		// Fallback to text clipboard (non-HTTPS or browser without clipboard.read)
	}
	const text = await readTextFromClipboard();
	return text ? { kind: 'text', text } : null;
}

async function uploadBufferToTargetSession(targetTab: WorkspaceTab, arrayBuffer: ArrayBuffer, fileName: string) {
	const tryUpload = async (destPath: string) => {
		let res;
		if (targetTab.isLocalWsl) {
			const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
			res = await fetch(`${base}/api/fs/upload?target=${encodeURIComponent(targetTab.wslTarget || 'local')}&path=${encodeURIComponent(destPath)}`, {
				method: 'POST',
				headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' },
				body: arrayBuffer
			});
		} else if (targetTab.useLocalBridge) {
			const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
			res = await fetch(`${base}/api/ssh/sftp/upload?sessionId=${encodeURIComponent(targetTab.sessionId)}&path=${encodeURIComponent(destPath)}`, {
				method: 'POST',
				headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' },
				body: arrayBuffer
			});
		} else {
			res = await fetch(`/api/vssh/sftp/upload?sessionId=${encodeURIComponent(targetTab.sessionId)}&path=${encodeURIComponent(destPath)}`, {
				method: 'POST',
				credentials: 'include',
				body: arrayBuffer
			});
		}
		if (!res.ok) {
			const err = await res.json().catch(() => ({ error: `업로드 실패 (${res.status})` }));
			throw new Error(err.error || '업로드 실패');
		}
		return destPath;
	};

	const tmpDest = `/tmp/${fileName}`;
	try {
		return await tryUpload(tmpDest);
	} catch (firstErr) {
		const fallbackDir = getCurrentSftpPath(targetTab.sessionId);
		if (fallbackDir && fallbackDir !== '.' && fallbackDir !== '/tmp') {
			return await tryUpload(joinPosixPath(fallbackDir, fileName));
		}
		throw firstErr;
	}
}

export async function pasteImageBlobIntoTerminalTab(sourceTab: WorkspaceTab, blob: Blob, explicitName = '') {
	if (!sourceTab || sourceTab.kind !== 'ssh' || !blob) return;
	const targets = getBroadcastTargetTabs(sourceTab);
	if (!targets.length) {
		toast('연결된 터미널이 없어 이미지를 붙여넣을 수 없습니다.');
		return;
	}
	try {
		const mime = blob.type || 'image/png';
		const fileName = explicitName
			? sanitizeDroppedFileName(explicitName, mime)
			: buildClipboardImageFileName(mime);
		const arrayBuffer = await blob.arrayBuffer();

		// Deduplicate uploads when multiple broadcast-active tabs point to the same session/WSL distro
		const uploadedPathBySessionKey = new Map();
		let lastUploadedPath = '';
		for (const target of targets) {
			const sessionKey = target.isLocalWsl ? `wsl:${target.wslTarget || 'local'}` : `ssh:${target.sessionId}`;
			let remotePath = uploadedPathBySessionKey.get(sessionKey);
			if (!remotePath) {
				remotePath = await uploadBufferToTargetSession(target, arrayBuffer, fileName);
				uploadedPathBySessionKey.set(sessionKey, remotePath);
			}
			lastUploadedPath = remotePath;
			const payload = formatTerminalPastePayload(remotePath, usesBracketedPaste(target));
			if (target.ws?.readyState === 1) {
				target.ws.send(JSON.stringify({ type: 'input', data: payload }));
			}
		}
		toast(`이미지를 붙여넣었습니다: ${lastUploadedPath}`);
	} catch (err) {
		toast(`이미지 붙여넣기 실패: ${err.message}`);
	}
}

export async function pasteDroppedFilesIntoTerminalTab(sourceTab: WorkspaceTab, fileList: any) {
	const files = Array.from<File>(fileList || []);
	if (!files.length || !sourceTab || sourceTab.kind !== 'ssh') return;
	const targets = getBroadcastTargetTabs(sourceTab);
	if (!targets.length) {
		toast('연결된 터미널이 없어 파일을 붙여넣을 수 없습니다.');
		return;
	}
	try {
		const pathsByTarget = new Map<string, string[]>(targets.map((t: any): [string, string[]] => [t.tabId, []]));
		for (const file of files) {
			const fileName = sanitizeDroppedFileName(file.name, file.type || 'application/octet-stream');
			const buf = await file.arrayBuffer();
			const uploadedByKey = new Map();
			for (const target of targets) {
				const sessionKey = target.isLocalWsl ? `wsl:${target.wslTarget || 'local'}` : `ssh:${target.sessionId}`;
				let remotePath = uploadedByKey.get(sessionKey);
				if (!remotePath) {
					remotePath = await uploadBufferToTargetSession(target, buf, fileName);
					uploadedByKey.set(sessionKey, remotePath);
				}
				pathsByTarget.get(target.tabId).push(remotePath);
			}
		}
		for (const target of targets) {
			const joined = (pathsByTarget.get(target.tabId) || []).join(' ');
			if (joined && target.ws?.readyState === 1) {
				const payload = formatTerminalPastePayload(joined, usesBracketedPaste(target));
				target.ws.send(JSON.stringify({ type: 'input', data: payload }));
			}
		}
		toast(`${files.length}개 파일을 업로드하고 터미널에 경로를 붙여넣었습니다.`);
	} catch (err) {
		toast(`파일 붙여넣기 실패: ${err.message}`);
	}
}

export async function pasteClipboardIntoTerminalTab(sourceTab: WorkspaceTab) {
	if (!sourceTab || sourceTab.kind !== 'ssh') return;
	const payload = await readClipboardPayload();
	if (!payload) return;
	if (payload.kind === 'image') {
		await pasteImageBlobIntoTerminalTab(sourceTab, payload.blob);
	} else if (payload.text) {
		pasteTextIntoTerminalTab(sourceTab, payload.text);
	}
}
