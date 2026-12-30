import { executeWithDbProfile } from './execute.ts';
import type { DbProfile } from './types.ts';

function pgReferentialAction(code: any) {
	switch (String(code || '')) {
		case 'a': return 'NO ACTION';
		case 'r': return 'RESTRICT';
		case 'c': return 'CASCADE';
		case 'n': return 'SET NULL';
		case 'd': return 'SET DEFAULT';
		default: return undefined;
	}
}

export async function getDbColumns(profile: DbProfile, schema: string, table: string) {
	if (profile.dialect === 'mysql' || profile.dialect === 'mariadb') {
		const res = await executeWithDbProfile(
			profile,
			`SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_DEFAULT, COLUMN_COMMENT
			 FROM INFORMATION_SCHEMA.COLUMNS
			 WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
			 ORDER BY ORDINAL_POSITION`,
			1000,
			[schema, table]
		);
		return res.rows.map((r: any[]) => ({
			name: String(r[0]),
			typeName: String(r[1]),
			nullable: String(r[2]).toUpperCase() === 'YES',
			isPrimaryKey: String(r[3]) === 'PRI',
			defaultValue: r[4] === null || r[4] === undefined ? undefined : String(r[4]),
			comment: r[5] ? String(r[5]) : undefined
		}));
	}
	if (profile.dialect === 'postgres') {
		const res = await executeWithDbProfile(
			profile,
			`SELECT a.attname,
			        pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
			        NOT a.attnotnull AS is_nullable,
			        COALESCE(pk.is_pk, false) AS is_pk,
			        pg_get_expr(d.adbin, d.adrelid) AS default_value,
			        col_description(c.oid, a.attnum) AS comment
			 FROM pg_catalog.pg_attribute a
			 JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
			 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
			 LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
			 LEFT JOIN LATERAL (
			      SELECT true AS is_pk
			      FROM pg_catalog.pg_index i
			      WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey)
			      LIMIT 1
			 ) pk ON true
			 WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
			 ORDER BY a.attnum`,
			1000,
			[schema, table]
		);
		return res.rows.map((r: any[]) => ({
			name: String(r[0]),
			typeName: String(r[1]),
			nullable: r[2] === true || r[2] === 't' || r[2] === 'true',
			isPrimaryKey: r[3] === true || r[3] === 't' || r[3] === 'true',
			defaultValue: r[4] === null || r[4] === undefined ? undefined : String(r[4]),
			comment: r[5] ? String(r[5]) : undefined
		}));
	}
	if (profile.dialect === 'oracle') {
		let res;
		try {
			res = await executeWithDbProfile(
				profile,
				`SELECT c.COLUMN_NAME, c.DATA_TYPE, c.DATA_LENGTH, c.DATA_PRECISION, c.DATA_SCALE,
				        c.NULLABLE, c.DATA_DEFAULT, cc.COMMENTS,
				        CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PK
				 FROM ALL_TAB_COLUMNS c
				 LEFT JOIN ALL_COL_COMMENTS cc
				   ON cc.OWNER = c.OWNER AND cc.TABLE_NAME = c.TABLE_NAME AND cc.COLUMN_NAME = c.COLUMN_NAME
				 LEFT JOIN (
				   SELECT acc.OWNER, acc.TABLE_NAME, acc.COLUMN_NAME
				   FROM ALL_CONSTRAINTS ac
				   JOIN ALL_CONS_COLUMNS acc ON acc.OWNER = ac.OWNER AND acc.CONSTRAINT_NAME = ac.CONSTRAINT_NAME
				   WHERE ac.CONSTRAINT_TYPE = 'P' AND ac.OWNER = :1 AND ac.TABLE_NAME = :2
				 ) pk ON pk.OWNER = c.OWNER AND pk.TABLE_NAME = c.TABLE_NAME AND pk.COLUMN_NAME = c.COLUMN_NAME
				 WHERE c.OWNER = :3 AND c.TABLE_NAME = :4
				 ORDER BY c.COLUMN_ID`,
				1000,
				[schema, table, schema, table]
			);
		} catch {
			// Fallback without LONG column (DATA_DEFAULT) for older Oracle versions/configs
			res = await executeWithDbProfile(
				profile,
				`SELECT c.COLUMN_NAME, c.DATA_TYPE, c.DATA_LENGTH, c.DATA_PRECISION, c.DATA_SCALE,
				        c.NULLABLE, NULL AS DATA_DEFAULT, cc.COMMENTS,
				        CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PK
				 FROM ALL_TAB_COLUMNS c
				 LEFT JOIN ALL_COL_COMMENTS cc
				   ON cc.OWNER = c.OWNER AND cc.TABLE_NAME = c.TABLE_NAME AND cc.COLUMN_NAME = c.COLUMN_NAME
				 LEFT JOIN (
				   SELECT acc.OWNER, acc.TABLE_NAME, acc.COLUMN_NAME
				   FROM ALL_CONSTRAINTS ac
				   JOIN ALL_CONS_COLUMNS acc ON acc.OWNER = ac.OWNER AND acc.CONSTRAINT_NAME = ac.CONSTRAINT_NAME
				   WHERE ac.CONSTRAINT_TYPE = 'P' AND ac.OWNER = :1 AND ac.TABLE_NAME = :2
				 ) pk ON pk.OWNER = c.OWNER AND pk.TABLE_NAME = c.TABLE_NAME AND pk.COLUMN_NAME = c.COLUMN_NAME
				 WHERE c.OWNER = :3 AND c.TABLE_NAME = :4
				 ORDER BY c.COLUMN_ID`,
				1000,
				[schema, table, schema, table]
			);
		}
		return res.rows.map((r: any[]) => {
			const dt = String(r[1]);
			const len = r[2] !== null && r[2] !== undefined ? Number(r[2]) : null;
			const prec = r[3] !== null && r[3] !== undefined ? Number(r[3]) : null;
			const scale = r[4] !== null && r[4] !== undefined ? Number(r[4]) : null;
			let typeName = dt;
			if (dt === 'NUMBER' && prec) typeName = scale ? `NUMBER(${prec},${scale})` : `NUMBER(${prec})`;
			else if (/CHAR|RAW/.test(dt) && len) typeName = `${dt}(${len})`;
			return {
				name: String(r[0]),
				typeName,
				nullable: String(r[5]).toUpperCase() === 'Y',
				defaultValue: r[6] === null || r[6] === undefined ? undefined : String(r[6]).trim(),
				comment: r[7] ? String(r[7]) : undefined,
				isPrimaryKey: Number(r[8]) === 1
			};
		});
	}
	return [];
}

export async function listTableIndexes(profile: DbProfile, schema: string, table: string) {
	const byName = new Map();
	const addRow = (name: string, unique: any, col: any) => {
		if (!byName.has(name)) byName.set(name, { schema, table, name, unique, columns: [] });
		if (col) byName.get(name).columns.push(col);
	};
	if (profile.dialect === 'mysql' || profile.dialect === 'mariadb') {
		const res = await executeWithDbProfile(
			profile,
			`SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME
			 FROM INFORMATION_SCHEMA.STATISTICS
			 WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
			 ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), Number(r[1]) === 0, r[2] ? String(r[2]) : '(식)');
	} else if (profile.dialect === 'postgres') {
		const res = await executeWithDbProfile(
			profile,
			`SELECT i.relname, ix.indisunique,
			        COALESCE(a.attname, pg_get_indexdef(ix.indexrelid, k.ord::int, true))
			 FROM pg_catalog.pg_index ix
			 JOIN pg_catalog.pg_class i ON i.oid = ix.indexrelid
			 JOIN pg_catalog.pg_class c ON c.oid = ix.indrelid
			 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
			 CROSS JOIN LATERAL unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
			 LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
			 WHERE n.nspname = $1 AND c.relname = $2
			 ORDER BY i.relname, k.ord`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), r[1] === true || r[1] === 't', r[2] ? String(r[2]) : '(식)');
	} else if (profile.dialect === 'oracle') {
		const res = await executeWithDbProfile(
			profile,
			`SELECT i.INDEX_NAME, i.UNIQUENESS, c.COLUMN_NAME
			 FROM ALL_INDEXES i
			 JOIN ALL_IND_COLUMNS c ON c.INDEX_OWNER = i.OWNER AND c.INDEX_NAME = i.INDEX_NAME
			 WHERE i.TABLE_OWNER = :1 AND i.TABLE_NAME = :2
			 ORDER BY i.INDEX_NAME, c.COLUMN_POSITION`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), String(r[1]).toUpperCase() === 'UNIQUE', r[2] ? String(r[2]) : '(식)');
	}
	return [...byName.values()];
}

export async function listTableForeignKeys(profile: DbProfile, schema: string, table: string, direction = 'outgoing') {
	const byKey = new Map();
	const addRow = (name: string, s: any, t: any, col: any, rs: any, rt: any, rcol: any, onDel: any, onUpd: any) => {
		const key = `${s}.${t}.${name}`;
		if (!byKey.has(key)) {
			byKey.set(key, { name, schema: s, table: t, columns: [], referencedSchema: rs, referencedTable: rt, referencedColumns: [], onDelete: onDel, onUpdate: onUpd });
		}
		if (col) byKey.get(key).columns.push(col);
		if (rcol) byKey.get(key).referencedColumns.push(rcol);
	};
	if (profile.dialect === 'mysql' || profile.dialect === 'mariadb') {
		const where = direction === 'outgoing' ? 'k.TABLE_SCHEMA = ? AND k.TABLE_NAME = ?' : 'k.REFERENCED_TABLE_SCHEMA = ? AND k.REFERENCED_TABLE_NAME = ?';
		const res = await executeWithDbProfile(
			profile,
			`SELECT k.CONSTRAINT_NAME, k.TABLE_SCHEMA, k.TABLE_NAME, k.COLUMN_NAME,
			        k.REFERENCED_TABLE_SCHEMA, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME,
			        r.DELETE_RULE, r.UPDATE_RULE
			 FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
			 JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r
			   ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
			 WHERE k.REFERENCED_TABLE_NAME IS NOT NULL AND ${where}
			 ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), String(r[1]), String(r[2]), String(r[3] || ''), String(r[4] || ''), String(r[5] || ''), String(r[6] || ''), r[7] ? String(r[7]) : undefined, r[8] ? String(r[8]) : undefined);
	} else if (profile.dialect === 'postgres') {
		const where = direction === 'outgoing' ? 'ns.nspname = $1 AND cl.relname = $2' : 'fns.nspname = $1 AND fcl.relname = $2';
		const res = await executeWithDbProfile(
			profile,
			`SELECT con.conname, ns.nspname, cl.relname, a.attname, fns.nspname, fcl.relname, fa.attname, con.confdeltype, con.confupdtype
			 FROM pg_catalog.pg_constraint con
			 JOIN pg_catalog.pg_class cl ON cl.oid = con.conrelid
			 JOIN pg_catalog.pg_namespace ns ON ns.oid = cl.relnamespace
			 JOIN pg_catalog.pg_class fcl ON fcl.oid = con.confrelid
			 JOIN pg_catalog.pg_namespace fns ON fns.oid = fcl.relnamespace
			 CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(src_attnum, ref_attnum, ord)
			 LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = cl.oid AND a.attnum = k.src_attnum
			 LEFT JOIN pg_catalog.pg_attribute fa ON fa.attrelid = fcl.oid AND fa.attnum = k.ref_attnum
			 WHERE con.contype = 'f' AND ${where}
			 ORDER BY con.conname, k.ord`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), String(r[1]), String(r[2]), String(r[3] || ''), String(r[4] || ''), String(r[5] || ''), String(r[6] || ''), pgReferentialAction(r[7]), pgReferentialAction(r[8]));
	} else if (profile.dialect === 'oracle') {
		const where = direction === 'outgoing' ? 'c.OWNER = :1 AND c.TABLE_NAME = :2' : 'rc.OWNER = :1 AND rc.TABLE_NAME = :2';
		const res = await executeWithDbProfile(
			profile,
			`SELECT c.CONSTRAINT_NAME, c.OWNER, c.TABLE_NAME, cc.COLUMN_NAME, rc.OWNER, rc.TABLE_NAME, rcc.COLUMN_NAME, c.DELETE_RULE
			 FROM ALL_CONSTRAINTS c
			 JOIN ALL_CONS_COLUMNS cc ON cc.OWNER = c.OWNER AND cc.CONSTRAINT_NAME = c.CONSTRAINT_NAME
			 JOIN ALL_CONSTRAINTS rc ON rc.OWNER = c.R_OWNER AND rc.CONSTRAINT_NAME = c.R_CONSTRAINT_NAME
			 JOIN ALL_CONS_COLUMNS rcc ON rcc.OWNER = rc.OWNER AND rcc.CONSTRAINT_NAME = rc.CONSTRAINT_NAME AND rcc.POSITION = cc.POSITION
			 WHERE c.CONSTRAINT_TYPE = 'R' AND ${where}
			 ORDER BY c.CONSTRAINT_NAME, cc.POSITION`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), String(r[1]), String(r[2]), String(r[3] || ''), String(r[4] || ''), String(r[5] || ''), String(r[6] || ''), r[7] ? String(r[7]) : undefined, undefined);
	}
	return [...byKey.values()];
}
