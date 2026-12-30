import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import type { ServerResponse } from 'node:http';

const MIME_TYPES: Record<string, any> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.mjs': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.webmanifest': 'application/manifest+json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2'
};

export function serveStaticFile(res: ServerResponse, filePath: string, cacheControl = 'no-store, no-cache, must-revalidate, max-age=0') {
	const ext = extname(filePath).toLowerCase();
	const contentType = MIME_TYPES[ext] || 'application/octet-stream';
	const headers: Record<string, any> = {
		'Content-Type': contentType,
		'Cache-Control': cacheControl,
		'CDN-Cache-Control': 'no-store',
		'Cloudflare-CDN-Cache-Control': 'no-store',
		'Content-Security-Policy': "frame-ancestors 'self'"
	};
	const data = readFileSync(filePath);
	res.writeHead(200, headers);
	res.end(data);
}
