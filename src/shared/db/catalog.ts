import { executeWithDbProfile, testDbProfile } from './execute.ts';
import type { DbProfile, DbSchemaBucket } from './types.ts';

export function groupCatalogRows(rows: any[], defaultSchema: string) {
	const bySchema = new Map();
	for (const row of rows) {
		const schema = String(row[0] ?? defaultSchema ?? '');
		const name = String(row[1] ?? '');
		const rawType = String(row[2] ?? 'TABLE').toUpperCase();
		const kind = rawType.includes('VIEW') ? 'view' : 'table';
		if (!bySchema.has(schema)) {
			bySchema.set(schema, []);
		}
		bySchema.get(schema).push({ schema, name, kind });
	}
	return {
		defaultSchema: defaultSchema || '',
		schemas: [...bySchema.entries()].map(([name, tables]) => ({ name, tables }))
	};
}

function ensureSchemaBucket(bySchema: Map<string, DbSchemaBucket>, name: string) {
	if (!bySchema.has(name)) {
		bySchema.set(name, {
			name,
			tables: [],
			views: [],
			indexes: [],
			sequences: [],
			routines: [],
			others: []
		});
	}
	return bySchema.get(name);
}

export async function getDbCatalog(profile: DbProfile) {
	// 아래 조회는 권한이 없는 항목을 건너뛰므로, 접속 실패는 먼저 확인해 알린다.
	await testDbProfile(profile);
	const bySchema = new Map();
	const safeRun = async (sql: string, params: any[] = [], limit = 10000) => {
		try {
			return (await executeWithDbProfile(profile, sql, limit, params)).rows || [];
		} catch {
			return [];
		}
	};

	if (profile.dialect === 'mysql' || profile.dialect === 'mariadb') {
		const tableRows = await safeRun(
			`SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, TABLE_COMMENT
			 FROM INFORMATION_SCHEMA.TABLES
			 WHERE TABLE_SCHEMA NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
			 ORDER BY TABLE_SCHEMA, TABLE_NAME`
		);
		for (const r of tableRows) {
			const schema = String(r[0] ?? profile.database ?? '');
			const name = String(r[1] ?? '');
			const type = String(r[2] ?? 'BASE TABLE').toUpperCase();
			const comment = r[3] ? String(r[3]) : undefined;
			const bucket = ensureSchemaBucket(bySchema, schema);
			if (type === 'SEQUENCE') {
				bucket.sequences.push({ schema, name, kind: 'sequence', comment });
			} else if (type.includes('VIEW')) {
				bucket.views.push({ schema, name, kind: 'view', comment });
			} else {
				bucket.tables.push({ schema, name, kind: 'table', comment });
			}
		}

		const idxRows = await safeRun(
			`SELECT TABLE_SCHEMA, TABLE_NAME, INDEX_NAME, NON_UNIQUE, COLUMN_NAME
			 FROM INFORMATION_SCHEMA.STATISTICS
			 WHERE TABLE_SCHEMA NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
			 ORDER BY TABLE_SCHEMA, TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
			[],
			20000
		);
		const idxMap = new Map();
		for (const r of idxRows) {
			const schema = String(r[0] ?? '');
			const table = String(r[1] ?? '');
			const name = String(r[2] ?? '');
			if (name === 'PRIMARY') continue;
			const key = `${schema}.${table}.${name}`;
			if (!idxMap.has(key)) {
				idxMap.set(key, { schema, table, name, kind: 'index', unique: Number(r[3]) === 0, columns: [] });
			}
			if (r[4]) idxMap.get(key).columns.push(String(r[4]));
		}
		for (const idx of idxMap.values()) {
			idx.detail = `${idx.table}${idx.unique ? ' · UNIQUE' : ''}`;
			ensureSchemaBucket(bySchema, idx.schema).indexes.push(idx);
		}

		const routineRows = await safeRun(
			`SELECT ROUTINE_SCHEMA, ROUTINE_NAME, ROUTINE_TYPE, DTD_IDENTIFIER, ROUTINE_COMMENT
			 FROM INFORMATION_SCHEMA.ROUTINES
			 WHERE ROUTINE_SCHEMA NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
			 ORDER BY ROUTINE_SCHEMA, ROUTINE_NAME`
		);
		for (const r of routineRows) {
			const schema = String(r[0] ?? '');
			const name = String(r[1] ?? '');
			const kind = String(r[2] ?? '').toUpperCase() === 'PROCEDURE' ? 'procedure' : 'function';
			const detail = r[3] ? `→ ${String(r[3])}` : undefined;
			const comment = r[4] ? String(r[4]) : undefined;
			ensureSchemaBucket(bySchema, schema).routines.push({ schema, name, kind, detail, comment });
		}

		return { defaultSchema: profile.database || '', schemas: [...bySchema.values()] };
	}

	if (profile.dialect === 'postgres') {
		const relRows = await safeRun(
			`SELECT n.nspname, c.relname, c.relkind,
			        obj_description(c.oid, 'pg_class') AS comment,
			        CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples END AS est_rows
			 FROM pg_catalog.pg_class c
			 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname NOT LIKE 'pg\\_%'
			   AND n.nspname <> 'information_schema'
			   AND c.relkind = ANY (ARRAY['r','p','v','m','f','S'])
			 ORDER BY n.nspname, c.relname`
		);
		for (const r of relRows) {
			const schema = String(r[0] ?? 'public');
			const name = String(r[1] ?? '');
			const rk = String(r[2] ?? 'r');
			const comment = r[3] ? String(r[3]) : undefined;
			const estimatedRows = r[4] !== null && r[4] !== undefined ? Math.max(0, Math.round(Number(r[4]))) : undefined;
			const bucket = ensureSchemaBucket(bySchema, schema);
			if (rk === 'S') {
				bucket.sequences.push({ schema, name, kind: 'sequence', comment });
			} else if (rk === 'v' || rk === 'm') {
				bucket.views.push({ schema, name, kind: rk === 'm' ? 'materialized-view' : 'view', comment });
			} else {
				bucket.tables.push({ schema, name, kind: 'table', comment, estimatedRows });
			}
		}

		const idxRows = await safeRun(
			`SELECT n.nspname, c.relname AS table_name, i.relname AS index_name, ix.indisunique
			 FROM pg_catalog.pg_index ix
			 JOIN pg_catalog.pg_class i ON i.oid = ix.indexrelid
			 JOIN pg_catalog.pg_class c ON c.oid = ix.indrelid
			 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname NOT LIKE 'pg\\_%'
			   AND n.nspname <> 'information_schema'
			   AND NOT ix.indisprimary
			 ORDER BY n.nspname, i.relname`
		);
		for (const r of idxRows) {
			const schema = String(r[0] ?? 'public');
			const table = String(r[1] ?? '');
			const name = String(r[2] ?? '');
			const unique = r[3] === true || r[3] === 't' || r[3] === 'true';
			ensureSchemaBucket(bySchema, schema).indexes.push({
				schema,
				table,
				name,
				kind: 'index',
				unique,
				detail: `${table}${unique ? ' · UNIQUE' : ''}`
			});
		}

		const routineRows = await safeRun(
			`SELECT n.nspname, p.proname, p.prokind,
			        pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
			        obj_description(p.oid, 'pg_proc') AS comment,
			        (SELECT string_agg(format('%I.%I', tn.nspname, t.typname), ', ' ORDER BY a.position)
			           FROM unnest(p.proargtypes) WITH ORDINALITY AS a(type_oid, position)
			           JOIN pg_catalog.pg_type t ON t.oid = a.type_oid
			           JOIN pg_catalog.pg_namespace tn ON tn.oid = t.typnamespace) AS drop_args
			 FROM pg_catalog.pg_proc p
			 JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
			 WHERE n.nspname NOT LIKE 'pg\\_%'
			   AND n.nspname <> 'information_schema'
			   AND p.prokind IN ('f', 'p')
			 ORDER BY n.nspname, p.proname`
		);
		for (const r of routineRows) {
			const schema = String(r[0] ?? 'public');
			const name = String(r[1] ?? '');
			const kind = String(r[2] ?? 'f') === 'p' ? 'procedure' : 'function';
			const detail = r[3] ? `(${String(r[3])})` : '()';
			const comment = r[4] ? String(r[4]) : undefined;
			const dropArguments = r[5] === null || r[5] === undefined ? '' : String(r[5]);
			ensureSchemaBucket(bySchema, schema).routines.push({ schema, name, kind, detail, comment, dropArguments });
		}

		const typeRows = await safeRun(
			`SELECT n.nspname, t.typname, t.typtype
			 FROM pg_catalog.pg_type t
			 JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
			 WHERE n.nspname NOT LIKE 'pg\\_%'
			   AND n.nspname <> 'information_schema'
			   AND t.typtype IN ('e', 'd')
			 ORDER BY n.nspname, t.typname`
		);
		for (const r of typeRows) {
			const schema = String(r[0] ?? 'public');
			const name = String(r[1] ?? '');
			const detail = String(r[2]) === 'e' ? 'ENUM' : 'DOMAIN';
			ensureSchemaBucket(bySchema, schema).others.push({ schema, name, kind: 'type', detail });
		}

		return { defaultSchema: 'public', schemas: [...bySchema.values()] };
	}

	if (profile.dialect === 'oracle') {
		const owner = String(profile.user || '').toUpperCase();
		const objRows = await safeRun(
			`SELECT o.OWNER, o.OBJECT_NAME, o.OBJECT_TYPE, c.COMMENTS, t.NUM_ROWS
			 FROM ALL_OBJECTS o
			 LEFT JOIN ALL_TAB_COMMENTS c ON c.OWNER = o.OWNER AND c.TABLE_NAME = o.OBJECT_NAME
			 LEFT JOIN ALL_TABLES t ON t.OWNER = o.OWNER AND t.TABLE_NAME = o.OBJECT_NAME
			 WHERE o.OWNER = USER
			   AND o.OBJECT_TYPE IN ('TABLE', 'VIEW', 'MATERIALIZED VIEW', 'SEQUENCE', 'FUNCTION', 'PROCEDURE', 'PACKAGE', 'SYNONYM', 'TYPE')
			 ORDER BY o.OWNER, o.OBJECT_TYPE, o.OBJECT_NAME`
		);
		for (const r of objRows) {
			const schema = String(r[0] ?? owner);
			const name = String(r[1] ?? '');
			const type = String(r[2] ?? '').toUpperCase();
			const comment = r[3] ? String(r[3]) : undefined;
			const estimatedRows = r[4] !== null && r[4] !== undefined ? Number(r[4]) : undefined;
			const bucket = ensureSchemaBucket(bySchema, schema);
			if (type === 'TABLE') bucket.tables.push({ schema, name, kind: 'table', comment, estimatedRows });
			else if (type === 'VIEW') bucket.views.push({ schema, name, kind: 'view', comment });
			else if (type === 'MATERIALIZED VIEW') bucket.views.push({ schema, name, kind: 'materialized-view', comment });
			else if (type === 'SEQUENCE') bucket.sequences.push({ schema, name, kind: 'sequence' });
			else if (type === 'FUNCTION') bucket.routines.push({ schema, name, kind: 'function' });
			else if (type === 'PROCEDURE') bucket.routines.push({ schema, name, kind: 'procedure' });
			else if (type === 'PACKAGE') bucket.routines.push({ schema, name, kind: 'package' });
			else if (type === 'SYNONYM') bucket.others.push({ schema, name, kind: 'synonym' });
			else if (type === 'TYPE') bucket.others.push({ schema, name, kind: 'type' });
		}

		const idxRows = await safeRun(
			`SELECT OWNER, TABLE_NAME, INDEX_NAME, UNIQUENESS
			 FROM ALL_INDEXES
			 WHERE OWNER = USER
			 ORDER BY OWNER, INDEX_NAME`
		);
		for (const r of idxRows) {
			const schema = String(r[0] ?? owner);
			const table = String(r[1] ?? '');
			const name = String(r[2] ?? '');
			const unique = String(r[3] ?? '').toUpperCase() === 'UNIQUE';
			ensureSchemaBucket(bySchema, schema).indexes.push({
				schema,
				table,
				name,
				kind: 'index',
				unique,
				detail: `${table}${unique ? ' · UNIQUE' : ''}`
			});
		}

		return { defaultSchema: owner, schemas: [...bySchema.values()] };
	}

	throw new Error(`지원하지 않는 DB 종류입니다: ${profile.dialect}`);
}
