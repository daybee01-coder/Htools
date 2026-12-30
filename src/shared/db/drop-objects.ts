import { executeStatementsWithDbProfile } from './execute.ts';
import { quoteIdentifier, quoteQualified } from './identifiers.ts';
import type { DbObjectRef, DbProfile } from './types.ts';

const DROP_KEYWORDS: Record<string, any> = {
	table: 'TABLE',
	view: 'VIEW',
	'materialized-view': 'MATERIALIZED VIEW',
	index: 'INDEX',
	sequence: 'SEQUENCE',
	function: 'FUNCTION',
	procedure: 'PROCEDURE',
	package: 'PACKAGE',
	synonym: 'SYNONYM',
	type: 'TYPE'
};

/**
 * Builds a dialect-accurate DROP statement for tables, views, indexes, sequences, routines, etc.
 */
export function buildDropObjectSql(object: DbObjectRef, dialect = 'postgres') {
	if (!object || !object.name || !Object.hasOwn(DROP_KEYWORDS, object.kind)) {
		return null;
	}
	const { kind, schema, name } = object;
	if ((kind === 'materialized-view' && (dialect === 'mysql' || dialect === 'mariadb'))
		|| (kind === 'sequence' && dialect === 'mysql')
		|| ((kind === 'package' || kind === 'synonym') && dialect !== 'oracle')
		|| (kind === 'type' && (dialect === 'mysql' || dialect === 'mariadb'))) {
		return null;
	}
	if (kind === 'index') {
		if (dialect === 'mysql' || dialect === 'mariadb') {
			if (!object.table) return null;
			return `DROP INDEX ${quoteIdentifier(name, dialect)} ON ${quoteQualified(schema, object.table, dialect)}`;
		}
		return `DROP INDEX ${quoteQualified(schema, name, dialect)}`;
	}
	let target = quoteQualified(schema, name, dialect);
	if (dialect === 'postgres' && (kind === 'function' || kind === 'procedure') && typeof object.dropArguments === 'string') {
		target += `(${object.dropArguments})`;
	}
	return `DROP ${DROP_KEYWORDS[kind]} ${target}`;
}

export async function dropDbObjects(profile: DbProfile, refs: DbObjectRef[] = []) {
	if (profile.readOnly) {
		throw new Error('읽기 전용 연결에서는 객체를 삭제할 수 없습니다.');
	}
	if (!Array.isArray(refs) || !refs.length) {
		throw new Error('삭제할 객체를 선택하세요.');
	}
	const sqls = [];
	for (const ref of refs) {
		const stmt = buildDropObjectSql(ref, profile.dialect);
		if (!stmt) {
			throw new Error(`삭제 SQL을 생성할 수 없는 객체입니다: ${ref.kind} ${ref.name}`);
		}
		sqls.push(stmt);
	}
	await executeStatementsWithDbProfile(profile, sqls.map(sql => ({ sql, params: [] as any[] })), 10);
	return { ok: true, dropped: sqls.length, sqls };
}
