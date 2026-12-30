import { existsSync } from 'node:fs';
import { createHtoolsServer } from './app.ts';

const instance = createHtoolsServer();
instance.start().then(() => {
	const { host, port, blobDir, vsmmDir, vaultDir, tlsCert, tlsKey } = instance.config;
	const scheme = (tlsCert && tlsKey && existsSync(tlsCert) && existsSync(tlsKey)) ? 'https' : 'http';
	console.log(`[Htools] 서버 실행 중: ${scheme}://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
	console.log(`[Htools] Blob 경로: ${blobDir}`);
	console.log(`[Htools] VSMM 메모 경로: ${vsmmDir}`);
	console.log(`[Htools] 암호화 저장소: ${vaultDir}`);
}).catch(error => {
	console.error('[Htools] 서버 시작 실패:', error);
	process.exit(1);
});
