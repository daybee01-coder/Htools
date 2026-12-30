import { api } from '../core/api.ts';
import { copyTextToClipboard } from '../core/clipboard.ts';
import { qs } from '../core/dom.ts';
import { state } from '../core/state.ts';
import { addSqlTab } from './sql-tabs.ts';
import { connectDbProfile, dbRpc } from './tree.ts';
import { openModal } from '../ui/modal.ts';
import { toast } from '../ui/toast.ts';
import { bridgeApi, resolveDbProfileForLocalBridge } from '../vssh/local-bridge.ts';
import type { DbObjectRef, DbProfile } from '../../shared/db/types.ts';

function buildClientDropPreviewSql(obj: any, dialect: string) {
	const q = (name: string) => (dialect === 'mysql' || dialect === 'mariadb')
		? `\`${String(name).replace(/`/g, '``')}\``
		: `"${String(name).replace(/"/g, '""')}"`;
	const qual = (s: any, n: any) => (s ? `${q(s)}.${q(n)}` : q(n));
	if (obj.kind === 'index') {
		return (dialect === 'mysql' || dialect === 'mariadb')
			? `DROP INDEX ${q(obj.name)} ON ${qual(obj.schema, obj.table)};`
			: `DROP INDEX ${qual(obj.schema, obj.name)};`;
	}
	const kw = obj.kind === 'materialized-view' ? 'MATERIALIZED VIEW' : String(obj.kind || 'TABLE').toUpperCase();
	const args = (dialect === 'postgres' && (obj.kind === 'function' || obj.kind === 'procedure') && typeof obj.dropArguments === 'string')
		? `(${obj.dropArguments})`
		: '';
	return `DROP ${kw} ${qual(obj.schema, obj.name)}${args};`;
}

export async function extractAndOpenDdl(profile: DbProfile, objects: DbObjectRef[], mode = 'tab') {
	if (!profile || !objects?.length) return;
	try {
		toast(`DDL 추출 중 (${objects.length}개)...`);
		const res = await dbRpc(profile, '/api/dbconn/objects/ddl', '/api/db/objects/ddl', { objects });
		const ddl = res.ddl || '';
		if (!ddl.trim()) {
			toast('추출된 DDL이 없습니다.');
			return;
		}
		if (mode === 'copy') {
			await copyTextToClipboard(ddl);
			toast(`${objects.length}개 객체의 DDL을 클립보드에 복사했습니다.`);
		} else {
			const title = objects.length === 1 ? `DDL_${objects[0].name}` : `DDL_${objects.length}개_객체`;
			await addSqlTab(ddl, profile.id, title);
			toast(`${objects.length}개 객체의 DDL을 새 SQL 탭에 열었습니다.`);
		}
	} catch (err) {
		toast(`DDL 추출 실패: ${err.message}`);
	}
}

export async function generateTableDmlQuery(profile: DbProfile, objRef: DbObjectRef, mode = 'select') {
	const key = `${profile.id}::${objRef.schema}.${objRef.name}`;
	let cols = state.dbconn.columnsCache.get(key);
	if (!cols) {
		try {
			if (profile.useLocalBridge) {
				const decrypted = await resolveDbProfileForLocalBridge(profile.id);
				({ columns: cols } = await bridgeApi('/api/db/columns', { method: 'POST', body: { profile: decrypted, schema: objRef.schema, table: objRef.name } }));
			} else {
				({ columns: cols } = await api(`/api/dbconn/columns?profileId=${encodeURIComponent(profile.id)}&schema=${encodeURIComponent(objRef.schema)}&table=${encodeURIComponent(objRef.name)}`));
			}
			state.dbconn.columnsCache.set(key, cols || []);
		} catch {
			cols = [];
		}
	}
	const qualified = objRef.schema ? `${objRef.schema}.${objRef.name}` : objRef.name;
	const colNames = (cols || []).map(c => c.name);
	let sql;
	if (mode === 'insert') {
		const colsPart = colNames.length ? colNames.join(', ') : 'col1, col2';
		const valsPart = colNames.length ? colNames.map(c => `/* ${c} */ ''`).join(', ') : "'', ''";
		sql = `INSERT INTO ${qualified} (${colsPart})\nVALUES (${valsPart});`;
	} else {
		const colsPart = colNames.length ? colNames.join(',\n       ') : '*';
		sql = `SELECT ${colsPart}\n  FROM ${qualified};`;
	}
	await addSqlTab(sql, profile.id, `${mode.toUpperCase()}_${objRef.name}`);
}

export async function dropDbObjectsWithConfirm(profile: DbProfile, objects: DbObjectRef[]) {
	if (!profile || !objects?.length) return;
	if (profile.readOnly) {
		toast('읽기 전용 연결에서는 객체를 삭제할 수 없습니다.');
		return;
	}
	const previewSql = objects.map((o: any) => buildClientDropPreviewSql(o, profile.dialect)).join('\n');
	const isProd = profile.environment === 'production';

	openModal(`객체 삭제 (${objects.length}개)`, (body: HTMLElement, close: () => void) => {
		body.innerHTML = `
			<div class="stack-gap">
				<p style="margin:0;line-height:1.5;font-size:12.5px">
					<strong>${profile.name}</strong> 연결에서 다음 <strong>${objects.length}개</strong> 객체를 영구 삭제(DROP)합니다. 이 작업은 되돌릴 수 없습니다.
				</p>
				<pre class="db-drop-preview"></pre>
				${isProd ? `<label class="field"><span style="color:var(--vscode-errorForeground)">운영 DB 보호: 계속하려면 아래에 <code>DROP</code> 을 입력하세요.</span><input id="db-drop-confirm-input" type="text" placeholder="DROP" autocomplete="off"></label>` : ''}
				<div class="btn-row" style="justify-content:flex-end">
					<button type="button" class="btn" id="m-cancel">취소</button>
					<button type="button" class="btn danger" id="m-drop" ${isProd ? 'disabled' : ''}>영구 삭제 실행</button>
				</div>
			</div>`;
		qs('.db-drop-preview', body).textContent = previewSql;
		qs('#m-cancel', body).addEventListener('click', close);
		const dropBtn = qs('#m-drop', body);
		if (isProd) {
			const input = qs('#db-drop-confirm-input', body);
			input.addEventListener('input', () => { dropBtn.disabled = input.value.trim().toUpperCase() !== 'DROP'; });
			setTimeout(() => input.focus(), 20);
		}
		dropBtn.addEventListener('click', async () => {
			dropBtn.disabled = true;
			dropBtn.textContent = '삭제 중...';
			try {
				const res = await dbRpc(profile, '/api/dbconn/objects/drop', '/api/db/objects/drop', { objects });
				close();
				state.dbconn.selectedObjects.clear();
				state.dbconn.lastSelectedObjectKey = null;
				toast(`${res.dropped}개 객체를 삭제했습니다.`);
				await connectDbProfile(profile, { expand: true, forceReload: true, selectActive: profile.id === state.dbconn.activeProfileId });
			} catch (err) {
				dropBtn.disabled = false;
				dropBtn.textContent = '영구 삭제 실행';
				toast(`삭제 실패: ${err.message}`);
			}
		});
	});
}

export async function openDbObjectDetailModal(profile: DbProfile, ref: any) {
	if (!profile || !ref) return;
	openModal(`객체 상세 — ${ref.schema ? `${ref.schema}.` : ''}${ref.name}`, (body: HTMLElement, close: () => void) => {
		body.innerHTML = '<p class="muted pad-sm">객체 정보를 불러오는 중...</p>';
		void (async () => {
			try {
				const detail = await dbRpc(profile, '/api/dbconn/objects/detail', '/api/db/objects/detail', { ref });
				const tabs: any[] = [];
				if (detail.columns?.length) tabs.push({ id: 'columns', label: `컬럼 (${detail.columns.length})` });
				if (detail.indexes?.length) tabs.push({ id: 'indexes', label: `인덱스 (${detail.indexes.length})` });
				if (detail.foreignKeys?.length || detail.referencedBy?.length) {
					tabs.push({ id: 'fks', label: `외래 키 (${(detail.foreignKeys?.length || 0) + (detail.referencedBy?.length || 0)})` });
				}
				if (detail.attributes?.length) tabs.push({ id: 'attrs', label: `속성 (${detail.attributes.length})` });
				tabs.push({ id: 'ddl', label: detail.definitionIsApproximate ? 'DDL (근사)' : 'DDL' });

				let activeDetailTab = tabs[0].id;
				const renderDetail = () => {
					body.replaceChildren();
					const tabBar = document.createElement('div');
					tabBar.className = 'db-detail-tabs';
					for (const t of tabs) {
						const btn = document.createElement('button');
						btn.type = 'button';
						btn.className = 'db-detail-tab' + (t.id === activeDetailTab ? ' active' : '');
						btn.textContent = t.label;
						btn.addEventListener('click', () => { activeDetailTab = t.id; renderDetail(); });
						tabBar.append(btn);
					}
					body.append(tabBar);

					const pane = document.createElement('div');
					pane.className = 'db-detail-pane';

					if (activeDetailTab === 'columns') {
						const tbl = document.createElement('table');
						tbl.className = 'db-detail-table';
						tbl.innerHTML = '<thead><tr><th>이름</th><th>타입</th><th>NULL</th><th>PK</th><th>기본값</th><th>코멘트</th></tr></thead><tbody></tbody>';
						const tb = qs('tbody', tbl);
						for (const c of detail.columns || []) {
							const tr = document.createElement('tr');
							[c.name, c.typeName, c.nullable ? 'YES' : 'NO', c.isPrimaryKey ? 'PK' : '', c.defaultValue ?? '', c.comment ?? ''].forEach(v => {
								const td = document.createElement('td');
								td.textContent = String(v);
								tr.append(td);
							});
							tb.append(tr);
						}
						pane.append(tbl);
					} else if (activeDetailTab === 'indexes') {
						const tbl = document.createElement('table');
						tbl.className = 'db-detail-table';
						tbl.innerHTML = '<thead><tr><th>인덱스명</th><th>UNIQUE</th><th>컬럼</th></tr></thead><tbody></tbody>';
						const tb = qs('tbody', tbl);
						for (const idx of detail.indexes || []) {
							const tr = document.createElement('tr');
							[idx.name, idx.unique ? 'UNIQUE' : '', (idx.columns || []).join(', ')].forEach(v => {
								const td = document.createElement('td');
								td.textContent = String(v);
								tr.append(td);
							});
							tb.append(tr);
						}
						pane.append(tbl);
					} else if (activeDetailTab === 'fks') {
						const tbl = document.createElement('table');
						tbl.className = 'db-detail-table';
						tbl.innerHTML = '<thead><tr><th>방향</th><th>제약명</th><th>컬럼</th><th>참조 대상</th><th>ON DELETE</th></tr></thead><tbody></tbody>';
						const tb = qs('tbody', tbl);
						const pushFks = (dirLabel: string, list: any[]) => {
							for (const fk of list || []) {
								const tr = document.createElement('tr');
								[dirLabel, fk.name, `${fk.table}(${(fk.columns || []).join(', ')})`, `${fk.referencedSchema}.${fk.referencedTable}(${(fk.referencedColumns || []).join(', ')})`, fk.onDelete || ''].forEach(v => {
									const td = document.createElement('td');
									td.textContent = String(v);
									tr.append(td);
								});
								tb.append(tr);
							}
						};
						pushFks('참조 →', detail.foreignKeys);
						pushFks('← 피참조', detail.referencedBy);
						pane.append(tbl);
					} else if (activeDetailTab === 'attrs') {
						const tbl = document.createElement('table');
						tbl.className = 'db-detail-table';
						tbl.innerHTML = '<thead><tr><th>항목</th><th>값</th></tr></thead><tbody></tbody>';
						const tb = qs('tbody', tbl);
						for (const a of detail.attributes || []) {
							const tr = document.createElement('tr');
							const td1 = document.createElement('td'); td1.textContent = a.label;
							const td2 = document.createElement('td'); td2.textContent = a.value;
							tr.append(td1, td2);
							tb.append(tr);
						}
						pane.append(tbl);
					} else {
						const pre = document.createElement('pre');
						pre.className = 'db-detail-ddl';
						pre.textContent = detail.definition || '-- DDL 정보를 가져올 수 없습니다.';
						pane.append(pre);
					}
					body.append(pane);

					if (detail.notes?.length) {
						const note = document.createElement('p');
						note.className = 'muted';
						note.style.cssText = 'margin:8px 0 0;font-size:11.5px';
						note.textContent = detail.notes.join(' · ');
						body.append(note);
					}

					const footer = document.createElement('div');
					footer.className = 'btn-row';
					footer.style.cssText = 'justify-content:flex-end;margin-top:10px';
					if (detail.definition) {
						const copyBtn = document.createElement('button');
						copyBtn.type = 'button';
						copyBtn.className = 'btn small';
						copyBtn.textContent = 'DDL 복사';
						copyBtn.addEventListener('click', () => { void copyTextToClipboard(detail.definition); toast('DDL을 클립보드에 복사했습니다.'); });
						const openBtn = document.createElement('button');
						openBtn.type = 'button';
						openBtn.className = 'btn small primary';
						openBtn.textContent = '새 SQL 탭으로 열기';
						openBtn.addEventListener('click', () => { close(); void addSqlTab(detail.definition, profile.id, `DDL_${ref.name}`); });
						footer.append(copyBtn, openBtn);
					}
					const closeBtn = document.createElement('button');
					closeBtn.type = 'button';
					closeBtn.className = 'btn small';
					closeBtn.textContent = '닫기';
					closeBtn.addEventListener('click', close);
					footer.append(closeBtn);
					body.append(footer);
				};
				renderDetail();
			} catch (err) {
				body.innerHTML = `<p class="form-error pad-sm">${err.message}</p>`;
			}
		})();
	});
}
