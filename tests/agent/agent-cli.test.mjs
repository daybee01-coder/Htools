import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { tempDir } from '../helpers/server.mjs';
import { until } from '../helpers/terminal.mjs';

const run = promisify(execFile);

async function setup(t) {
	const home = tempDir();
	const downloads = join(home, 'downloads');
	mkdirSync(downloads);
	const script = join(downloads, 'htools-agent.cjs');
	copyFileSync(resolve(import.meta.dirname, '../../dist/agent/htools-agent.cjs'), script);
	const probe = createServer();
	await new Promise(done => probe.listen(0, '127.0.0.1', done));
	const { port } = probe.address();
	await new Promise(done => probe.close(done));
	const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, HTOOLS_AGENT_PORT: String(port) };
	const cli = async (...args) => (await run(process.execPath, [script, ...args], { env, timeout: 10_000 })).stdout;
	const agentDir = join(home, '.vshoon');
	const pid = () => Number(readFileSync(join(agentDir, 'htools-agent.pid'), 'utf8'));
	const healthy = () => fetch(`http://127.0.0.1:${port}/health`).then(response => response.ok, () => false);
	t.after(() => cli('--stop'));
	return { cli, agentDir, pid, healthy, port };
}

test('[B1-2] 백그라운드로 한 번만 시작하고 상태를 보고 중지한다', async t => {
	const { cli, agentDir, pid, healthy, port } = await setup(t);
	assert.match(await cli('--status'), /중지됨/);
	assert.match(await cli('--stop'), /없습니다/);
	assert.match(await cli('--start'), /시작했습니다/);
	await until(healthy, '브리지가 뜨지 않았다');
	const started = pid();
	const { token } = JSON.parse(readFileSync(join(agentDir, 'htools-agent.json'), 'utf8'));
	const targets = value => fetch(`http://127.0.0.1:${port}/api/wsl/distros`, { headers: { 'X-Htools-Agent-Token': value } });
	assert.equal((await targets(token)).status, 200);
	assert.equal((await targets('wrong')).status, 401);
	assert.match(await cli('--start'), new RegExp(`이미 백그라운드 실행 중.*${started}`));
	assert.equal(pid(), started);
	const status = await cli('--status');
	assert.ok(status.includes(`PID ${started}`) && status.includes(token), '토큰은 다시 시작해도 같다');
	assert.match(await cli('--stop'), /종료했습니다/);
	await until(async () => !await healthy(), '브리지가 남아 있다');
	assert.match(await cli('--status'), /중지됨/);
});

test('[B1-2] 설치하면 실행하고, 제거하면 멈추고 토큰 설정만 남긴다', async t => {
	const { cli, agentDir, healthy } = await setup(t);
	assert.match(await cli('--install'), /설치했습니다/);
	await until(healthy, '브리지가 뜨지 않았다');
	assert.ok(existsSync(join(agentDir, 'htools-agent.cjs')));
	assert.match(await cli('--uninstall'), /정리했습니다/);
	await until(async () => !await healthy(), '브리지가 남아 있다');
	await until(() => readdirSync(agentDir).length === 1);
	assert.deepEqual(readdirSync(agentDir), ['htools-agent.json']);
});
