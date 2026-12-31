import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp, until } from '../helpers/app.mjs';

const ID = 'b'.repeat(32);

/** 이미 시간이 지난 알림이 걸린 메모로 연다. */
const openDue = (t, count = 1) => openApp(t, {
	prepare: async app => {
		app.notes = [];
		for (let index = 0; index < count; index++) {
			app.notes.push((await app.api('POST', '/api/vsmm/notes', { name: `약속 ${index + 1}`, format: 'text', content: '병원 가기' })).data);
		}
		await app.instance.vsmm.writeReminders(app.notes.map((note, index) => [note.uid, Date.now() - 60_000 * (index + 1), ID, false, null]));
	}
});

test('[N6-2] 때가 된 알림 카드에서 메모를 열고 닫는다', async t => {
	const { page } = await openDue(t, 2);
	const cards = page.locator('.vsmm-reminder-card');
	await until(async () => await cards.count() === 2);
	await cards.filter({ hasText: '약속 1' }).getByText('닫기').click();
	assert.equal(await cards.count(), 1);
	await page.click('.activitybar [data-tab="settings"]');
	await cards.getByText('메모 열기').click();
	await until(async () => await page.locator('.vsmm-pane-stage textarea').inputValue().catch(() => '') === '병원 가기');
	assert.equal(await cards.count(), 0);
	await page.reload();
	await page.locator('#vsmm-tree .tree-row').first().waitFor();
	await page.waitForTimeout(300);
	assert.equal(await cards.count(), 0, '이미 알린 것은 다시 알리지 않는다');
});

test('[N6-2] 미루면 1시간 뒤로 잡고, 실패하면 카드를 남긴다', async t => {
	const { page, api, toast } = await openDue(t);
	const card = page.locator('.vsmm-reminder-card');
	await card.waitFor();
	await page.route('**/api/vsmm/reminders/snooze', route => route.fulfill({ status: 500, json: { error: '저장 실패' } }), { times: 1 });
	await card.getByText('1시간 뒤 다시 알림').click();
	await toast('저장 실패');
	assert.ok(await card.isVisible());
	await card.getByText('1시간 뒤 다시 알림').click();
	await card.waitFor({ state: 'detached' });
	const { nextNotificationAt } = (await api('GET', '/api/vsmm/reminders')).data;
	assert.ok(Math.abs(nextNotificationAt - Date.now() - 3_600_000) < 20_000);
});

test('[N6-2] 열려 있는 동안 때가 되면 카드가 나온다', async t => {
	const { page, instance, api } = await openApp(t);
	const note = (await api('POST', '/api/vsmm/notes', { name: '곧', format: 'text' })).data;
	await instance.vsmm.writeReminders([[note.uid, Date.now() + 1500, ID, false, null]]);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await page.waitForTimeout(300);
	assert.equal(await page.locator('.vsmm-reminder-card').count(), 0);
	await page.locator('.vsmm-reminder-card', { hasText: '곧' }).waitFor();
});

test('[N6-2] 삭제된 메모의 알림을 열면 안내만 한다', async t => {
	const { page, notes, api, toast } = await openDue(t);
	const card = page.locator('.vsmm-reminder-card');
	await card.waitFor();
	await api('POST', '/api/vsmm/notes/delete', { ids: [notes[0].id] });
	await card.getByText('메모 열기').click();
	await toast('알림에 연결된 메모를 찾을 수 없습니다.');
	assert.equal(await page.locator('.vsmm-pane-stage').count(), 0);
});
