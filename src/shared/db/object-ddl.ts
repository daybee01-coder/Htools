import { executeWithDbProfile } from './execute.ts';
import { quoteIdentifier, quoteQualified } from './identifiers.ts';
import { getDbColumns, listTableForeignKeys, listTableIndexes } from './table-metadata.ts';
import type { DbColumn, DbObjectRef, DbProfile } from './types.ts';

export function buildApproximateTableDdl(ref: DbObjectRef, columns: DbColumn[] = [], indexes: any[] = [], foreignKeys: any[] = [], dialect = 'postgres') {
	if (!columns.length) return '';
	const lines = [`CREATE TABLE ${quoteQualified(ref.schema, ref.name, dialect)} (`];
	const body = [];
	for (const col of columns) {
		let line = `  ${quoteIdentifier(col.name, dialect)} ${col.typeName}`;
		if (col.defaultValue !== undefined && col.defaultValue !== null && String(col.defaultValue).trim() !== '') {
			line += ` DEFAULT ${col.defaultValue}`;
		}
		if (!col.nullable) {
			line += ' NOT NULL';
		}
		body.push(line);
	}
	const pkCols = columns.filter(c => c.isPrimaryKey);
	if (pkCols.length) {
		body.push(`  PRIMARY KEY (${pkCols.map(c => quoteIdentifier(c.name, dialect)).join(', ')})`);
	}
	for (const fk of foreignKeys || []) {
		if (!fk.columns?.length || !fk.referencedColumns?.length) continue;
		let fkLine = `  CONSTRAINT ${quoteIdentifier(fk.name, dialect)} FOREIGN KEY (${fk.columns.map((c: any) => quoteIdentifier(c, dialect)).join(', ')}) REFERENCES ${quoteQualified(fk.referencedSchema, fk.referencedTable, dialect)} (${fk.referencedColumns.map((c: any) => quoteIdentifier(c, dialect)).join(', ')})`;
		if (fk.onDelete && fk.onDelete !== 'NO ACTION') fkLine += ` ON DELETE ${fk.onDelete}`;
		if (fk.onUpdate && fk.onUpdate !== 'NO ACTION') fkLine += ` ON UPDATE ${fk.onUpdate}`;
		body.push(fkLine);
	}
	lines.push(body.join(',\n'));
	lines.push(');');

	const pkSet = new Set(pkCols.map(c => c.name.toLowerCase()));
	for (const idx of indexes || []) {
		if (!idx.columns?.length) continue;
		const isPkIdx = idx.unique && idx.columns.length === pkSet.size && idx.columns.every((c: any) => pkSet.has(c.toLowerCase()));
		if (isPkIdx || String(idx.name).toUpperCase() === 'PRIMARY') continue;
		const colExpr = idx.columns.map((c: any) => (/^[A-Za-z_][A-Za-z0-9_$]*$/.test(c) ? quoteIdentifier(c, dialect) : c)).join(', ');
		lines.push(`CREATE ${idx.unique ? 'UNIQUE ' : ''}INDEX ${quoteIdentifier(idx.name, dialect)} ON ${quoteQualified(ref.schema, ref.name, dialect)} (${colExpr});`);
	}
	return lines.join('\n');
}

export async function extractObjectDdl(profile: DbProfile, ref: DbObjectRef) {
	const dialect = profile.dialect;
	const { kind, schema, name } = ref;

	if (dialect === 'mysql' || dialect === 'mariadb') {
		if (kind === 'index') {
			const indexes = ref.table ? await listTableIndexes(profile, schema, ref.table) : [];
			const found = indexes.find(i => i.name.toLowerCase() === name.toLowerCase());
			if (found && found.columns.length) {
				const cols = found.columns.map((c: any) => quoteIdentifier(c, dialect)).join(', ');
				return { ddl: `CREATE ${found.unique ? 'UNIQUE ' : ''}INDEX ${quoteIdentifier(found.name, dialect)} ON ${quoteQualified(schema, found.table, dialect)} (${cols});`, approximate: false };
			}
			return { ddl: `-- 인덱스(${name})의 DDL을 생성할 수 없습니다.`, approximate: true };
		}
		const kwMap: Record<string, any> = { table: 'TABLE', view: 'VIEW', sequence: 'SEQUENCE', function: 'FUNCTION', procedure: 'PROCEDURE' };
		const kw = kwMap[kind];
		if (kw) {
			try {
				const res = await executeWithDbProfile(profile, `SHOW CREATE ${kw} ${quoteQualified(schema, name, dialect)}`, 10);
				const row = res.rows[0];
				if (row) {
					const colIdx = res.columns.findIndex((c: any) => /^create/i.test(c.name));
					const raw = colIdx !== -1 ? row[colIdx] : row[row.length - 1];
					if (raw) {
						const text = String(raw).trim();
						return { ddl: text.endsWith(';') ? text : `${text};`, approximate: false };
					}
				}
			} catch { /* fall through */ }
		}
		if (kind === 'table') {
			const [cols, idxs, fks] = await Promise.all([
				getDbColumns(profile, schema, name).catch((): any[] => []),
				listTableIndexes(profile, schema, name).catch((): any[] => []),
				listTableForeignKeys(profile, schema, name, 'outgoing').catch((): any[] => [])
			]);
			return { ddl: buildApproximateTableDdl(ref, cols, idxs, fks, dialect), approximate: true };
		}
		return { ddl: '', approximate: true };
	}

	if (dialect === 'postgres') {
		if (kind === 'index') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT pg_get_indexdef(c.oid)
				 FROM pg_catalog.pg_class c
				 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
				 WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('i', 'I')`,
				10,
				[schema, name]
			);
			const def = res.rows[0]?.[0] ? String(res.rows[0][0]).trim() : '';
			return { ddl: def ? (def.endsWith(';') ? def : `${def};`) : '', approximate: false };
		}
		if (kind === 'view' || kind === 'materialized-view') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT pg_get_viewdef(format('%I.%I', $1::text, $2::text)::regclass, true)`,
				10,
				[schema, name]
			);
			const body = res.rows[0]?.[0] ? String(res.rows[0][0]).trim().replace(/;+$/, '') : '';
			const prefix = kind === 'materialized-view' ? 'CREATE MATERIALIZED VIEW' : 'CREATE OR REPLACE VIEW';
			return { ddl: body ? `${prefix} ${quoteQualified(schema, name, dialect)} AS\n${body};` : '', approximate: false };
		}
		if (kind === 'sequence') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT start_value, increment_by, min_value, max_value, cache_size, cycle
				 FROM pg_catalog.pg_sequences
				 WHERE schemaname = $1 AND sequencename = $2`,
				10,
				[schema, name]
			);
			const r = res.rows[0];
			if (r) {
				const parts = [`CREATE SEQUENCE ${quoteQualified(schema, name, dialect)}`];
				if (r[1] !== null) parts.push(`  INCREMENT BY ${r[1]}`);
				if (r[2] !== null) parts.push(`  MINVALUE ${r[2]}`);
				if (r[3] !== null) parts.push(`  MAXVALUE ${r[3]}`);
				if (r[0] !== null) parts.push(`  START WITH ${r[0]}`);
				if (r[4] !== null) parts.push(`  CACHE ${r[4]}`);
				parts.push(r[5] === true || r[5] === 't' ? '  CYCLE;' : '  NO CYCLE;');
				return { ddl: parts.join('\n'), approximate: true };
			}
			return { ddl: `CREATE SEQUENCE ${quoteQualified(schema, name, dialect)};`, approximate: true };
		}
		if (kind === 'function' || kind === 'procedure') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT pg_get_functiondef(p.oid)
				 FROM pg_catalog.pg_proc p
				 JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
				 WHERE n.nspname = $1 AND p.proname = $2
				 ORDER BY p.oid`,
				20,
				[schema, name]
			);
			const defs = res.rows.map((r: any[]) => (r[0] ? String(r[0]).trim() : '')).filter(Boolean).map((d: any) => (d.endsWith(';') ? d : `${d};`));
			return { ddl: defs.join('\n\n'), approximate: false };
		}
		if (kind === 'table') {
			const [cols, idxs, fks] = await Promise.all([
				getDbColumns(profile, schema, name).catch((): any[] => []),
				listTableIndexes(profile, schema, name).catch((): any[] => []),
				listTableForeignKeys(profile, schema, name, 'outgoing').catch((): any[] => [])
			]);
			return { ddl: buildApproximateTableDdl(ref, cols, idxs, fks, dialect), approximate: true };
		}
		return { ddl: '', approximate: true };
	}

	if (dialect === 'oracle') {
		const metaTypeMap: Record<string, any> = {
			table: 'TABLE',
			view: 'VIEW',
			'materialized-view': 'MATERIALIZED_VIEW',
			index: 'INDEX',
			sequence: 'SEQUENCE',
			function: 'FUNCTION',
			procedure: 'PROCEDURE',
			package: 'PACKAGE',
			synonym: 'SYNONYM',
			type: 'TYPE'
		};
		const metaType = metaTypeMap[kind];
		if (metaType) {
			try {
				const res = await executeWithDbProfile(
					profile,
					`SELECT DBMS_METADATA.GET_DDL(:1, :2, :3) FROM DUAL`,
					10,
					[metaType, name, schema]
				);
				const raw = res.rows[0]?.[0] ? String(res.rows[0][0]).trim() : '';
				if (raw && raw !== '{}' && raw !== '[object Object]') {
					return { ddl: raw.endsWith(';') ? raw : `${raw};`, approximate: false };
				}
			} catch { /* fallback to data dictionary queries below */ }
		}
		if (kind === 'table') {
			const [cols, idxs, fks] = await Promise.all([
				getDbColumns(profile, schema, name).catch((): any[] => []),
				listTableIndexes(profile, schema, name).catch((): any[] => []),
				listTableForeignKeys(profile, schema, name, 'outgoing').catch((): any[] => [])
			]);
			return { ddl: buildApproximateTableDdl(ref, cols, idxs, fks, dialect), approximate: true };
		}
		if (kind === 'view') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT TEXT FROM ALL_VIEWS WHERE OWNER = :1 AND VIEW_NAME = :2`,
				1,
				[schema, name]
			).catch(() => ({ rows: [] as any[] }));
			const body = res.rows[0]?.[0] ? String(res.rows[0][0]).trim().replace(/;+$/, '') : '';
			if (body) return { ddl: `CREATE OR REPLACE VIEW ${quoteQualified(schema, name, dialect)} AS\n${body};`, approximate: true };
		}
		if (kind === 'materialized-view') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT QUERY FROM ALL_MVIEWS WHERE OWNER = :1 AND MVIEW_NAME = :2`,
				1,
				[schema, name]
			).catch(() => ({ rows: [] as any[] }));
			const body = res.rows[0]?.[0] ? String(res.rows[0][0]).trim().replace(/;+$/, '') : '';
			if (body) return { ddl: `CREATE MATERIALIZED VIEW ${quoteQualified(schema, name, dialect)} AS\n${body};`, approximate: true };
		}
		if (kind === 'index') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT i.TABLE_OWNER, i.TABLE_NAME, i.UNIQUENESS, c.COLUMN_NAME
				 FROM ALL_INDEXES i
				 JOIN ALL_IND_COLUMNS c ON c.INDEX_OWNER = i.OWNER AND c.INDEX_NAME = i.INDEX_NAME
				 WHERE i.OWNER = :1 AND i.INDEX_NAME = :2
				 ORDER BY c.COLUMN_POSITION`,
				200,
				[schema, name]
			).catch(() => ({ rows: [] as any[] }));
			if (res.rows.length) {
				const tOwner = String(res.rows[0][0] || schema);
				const tName = String(res.rows[0][1] || ref.table || '');
				const unique = String(res.rows[0][2] || '').toUpperCase() === 'UNIQUE';
				const cols = res.rows.map((r: any[]) => quoteIdentifier(String(r[3]), dialect)).join(', ');
				return { ddl: `CREATE ${unique ? 'UNIQUE ' : ''}INDEX ${quoteQualified(schema, name, dialect)} ON ${quoteQualified(tOwner, tName, dialect)} (${cols});`, approximate: true };
			}
		}
		if (kind === 'sequence') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT MIN_VALUE, MAX_VALUE, INCREMENT_BY, CYCLE_FLAG, CACHE_SIZE, LAST_NUMBER
				 FROM ALL_SEQUENCES WHERE SEQUENCE_OWNER = :1 AND SEQUENCE_NAME = :2`,
				1,
				[schema, name]
			).catch(() => ({ rows: [] as any[] }));
			const r = res.rows[0];
			if (r) {
				const parts = [`CREATE SEQUENCE ${quoteQualified(schema, name, dialect)}`];
				if (r[2] !== null && r[2] !== undefined) parts.push(`  INCREMENT BY ${r[2]}`);
				if (r[0] !== null && r[0] !== undefined) parts.push(`  MINVALUE ${r[0]}`);
				if (r[1] !== null && r[1] !== undefined) parts.push(`  MAXVALUE ${r[1]}`);
				if (r[5] !== null && r[5] !== undefined) parts.push(`  START WITH ${r[5]}`);
				if (Number(r[4]) > 0) parts.push(`  CACHE ${r[4]}`);
				else parts.push('  NOCACHE');
				parts.push(String(r[3]).toUpperCase() === 'Y' ? '  CYCLE;' : '  NOCYCLE;');
				return { ddl: parts.join('\n'), approximate: true };
			}
		}
		if (kind === 'function' || kind === 'procedure' || kind === 'package' || kind === 'type') {
			const srcType = kind.toUpperCase();
			const res = await executeWithDbProfile(
				profile,
				`SELECT TEXT FROM ALL_SOURCE WHERE OWNER = :1 AND NAME = :2 AND TYPE IN (:3, :4) ORDER BY TYPE, LINE`,
				5000,
				[schema, name, srcType, `${srcType} BODY`]
			).catch(() => ({ rows: [] as any[] }));
			if (res.rows.length) {
				const src = res.rows.map((r: any[]) => String(r[0] ?? '')).join('').trim();
				if (src) return { ddl: `CREATE OR REPLACE ${src}`, approximate: true };
			}
		}
		if (kind === 'synonym') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT TABLE_OWNER, TABLE_NAME, DB_LINK FROM ALL_SYNONYMS WHERE OWNER = :1 AND SYNONYM_NAME = :2`,
				1,
				[schema, name]
			).catch(() => ({ rows: [] as any[] }));
			const r = res.rows[0];
			if (r) {
				const target = `${quoteQualified(String(r[0] || ''), String(r[1] || ''), dialect)}${r[2] ? `@${r[2]}` : ''}`;
				return { ddl: `CREATE OR REPLACE SYNONYM ${quoteQualified(schema, name, dialect)} FOR ${target};`, approximate: true };
			}
		}
		return { ddl: '', approximate: true };
	}

	return { ddl: '', approximate: true };
}

export async function extractDbObjectsDdl(profile: DbProfile, refs: DbObjectRef[] = []) {
	if (!Array.isArray(refs) || !refs.length) {
		throw new Error('DDL을 추출할 객체를 선택하세요.');
	}
	const chunks = [];
	let anyApproximate = false;
	for (const ref of refs) {
		const { ddl, approximate } = await extractObjectDdl(profile, ref);
		if (approximate) anyApproximate = true;
		const header = `-- [${String(ref.kind || 'object').toUpperCase()}] ${ref.schema ? `${ref.schema}.` : ''}${ref.name}${approximate ? ' (근사 DDL)' : ''}`;
		chunks.push(`${header}\n${ddl || '-- DDL을 조회할 수 없습니다.'}`);
	}
	return { ddl: chunks.join('\n\n'), count: refs.length, approximate: anyApproximate };
}
