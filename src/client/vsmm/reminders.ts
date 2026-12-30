import { api } from '../core/api.ts';
import { qs, qsa } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { switchTab } from '../layout/navigation.ts';
import { toast } from '../ui/toast.ts';
import { openVsmmNote } from './note-tabs.ts';
import { loadVsmmTree } from './tree.ts';

export let vsmmReminderTimer: any;
export let vsmmReminderStartupCheck: any;
let refreshingVsmmReminders = false;
let refreshVsmmRemindersAgain = false;
export const vsmmReminderChannel = 'BroadcastChannel' in window ? new BroadcastChannel('htools.vsmm.reminders') : null;

export function vsmmReminderActions(owner: any, persistNote: () => Promise<any>) {
	const uid = owner.note.uid;
	let pendingSave = Promise.resolve();
	let reading: any;
	return {
		async read(reminderId: string) {
			await pendingSave;
			reading ??= api('/api/vsmm/reminders').finally(() => { reading = undefined; });
			const { reminders, completedReminders = [] } = await reading;
			const matches = ([noteUid, , id = 'legacy']: any[]) => noteUid === uid && id === reminderId;
			return (reminders.find(matches) ?? completedReminders.find(matches))?.[1] ?? null;
		},
		save(reminderId: string, dueAt: number) {
			const save = pendingSave.then(async () => {
				if (dueAt !== null) {
					await owner.savingPromise;
					if (owner.bn && owner.bn.getSerializedContent() !== owner.note.content) await persistNote();
				}
				await api('/api/vsmm/reminders', { method: 'PUT', body: { uid, reminderId, dueAt } });
				vsmmReminderChannel?.postMessage('updated');
				void refreshVsmmReminders();
			});
			pendingSave = save.catch((): undefined => undefined);
			return save;
		},
		reportError(error: any) {
			toast(error.message);
		},
		allowBrowserNotifications: 'Notification' in window && 'serviceWorker' in navigator
	};
}

export async function refreshVsmmReminders() {
	if (!state.auth.unlocked) return;
	if (refreshingVsmmReminders) {
		refreshVsmmRemindersAgain = true;
		return;
	}
	clearTimeout(vsmmReminderTimer);
	refreshingVsmmReminders = true;
	const startupCheck = vsmmReminderStartupCheck;
	let delay;
	try {
		const { nextNotificationAt: next, serverTime } = await api('/api/vsmm/reminders');
		if (next !== null && next <= serverTime && state.auth.unlocked) {
			const { notifications } = await api('/api/vsmm/reminders/due', { method: 'POST', body: {} });
			for (const reminder of notifications) {
				void showVsmmReminder(reminder, startupCheck !== undefined);
			}
			delay = 0;
		} else if (next !== null) {
			delay = Math.min(next - serverTime, 2_147_483_647);
		}
		if (vsmmReminderStartupCheck === startupCheck) vsmmReminderStartupCheck = undefined;
	} catch {
		delay = 30_000;
	} finally {
		refreshingVsmmReminders = false;
		if (refreshVsmmRemindersAgain) delay = 0;
		refreshVsmmRemindersAgain = false;
		if (state.auth.unlocked && delay !== undefined) {
			vsmmReminderTimer = setTimeout(refreshVsmmReminders, delay);
		}
	}
}

export async function openRemindedVsmmNote(uid: string) {
	if (!state.auth.unlocked) return;
	try {
		await loadVsmmTree();
		const note = [...state.vsmm.noteById.values()].find(item => item.uid === uid);
		if (!note) {
			toast('알림에 연결된 메모를 찾을 수 없습니다.');
			return;
		}
		switchTab('vsmm');
		await openVsmmNote(note.id);
	} catch (error) {
		toast(error.message);
	}
}

async function showVsmmReminder({ uid, name, reminderId, dueAt, text }: any, preferBrowserNotification: boolean) {
	if (!state.auth.unlocked) return;
	const due = new Date(dueAt);
	const pad = (value: any) => String(value).padStart(2, '0');
	const dueLabel = `${due.getFullYear()}.${pad(due.getMonth() + 1)}.${pad(due.getDate())} ${pad(due.getHours())}:${pad(due.getMinutes())}`;
	if ((preferBrowserNotification || document.hidden) && window.Notification?.permission === 'granted') {
		try {
			const registration = await navigator.serviceWorker?.getRegistration();
			if (!state.auth.unlocked) return;
			if (registration?.active) {
				await registration.showNotification(`${name} · ${dueLabel}`, {
					body: text, icon: '/icons/icon-192.png', tag: `vsmm-reminder-${uid}-${reminderId}`, data: { uid, reminderId },
					actions: [{ action: 'snooze', title: '1시간 뒤 다시 알림' }]
				} as NotificationOptions);
				return;
			}
		} catch { /* Use the in-app notification when browser delivery fails. */ }
	}
	const card = document.createElement('div');
	card.className = 'vsmm-reminder-card';
	card.innerHTML = `
		<div class="vsmm-reminder-heading"><span class="vsmm-reminder-name"></span><time class="vsmm-reminder-due"></time></div>
		<div class="vsmm-reminder-text"></div>
		<div class="btn-row">
			<button type="button" class="btn small">1시간 뒤 다시 알림</button>
			<button type="button" class="btn small primary">메모 열기</button>
			<button type="button" class="btn small">닫기</button>
		</div>`;
	qs('.vsmm-reminder-name', card).textContent = name;
	qs('.vsmm-reminder-due', card).textContent = dueLabel;
	const textElement = qs('.vsmm-reminder-text', card);
	textElement.textContent = text;
	textElement.hidden = !text;
	const [snooze, open, dismiss] = qsa('button', card);
	snooze.addEventListener('click', async () => {
		snooze.disabled = true;
		try {
			await api('/api/vsmm/reminders/snooze', { method: 'POST', body: { uid, reminderId } });
			card.remove();
			vsmmReminderChannel?.postMessage('updated');
			void refreshVsmmReminders();
		} catch (error) {
			snooze.disabled = false;
			toast(error.message);
		}
	});
	open.addEventListener('click', () => {
		card.remove();
		void openRemindedVsmmNote(uid);
	});
	dismiss.addEventListener('click', () => card.remove());
	qs('#vsmm-reminder-notifications').prepend(card);
}

export function setVsmmReminderStartupCheck(value: any) {
	vsmmReminderStartupCheck = value;
	return value;
}
