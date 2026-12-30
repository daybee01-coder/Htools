import { executeStatementsWithDbProfile, executeWithDbProfile } from './execute.ts';
import { isDestructiveOrWriteSql, splitSqlStatements } from './sql-text.ts';
import type { DbProfile } from './types.ts';

export async function explainDbQuery(profile: DbProfile, sql: string, analyze = false) {
	const stmts = splitSqlStatements(sql);
	if (!stmts.length) throw new Error('실행 계획을 볼 SQL을 입력하세요.');
	const target = stmts[0].replace(/[\s;]+$/, '');
	if (analyze && profile.readOnly && isDestructiveOrWriteSql(target)) {
		throw new Error('읽기 전용 연결에서는 데이터 변경 구문의 EXPLAIN ANALYZE를 실행할 수 없습니다.');
	}
	const dialect = profile.dialect;
	if (dialect === 'mysql' || dialect === 'mariadb') {
		const prefix = analyze ? 'EXPLAIN ANALYZE' : 'EXPLAIN';
		const res = await executeWithDbProfile(profile, `${prefix} ${target}`, 500);
		if (res.columns.length === 1) {
			return { text: res.rows.map((r: any[]) => String(r[0] ?? '')).join('\n'), sql: target };
		}
		return { result: res, sql: target };
	}
	if (dialect === 'postgres') {
		const flags = analyze
			? '(ANALYZE, BUFFERS, VERBOSE, COSTS, FORMAT TEXT)'
			: '(VERBOSE, COSTS, FORMAT TEXT)';
		const res = await executeWithDbProfile(profile, `EXPLAIN ${flags} ${target}`, 1000);
		return { text: res.rows.map((r: any[]) => String(r[0] ?? '')).join('\n'), sql: target };
	}
	if (dialect === 'oracle') {
		const results = await executeStatementsWithDbProfile(profile, [
			{ sql: `EXPLAIN PLAN FOR ${target}`, params: [], autoCommit: false },
			{ sql: 'SELECT PLAN_TABLE_OUTPUT FROM TABLE(DBMS_XPLAN.DISPLAY())', params: [], autoCommit: false }
		], 1000);
		const planRes = results[1];
		return {
			text: (planRes?.rows || []).map((r: any[]) => String(r[0] ?? '')).join('\n'),
			note: analyze ? 'Oracle은 실제 실행 통계(ANALYZE) 대신 예상 실행 계획을 표시합니다.' : undefined,
			sql: target
		};
	}
	throw new Error(`지원하지 않는 DB 종류입니다: ${dialect}`);
}

export async function runDbQuery(profile: DbProfile, sql: string, maxRows = 1000) {
	const statements = splitSqlStatements(sql);
	if (!statements.length) throw new Error('실행할 SQL을 입력하세요.');
	if (profile.readOnly && statements.some(stmt => isDestructiveOrWriteSql(stmt))) {
		throw new Error('읽기 전용 연결에서는 데이터 변경 구문을 실행할 수 없습니다.');
	}
	const limit = Math.max(1, Math.min(50000, Number.parseInt(String(maxRows ?? 1000), 10) || 1000));
	if (statements.length === 1) {
		return executeWithDbProfile(profile, statements[0], limit);
	}
	const started = Date.now();
	const results = await executeStatementsWithDbProfile(
		profile,
		statements.map(stmt => ({ sql: stmt, params: [] as any[] })),
		limit
	);
	const primary = [...results].reverse().find(r => r.kind === 'rows') || results[results.length - 1];
	return {
		...primary,
		kind: 'multi',
		results,
		durationMs: Date.now() - started,
		sql: String(sql || '').trim()
	};
}
