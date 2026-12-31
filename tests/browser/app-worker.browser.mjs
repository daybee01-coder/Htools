import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp, until } from '../helpers/app.mjs';

const REMINDER = 'c'.repeat(32);

async function openWithWorker(t) {
	const app = await openApp(t, { context: { serviceWorkers: 'allow' }, expectErrors: true, prepare: async app => { app.note = (await app.api('POST', '/api/vsmm/notes', { name: '약속', format: 'text', content: '병원 가기' })).data; } });
	const { page, context } = app;
	await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
	await until(async () => await page.evaluate(() => Boolean(navigator.serviceWorker.controller)));
	const [worker] = context.serviceWorkers();
	return Object.assign(app, { worker });
}

test('[C3-2] 연결이 끊겨도 화면을 열고, API 응답은 저장해 두지 않는다', async t => {
	const { page, context, worker } = await openWithWorker(t);
	await page.reload();
	await page.waitForLoadState('networkidle');
	const cached = await worker.evaluate(async () => (await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(request => new URL(request.url).pathname)))).flat());
	assert.ok(cached.length > 0);
	assert.deepEqual(cached.filter(path => /^\/(api|ws)\//.test(path)), []);
	await context.setOffline(true);
	await page.goto(new URL('/?reminder=x', page.url()).href);
	assert.equal(await page.title(), 'Htools');
	assert.equal(await page.evaluate(() => fetch('/api/auth/status').then(() => 'ok', () => 'failed')), 'failed', '오래된 API 응답을 주지 않는다');
});

test('[C3-2] 새 버전이 켜지면 이전 버전의 캐시만 지운다', async t => {
	const { worker } = await openWithWorker(t);
	const [before, after] = await worker.evaluate(async () => {
		const before = await caches.keys();
		await caches.open('htools-shell-이전');
		const pending = [];
		self.dispatchEvent(Object.assign(new Event('activate'), { waitUntil: promise => pending.push(promise) }));
		await Promise.all(pending);
		return [before, await caches.keys()];
	});
	assert.equal(before.length, 1);
	assert.deepEqual(after, before);
});

for (const [name, action, broken] of [['누르면 그 메모를 연다', '', false], ['미루기를 누르면 1시간 뒤로 잡는다', 'snooze', false], ['미루지 못하면 메모를 연다', 'snooze', true]]) {
	test(`[C3-2][N6-2] 알림을 ${name}`, async t => {
		const { page, worker, note, api, instance } = await openWithWorker(t);
		await instance.vsmm.writeReminders([[note.uid, Date.now() - 1000, REMINDER, true, null]]);
		if (broken) await instance.vsmm.writeReminders([]);
		await worker.evaluate(async ([uid, reminderId, action]) => {
			const pending = [];
			// 창 앞으로 가져오기는 실제 사용자의 클릭에서만 허용된다.
			WindowClient.prototype.focus = async function () { return this; };
			const event = new Event('notificationclick');
			Object.assign(event, { action, notification: { tag: `vsmm-reminder-${uid}-${reminderId}`, data: { uid, reminderId }, close() {} }, waitUntil: promise => pending.push(Promise.resolve(promise).catch(() => {})) });
			self.dispatchEvent(event);
			await Promise.race([Promise.all(pending), new Promise(done => setTimeout(done, 3000))]);
		}, [note.uid, REMINDER, action]);
		if (action && !broken) {
			const { nextNotificationAt } = (await api('GET', '/api/vsmm/reminders')).data;
			assert.ok(Math.abs(nextNotificationAt - Date.now() - 3_600_000) < 20_000);
		} else {
			await until(async () => await page.locator('.vsmm-pane-stage textarea').inputValue().catch(() => '') === '병원 가기');
		}
	});
}
