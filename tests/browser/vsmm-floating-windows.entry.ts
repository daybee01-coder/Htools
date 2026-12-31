// vsmm-floating-windows.browser.mjs가 앱과 같은 state를 공유하도록, 필요한 모듈을 한 번들로 묶는 진입점.
export { setTabSwitchHandlers, switchTab } from '../../src/client/layout/navigation.ts';
export { wireVsmmEvents } from '../../src/client/vsmm/events.ts';
export {
	closeAllVsmmFloatingWindows,
	openVsmmFloatingWindow,
	syncVsmmFloatingWindowAfterExternalSave
} from '../../src/client/vsmm/floating-windows.ts';
export { openVsmmNote, reloadVsmmNote } from '../../src/client/vsmm/note-tabs.ts';
export { loadVsmmTree } from '../../src/client/vsmm/tree.ts';
