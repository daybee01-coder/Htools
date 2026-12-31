import assert from 'node:assert/strict';
import { WebSocket } from 'ws';

export async function until(check, message = '기다리던 상태가 되지 않았습니다.', timeout = 10_000) {
	const deadline = Date.now() + timeout;
	for (;;) {
		const value = await check();
		if (value) return value;
		if (Date.now() > deadline) assert.fail(typeof message === 'function' ? message() : message);
		await new Promise(done => setTimeout(done, 10));
	}
}

/** 터미널 WebSocket에 붙어 출력과 상태를 모은다. */
export function openTerminal(t, url, options) {
	const ws = new WebSocket(url, options);
	const terminal = {
		ws, output: '', statuses: [], closed: false,
		send: message => ws.send(JSON.stringify(message)),
		type: data => terminal.send({ type: 'input', data }),
		waitFor: text => until(() => terminal.output.includes(text), () => `출력에 ${text}가 없음: ${terminal.output.slice(-300)}`),
		waitStatus: state => until(() => terminal.statuses.find(status => status.state === state), () => `상태 ${state}가 없음: ${JSON.stringify(terminal.statuses)}`),
		waitClosed: () => until(() => terminal.closed, '연결이 닫히지 않았습니다.')
	};
	ws.on('message', raw => {
		const message = JSON.parse(raw.toString('utf8'));
		if (message.type === 'output') terminal.output += message.data;
		if (message.type === 'status') terminal.statuses.push(message);
	});
	ws.on('close', () => { terminal.closed = true; });
	ws.on('error', error => { terminal.error = error; });
	t.after(() => ws.terminate());
	return terminal;
}
