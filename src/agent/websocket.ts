import type { Duplex } from 'node:stream';

// ── Minimal RFC 6455 WebSocket Framing (Zero external dependencies) ───────
export interface WebSocketHandlers {
	onText(text: string): void;
	onClose(): void;
}

/** 의존성 없이 구현한 WebSocket 연결. */
export interface SocketClient {
	sendJson(payload: unknown): void;
	close(): void;
	[key: string]: any;
}

function encodeWsTextFrame(text: string) {
	const payload = Buffer.from(text, 'utf8');
	const len = payload.length;
	let header;
	if (len < 126) {
		header = Buffer.from([0x81, len]);
	} else if (len < 65536) {
		header = Buffer.alloc(4);
		header[0] = 0x81;
		header[1] = 126;
		header.writeUInt16BE(len, 2);
	} else {
		header = Buffer.alloc(10);
		header[0] = 0x81;
		header[1] = 127;
		header.writeBigUInt64BE(BigInt(len), 2);
	}
	return Buffer.concat([header, payload]);
}

function encodeWsControlFrame(opcode: number, payload = Buffer.alloc(0)) {
	const len = Math.min(125, payload.length);
	const header = Buffer.from([0x80 | opcode, len]);
	return len ? Buffer.concat([header, payload.subarray(0, len)]) : header;
}

export function attachRawWebSocket(socket: Duplex, head: Buffer, handlers: WebSocketHandlers) {
	let buffer = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
	let closed = false;

	const sendJson = (obj: unknown) => {
		if (closed || socket.destroyed) return;
		try {
			socket.write(encodeWsTextFrame(JSON.stringify(obj)));
		} catch { /* ignore */ }
	};
	const close = () => {
		if (closed) return;
		closed = true;
		try { socket.write(encodeWsControlFrame(0x8)); } catch { /* ignore */ }
		try { socket.end(); } catch { /* ignore */ }
		handlers.onClose?.();
	};

	const processFrames = () => {
		while (buffer.length >= 2) {
			const b0 = buffer[0];
			const b1 = buffer[1];
			const opcode = b0 & 0x0f;
			const masked = (b1 & 0x80) !== 0;
			let payloadLen = b1 & 0x7f;
			let offset = 2;
			if (payloadLen === 126) {
				if (buffer.length < 4) return;
				payloadLen = buffer.readUInt16BE(2);
				offset = 4;
			} else if (payloadLen === 127) {
				if (buffer.length < 10) return;
				payloadLen = Number(buffer.readBigUInt64BE(2));
				offset = 10;
			}
			const maskLen = masked ? 4 : 0;
			if (buffer.length < offset + maskLen + payloadLen) return;
			const maskKey = masked ? buffer.subarray(offset, offset + 4) : null;
			const raw = Buffer.from(buffer.subarray(offset + maskLen, offset + maskLen + payloadLen));
			buffer = buffer.subarray(offset + maskLen + payloadLen);

			if (maskKey) {
				for (let i = 0; i < raw.length; i++) {
					raw[i] ^= maskKey[i & 3];
				}
			}

			if (opcode === 0x8) {
				close();
				return;
			}
			if (opcode === 0x9) {
				try { socket.write(encodeWsControlFrame(0xA, raw)); } catch { /* ignore */ }
				continue;
			}
			if (opcode === 0x1) {
				handlers.onText?.(raw.toString('utf8'));
			}
		}
	};

	socket.on('data', (chunk: Buffer) => {
		buffer = Buffer.concat([buffer, chunk]);
		processFrames();
	});
	socket.on('close', close);
	socket.on('error', close);
	processFrames();

	return { sendJson, close };
}

// ── Filesystem Mapping (Windows WSL UNC or Local POSIX) ───────────────────
export const wslHomeCache = new Map();
export const wslRootCache = new Map();
