import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { testDbProfile } from '../../src/shared/db/execute.ts';

const docker = async (...args) => (await promisify(execFile)('docker', args, { timeout: 60_000 })).stdout.trim();

const SERVERS = {
	postgres: { image: 'postgres:16', port: 5432, user: 'postgres', data: '/var/lib/postgresql/data', env: ['POSTGRES_PASSWORD=test-password', 'POSTGRES_DB=app'], command: ['docker-entrypoint.sh', 'postgres', '-c', 'fsync=off'] },
	mariadb: { image: 'mariadb:latest', port: 3306, user: 'root', data: '/var/lib/mysql', env: ['MARIADB_ROOT_PASSWORD=test-password', 'MARIADB_DATABASE=app'], command: ['docker-entrypoint.sh', 'mariadbd', '--innodb-buffer-pool-size=64M'] }
};

/** 테스트할 수 없으면 그 이유를 돌려준다. 이미지는 내려받지 않는다. */
export async function databaseSkipReason(dialect) {
	if (process.env.HTOOLS_SKIP_DB) return 'HTOOLS_SKIP_DB가 켜져 있다';
	return docker('image', 'inspect', '--format', 'ok', SERVERS[dialect].image).then(() => false, () => `Docker나 ${SERVERS[dialect].image} 이미지를 쓸 수 없다`);
}

/**
 * 버리는 DB를 임의 포트와 메모리 저장소로 띄운다. 운영 DB와 이름·포트·자료를 공유하지 않는다.
 * 테스트가 강제로 끝나도 10분 뒤에는 컨테이너가 스스로 종료되고 지워진다.
 */
export async function startDatabase(dialect) {
	const { image, port, user, data, env, command } = SERVERS[dialect];
	const id = await docker('run', '-d', '--rm', '--pull=never', '--label', 'htools-test', '--memory', '512m', '--tmpfs', data, '-p', `127.0.0.1::${port}`,
		...env.flatMap(value => ['-e', value]), '--entrypoint', 'timeout', image, '-k', '5', '600', ...command);
	const stop = () => docker('rm', '-f', id).catch(() => {});
	try {
		const profile = { id: dialect, name: dialect, dialect, host: '127.0.0.1', port: Number((await docker('port', id, `${port}/tcp`)).split(':').at(-1)), database: 'app', user, password: 'test-password', connectTimeoutMs: 3000 };
		// 초기 설정 중에 뜨는 임시 서버는 외부 접속을 받지 않으므로 접속되면 준비된 것이다.
		for (let tries = 0; ; tries++) {
			try { await testDbProfile(profile); break; } catch (error) {
				if (tries > 120) throw error;
				await new Promise(done => setTimeout(done, 500));
			}
		}
		return { profile, stop };
	} catch (error) {
		await stop();
		throw error;
	}
}
