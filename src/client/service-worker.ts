/** 빌드할 때 scripts/build.mjs가 넣는다. app.js가 바로 불러오는 청크 경로이다. */
declare const APP_CHUNKS: string[];

const CACHE_NAME = 'htools-shell-v72';
const APP_SHELL = [
	'/',
	'/index.html',
	'/styles.css?v=42',
	'/app.js?v=59',
	...APP_CHUNKS,
	'/manifest.webmanifest',
	'/favicon.ico',
	'/icons/htools-logo.svg',
	'/icons/htools-logo.png',
	'/icons/icon-32.png',
	'/icons/icon-180.png',
	'/icons/icon-192.png',
	'/icons/icon-512.png',
	'/icons/vsmm.svg',
	'/icons/vssh.svg',
	'/icons/dbconn.svg',
	'/vendor/xterm/xterm.css',
	'/vendor/xterm/xterm.js',
	'/vendor/xterm/addon-fit.js',
	'/vendor/blocknote/vsmm-blocknote.css?v=3',
	'/vendor/blocknote/vsmm-blocknote.js?v=12'
];

self.addEventListener('install', (event: any) => {
	event.waitUntil(
		caches.open(CACHE_NAME)
			.then(cache => cache.addAll(APP_SHELL))
			.then(() => (self as any).skipWaiting())
	);
});

self.addEventListener('activate', (event: any) => {
	event.waitUntil(
		caches.keys().then(keys =>
			Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))
		).then(() => (self as any).clients.claim())
	);
});

self.addEventListener('notificationclick', (event: any) => {
	const { uid, reminderId } = event.notification.data ?? {};
	const tag = reminderId ? `vsmm-reminder-${uid}-${reminderId}` : `vsmm-reminder-${uid}`;
	if (typeof uid !== 'string' || event.notification.tag !== tag) return;
	event.notification.close();
	event.waitUntil((async () => {
		if (event.action === 'snooze') {
			const response = await fetch('/api/vsmm/reminders/snooze', {
				method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uid, reminderId })
			}).catch((): undefined => undefined);
			if (response?.ok) {
				const channel = new BroadcastChannel('htools.vsmm.reminders');
				channel.postMessage('updated');
				channel.close();
				return;
			}
			// Open the note when snoozing fails, so the reminder is not lost silently.
		}
		const windows = await (self as any).clients.matchAll({ type: 'window', includeUncontrolled: true });
		const client = windows.find((window: any) => new URL(window.url).pathname === '/');
		if (client) {
			await client.focus();
			client.postMessage({ type: 'vsmm-reminder-open', uid });
			return;
		}
		const url = new URL('/', self.location.origin);
		url.searchParams.set('reminder', uid);
		await (self as any).clients.openWindow(url.href);
	})());
});

self.addEventListener('fetch', (event: any) => {
	const req = event.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;
	if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) return;

	event.respondWith(
		fetch(req, { cache: 'no-store' })
			.then(response => {
				if (response.ok) {
					const clone = response.clone();
					caches.open(CACHE_NAME).then(cache => cache.put(req, clone)).catch((): undefined => undefined);
				}
				return response;
			})
			.catch(() => caches.match(req).then(cached => cached || caches.match('/index.html')))
	);
});
