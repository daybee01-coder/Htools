import { executeWithDbProfile } from './execute.ts';
import { extractObjectDdl } from './object-ddl.ts';
import { getDbColumns, listTableForeignKeys, listTableIndexes } from './table-metadata.ts';
import type { DbObjectDetail, DbObjectRef, DbProfile } from './types.ts';

function formatBytesText(val: any) {
	const n = Number(val);
	if (!Number.isFinite(n) || n < 0) return null;
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	let size = n;
	let idx = 0;
	while (size >= 1024 && idx < units.length - 1) { size /= 1024; idx++; }
	return `${idx === 0 ? Math.round(size) : size.toFixed(size >= 100 ? 0 : 1)} ${units[idx]}`;
}

function formatCountText(val: any) {
	if (val === null || val === undefined || val === '') return null;
	const n = Number(val);
	return Number.isFinite(n) ? Math.round(n).toLocaleString() : null;
}

function buildAttributesList(pairs: [string, any][]) {
	const out: DbObjectDetail['attributes'] = [];
	for (const [label, value] of pairs) {
		if (value === null || value === undefined) continue;
		const text = typeof value === 'boolean' ? (value ? '예' : '아니오') : String(value).trim();
		if (text) out.push({ label, value: text });
	}
	return out;
}

export async function getDbObjectDetail(profile: DbProfile, ref: DbObjectRef) {
	const dialect = profile.dialect;
	const { kind, schema, name } = ref;
	const isRelation = kind === 'table' || kind === 'view' || kind === 'materialized-view';
	const notes: string[] = [];
	const detail: DbObjectDetail = {
		ref,
		dialect,
		attributes: [],
		columns: undefined,
		indexes: undefined,
		foreignKeys: undefined,
		referencedBy: undefined,
		definition: '',
		definitionIsApproximate: false,
		notes
	};

	if (isRelation) {
		try { detail.columns = await getDbColumns(profile, schema, name); } catch (e) { notes.push(`컬럼 조회 실패: ${e.message}`); }
		try { detail.indexes = await listTableIndexes(profile, schema, name); } catch { notes.push('인덱스 정보를 읽지 못했습니다.'); }
		try {
			detail.foreignKeys = await listTableForeignKeys(profile, schema, name, 'outgoing');
			detail.referencedBy = await listTableForeignKeys(profile, schema, name, 'incoming');
		} catch { notes.push('외래 키 정보를 읽지 못했습니다.'); }
	}

	// Attributes
	try {
		if (dialect === 'mysql' || dialect === 'mariadb') {
			if (isRelation) {
				const res = await executeWithDbProfile(
					profile,
					`SELECT ENGINE, TABLE_ROWS, DATA_LENGTH, INDEX_LENGTH, TABLE_COLLATION, CREATE_TIME, UPDATE_TIME, TABLE_COMMENT
					 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
					1,
					[schema, name]
				);
				const r = res.rows[0];
				if (r) {
					detail.attributes = buildAttributesList([
						['엔진', r[0]], ['예상 행 수', formatCountText(r[1])], ['데이터 크기', formatBytesText(r[2])],
						['인덱스 크기', formatBytesText(r[3])], ['콜레이션', r[4]], ['생성', r[5]], ['마지막 변경', r[6]], ['코멘트', r[7]]
					]);
				}
			} else if (kind === 'function' || kind === 'procedure') {
				const res = await executeWithDbProfile(
					profile,
					`SELECT ROUTINE_TYPE, DTD_IDENTIFIER, IS_DETERMINISTIC, SECURITY_TYPE, CREATED, LAST_ALTERED
					 FROM INFORMATION_SCHEMA.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_NAME = ?`,
					1,
					[schema, name]
				);
				const r = res.rows[0];
				if (r) detail.attributes = buildAttributesList([['종류', r[0]], ['반환 타입', r[1]], ['결정적', r[2]], ['보안', r[3]], ['생성', r[4]], ['수정', r[5]]]);
			}
		} else if (dialect === 'postgres') {
			if (kind === 'sequence') {
				const res = await executeWithDbProfile(profile, `SELECT last_value, start_value, increment_by, min_value, max_value, cache_size, cycle FROM pg_catalog.pg_sequences WHERE schemaname = $1 AND sequencename = $2`, 1, [schema, name]);
				const r = res.rows[0];
				if (r) detail.attributes = buildAttributesList([['마지막 값', r[0]], ['시작값', r[1]], ['증가치', r[2]], ['최솟값', r[3]], ['최댓값', r[4]], ['캐시', r[5]], ['순환', r[6]]]);
			} else if (kind === 'function' || kind === 'procedure') {
				const res = await executeWithDbProfile(profile, `SELECT pg_get_function_result(p.oid), l.lanname, pg_get_userbyid(p.proowner) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace JOIN pg_catalog.pg_language l ON l.oid = p.prolang WHERE n.nspname = $1 AND p.proname = $2 LIMIT 1`, 1, [schema, name]);
				const r = res.rows[0];
				if (r) detail.attributes = buildAttributesList([['반환 타입', r[0]], ['언어', r[1]], ['소유자', r[2]]]);
			} else {
				const res = await executeWithDbProfile(profile, `SELECT pg_get_userbyid(c.relowner), pg_size_pretty(pg_total_relation_size(c.oid)), CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples END, COALESCE(t.spcname, 'pg_default') FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_catalog.pg_tablespace t ON t.oid = c.reltablespace WHERE n.nspname = $1 AND c.relname = $2`, 1, [schema, name]);
				const r = res.rows[0];
				if (r) detail.attributes = buildAttributesList([['소유자', r[0]], ['전체 크기', r[1]], ['예상 행 수', formatCountText(r[2])], ['테이블스페이스', r[3]]]);
			}
		} else if (dialect === 'oracle') {
			if (kind === 'sequence') {
				const res = await executeWithDbProfile(profile, `SELECT LAST_NUMBER, MIN_VALUE, MAX_VALUE, INCREMENT_BY, CYCLE_FLAG, CACHE_SIZE FROM ALL_SEQUENCES WHERE SEQUENCE_OWNER = :1 AND SEQUENCE_NAME = :2`, 1, [schema, name]);
				const r = res.rows[0];
				if (r) detail.attributes = buildAttributesList([['다음 값', r[0]], ['최솟값', r[1]], ['최댓값', r[2]], ['증가치', r[3]], ['순환', r[4]], ['캐시', r[5]]]);
			} else {
				const attrs = [];
				if (kind === 'table' || kind === 'materialized-view') {
					const tRes = await executeWithDbProfile(profile, `SELECT TABLESPACE_NAME, NUM_ROWS, LAST_ANALYZED, PARTITIONED, TEMPORARY FROM ALL_TABLES WHERE OWNER = :1 AND TABLE_NAME = :2`, 1, [schema, name]).catch(() => ({ rows: [] as any[] }));
					const tr = tRes.rows[0];
					if (tr) {
						attrs.push(...buildAttributesList([['테이블스페이스', tr[0]], ['통계상 행 수', formatCountText(tr[1])], ['마지막 분석', tr[2]], ['파티션', tr[3]], ['임시 테이블', tr[4]]]));
					}
				}
				const res = await executeWithDbProfile(profile, `SELECT OBJECT_TYPE, STATUS, CREATED, LAST_DDL_TIME FROM ALL_OBJECTS WHERE OWNER = :1 AND OBJECT_NAME = :2 AND ROWNUM = 1`, 1, [schema, name]);
				const r = res.rows[0];
				if (r) attrs.push(...buildAttributesList([['종류', r[0]], ['상태', r[1]], ['생성', r[2]], ['마지막 DDL', r[3]]]));
				detail.attributes = attrs;
			}
		}
	} catch { /* optional attributes */ }

	try {
		const { ddl, approximate } = await extractObjectDdl(profile, ref);
		detail.definition = ddl || '';
		detail.definitionIsApproximate = Boolean(approximate);
	} catch (e) {
		notes.push(`DDL 조회 실패: ${e.message}`);
	}

	return detail;
}
