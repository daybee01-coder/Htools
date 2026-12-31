import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { basename, join, posix } from 'node:path';
import ssh2 from 'ssh2';

const { Server, utils } = ssh2;
const { STATUS_CODE, OPEN_MODE } = utils.sftp;
export const SSH_USER = 'tester';
export const SSH_PASSWORD = 'ssh-pass';
const hostKey = utils.generateKeyPairSync('ed25519');

/**
 * 테스트용 SSH·SFTP 서버를 127.0.0.1의 빈 포트에 띄운다. 셸은 실제 /bin/sh이고, SFTP의 /는 root 폴더다.
 * auth는 허용할 인증 방식(password, publickey, keyboard-interactive)이다.
 */
export async function startSshServer(t, { root, auth = ['password'], publicKey } = {}) {
	const shells = new Set();
	const clients = new Set();
	const state = { connections: 0, shells, sizes: [] };
	const allowedKey = publicKey && utils.parseKey(publicKey);
	const server = new Server({ hostKeys: [hostKey.private] }, client => {
		state.connections++;
		clients.add(client);
		client.on('error', () => {});
		client.on('close', () => clients.delete(client));
		client.on('authentication', ctx => {
			if (ctx.username !== SSH_USER || !auth.includes(ctx.method)) return ctx.reject(auth);
			if (ctx.method === 'password') return ctx.password === SSH_PASSWORD ? ctx.accept() : ctx.reject(auth);
			if (ctx.method === 'keyboard-interactive') {
				return ctx.prompt([{ prompt: 'Password: ', echo: false }], answers => answers[0] === SSH_PASSWORD ? ctx.accept() : ctx.reject(auth));
			}
			if (!allowedKey || ctx.key.algo !== allowedKey.type || !ctx.key.data.equals(allowedKey.getPublicSSH())) return ctx.reject(auth);
			if (ctx.signature && allowedKey.verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true) return ctx.reject(auth);
			ctx.accept();
		});
		client.on('ready', () => client.on('session', accept => {
			const session = accept();
			session.on('pty', (acceptPty, _reject, info) => { state.sizes.push([info.cols, info.rows]); acceptPty(); });
			session.on('window-change', (acceptChange, _reject, info) => { state.sizes.push([info.cols, info.rows]); acceptChange?.(); });
			session.on('shell', acceptShell => {
				const stream = acceptShell();
				const shell = spawn('/bin/sh', { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
				shells.add(shell);
				shell.on('close', () => { shells.delete(shell); stream.end(); });
				shell.stdin.on('error', () => {});
				// pty가 없으므로 Enter(CR)를 줄바꿈으로 바꿔 준다.
				stream.on('data', data => shell.stdin.write(Buffer.from(data.map(byte => byte === 13 ? 10 : byte))));
				stream.on('close', () => shell.kill('SIGKILL'));
				shell.stdout.on('data', data => stream.write(data));
				shell.stderr.on('data', data => stream.write(data));
			});
			session.on('sftp', acceptSftp => serveSftp(acceptSftp(), root));
		}));
	});
	await new Promise(done => server.listen(0, '127.0.0.1', done));
	t.after(async () => {
		for (const shell of shells) shell.kill('SIGKILL');
		for (const client of clients) client.end();
		await new Promise(done => server.close(done));
	});
	return { ...state, state, port: server.address().port, session: { sessionName: '테스트 서버', hostName: '127.0.0.1', portNumber: server.address().port, userName: SSH_USER, password: SSH_PASSWORD } };
}

function serveSftp(sftp, root) {
	const handles = new Map();
	let nextHandle = 0;
	const local = path => join(root, posix.normalize(`/${path}`));
	const open = value => {
		const handle = Buffer.alloc(4);
		handle.writeUInt32BE(nextHandle);
		handles.set(nextHandle++, value);
		return handle;
	};
	const find = handle => handles.get(handle.readUInt32BE(0));
	const attrs = stat => ({ mode: stat.mode, uid: stat.uid, gid: stat.gid, size: stat.size, atime: stat.atimeMs / 1000 | 0, mtime: stat.mtimeMs / 1000 | 0 });
	const reply = (id, action) => {
		try {
			action();
		} catch (error) {
			sftp.status(id, error.code === 'ENOENT' ? STATUS_CODE.NO_SUCH_FILE : error.code === 'EACCES' ? STATUS_CODE.PERMISSION_DENIED : STATUS_CODE.FAILURE, error.code);
		}
	};
	const ok = (id, action) => reply(id, () => { action(); sftp.status(id, STATUS_CODE.OK); });
	sftp.on('REALPATH', (id, path) => sftp.name(id, [{ filename: posix.normalize(posix.join('/', path)), longname: '', attrs: {} }]));
	for (const event of ['STAT', 'LSTAT']) sftp.on(event, (id, path) => reply(id, () => sftp.attrs(id, attrs(fs.statSync(local(path))))));
	sftp.on('FSTAT', (id, handle) => reply(id, () => sftp.attrs(id, attrs(fs.fstatSync(find(handle).fd)))));
	sftp.on('SETSTAT', id => sftp.status(id, STATUS_CODE.OK));
	sftp.on('FSETSTAT', id => sftp.status(id, STATUS_CODE.OK));
	sftp.on('OPENDIR', (id, path) => reply(id, () => {
		const dir = local(path);
		sftp.handle(id, open({ entries: fs.readdirSync(dir).map(name => ({ filename: name, longname: name, attrs: attrs(fs.statSync(join(dir, name))) })) }));
	}));
	sftp.on('READDIR', (id, handle) => {
		const dir = find(handle);
		if (dir.done || !dir.entries.length) return sftp.status(id, STATUS_CODE.EOF);
		dir.done = true;
		sftp.name(id, dir.entries);
	});
	sftp.on('OPEN', (id, path, flags) => reply(id, () => {
		sftp.handle(id, open({ fd: fs.openSync(local(path), flags & OPEN_MODE.WRITE ? 'w' : 'r') }));
	}));
	sftp.on('READ', (id, handle, offset, length) => reply(id, () => {
		const buffer = Buffer.alloc(length);
		const read = fs.readSync(find(handle).fd, buffer, 0, length, offset);
		if (read) sftp.data(id, buffer.subarray(0, read));
		else sftp.status(id, STATUS_CODE.EOF);
	}));
	sftp.on('WRITE', (id, handle, offset, data) => ok(id, () => fs.writeSync(find(handle).fd, data, 0, data.length, offset)));
	sftp.on('CLOSE', (id, handle) => ok(id, () => { const { fd } = find(handle); if (fd !== undefined) fs.closeSync(fd); }));
	sftp.on('MKDIR', (id, path) => ok(id, () => fs.mkdirSync(local(path))));
	sftp.on('RMDIR', (id, path) => ok(id, () => fs.rmdirSync(local(path))));
	sftp.on('REMOVE', (id, path) => ok(id, () => fs.unlinkSync(local(path))));
	sftp.on('RENAME', (id, from, to) => ok(id, () => fs.renameSync(local(from), local(to))));
}

/** 하위 폴더까지 파일 경로와 내용을 읽는다. */
export function readTree(dir, prefix = basename(dir)) {
	return Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
		const path = `${prefix}/${entry.name}`;
		return entry.isDirectory() ? Object.entries(readTree(join(dir, entry.name), path)) : [[path, fs.readFileSync(join(dir, entry.name), 'hex')]];
	}).sort());
}
