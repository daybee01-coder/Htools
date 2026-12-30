import { existsSync, statSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';
import type { RouteRequest } from '../app-context.ts';
import { htoolsRoot } from '../config.ts';
import { serveStaticFile } from '../http/static-file.ts';

const publicDir = resolve(htoolsRoot, 'dist', 'public');
const terminalAssets = new Map([
	['/vendor/ghostty/ghostty-web.js', resolve(htoolsRoot, 'node_modules/ghostty-web/dist/ghostty-web.js')],
	['/vendor/xterm/xterm.js', resolve(htoolsRoot, 'node_modules/@xterm/xterm/lib/xterm.js')],
	['/vendor/xterm/xterm.css', resolve(htoolsRoot, 'node_modules/@xterm/xterm/css/xterm.css')],
	['/vendor/xterm/addon-fit.js', resolve(htoolsRoot, 'node_modules/@xterm/addon-fit/lib/addon-fit.js')]
]);

/** 터미널 엔진과 화면 파일. 처리했으면 true를 반환한다. */
export function handleStaticRoutes({ req, res, pathname }: RouteRequest): boolean {
	// ── Vendor assets (local terminal engines, no CDN needed) ─────────────
	if (req.method === 'GET' && terminalAssets.has(pathname)) {
		const assetPath = terminalAssets.get(pathname);
		if (existsSync(assetPath)) {
			serveStaticFile(res, assetPath, 'public, max-age=86400');
			return true;
		}
	}

	// ── Static PWA files ──────────────────────────────────────────
	if (req.method === 'GET' && !pathname.startsWith('/api/')) {
		const relPath = pathname === '/' ? '/index.html' : pathname;
		const candidate = resolve(publicDir, '.' + normalize(relPath));
		if (candidate.startsWith(publicDir) && existsSync(candidate) && statSync(candidate).isFile()) {
			const isImmutableAsset = relPath.startsWith('/vendor/') || relPath.startsWith('/icons/');
			const cacheControl = isImmutableAsset
				? 'public, max-age=86400'
				: 'no-store, no-cache, must-revalidate, max-age=0';
			serveStaticFile(res, candidate, cacheControl);
			return true;
		}
		// SPA fallback
		const indexHtml = join(publicDir, 'index.html');
		if (existsSync(indexHtml)) {
			serveStaticFile(res, indexHtml, 'no-store, no-cache, must-revalidate, max-age=0');
			return true;
		}
	}

	return false;
}
