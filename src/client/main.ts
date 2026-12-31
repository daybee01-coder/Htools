/* Htools 화면 진입점. 테마, PWA, 이벤트를 연결한 뒤 인증 상태를 확인한다. */

// 터미널 엔진은 다른 모듈보다 먼저 초기화한다(?terminal=ghostty일 때 top-level await).
import './vssh/terminal-engine.ts';
import { bootAuth } from './auth/auth.ts';
import { wireDbconnEvents } from './dbconn/events.ts';
import { wireHaintEvents } from './haint/workspace.ts';
import { wireShellEvents } from './layout/events.ts';
import { initPwa } from './layout/pwa.ts';
import { initTheme } from './layout/theme.ts';
import { wireSettingsEvents } from './settings/events.ts';
import { wireLocalExplorerEvents } from './sftp/events.ts';
import { toast } from './ui/toast.ts';
import { wireVsmmEvents, wireConverterEvents } from './vsmm/events.ts';
import { wireVsshEvents } from './vssh/events.ts';

initTheme();
initPwa();
wireShellEvents();
wireVsmmEvents();
wireConverterEvents();
wireVsshEvents();
wireLocalExplorerEvents();
wireDbconnEvents();
wireHaintEvents();
wireSettingsEvents();
bootAuth().catch((err: any) => toast(err.message));
