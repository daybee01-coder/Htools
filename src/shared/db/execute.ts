import mysql from 'mysql2/promise';
import pg from 'pg';
import { loadOracleDb } from './oracle.ts';
import type { DbProfile, DbResult, DbStatement } from './types.ts';

export const DEFAULT_DB_PORTS = {
	mysql: 3306,
	mariadb: 3306,
	postgres: 5432,
	oracle: 1521
};

// 드라이버가 Date로 바꾸면 서버 시간대에 따라 값이 달라지므로 DB가 보낸 글자를 그대로 쓴다.
const PG_DATE_OIDS = new Set([1082, 1114, 1184]);
const PG_DATE_ARRAY_OIDS = new Set([1115, 1182, 1185]);
const PG_TEXT_ARRAY_OID = 1009;

function pgTypeParser(oid: number, format?: any): any {
	if (PG_DATE_OIDS.has(oid)) return (value: string) => value;
	return pg.types.getTypeParser(PG_DATE_ARRAY_OIDS.has(oid) ? PG_TEXT_ARRAY_OID : oid, format);
}

/** Oracle의 DATE·TIMESTAMP는 시간대가 없고 드라이버가 서버 시간대의 Date로 만들므로, 같은 시간대로 되돌려 적는다. */
export function formatOracleCell(value: any, typeName: string) {
	if (!(value instanceof Date) || !/^(DATE|TIMESTAMP)$/.test(typeName)) return serializeCellValue(value);
	const pad = (part: number, length = 2) => String(part).padStart(length, '0');
	const date = `${pad(value.getFullYear(), 4)}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
	const time = `${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
	const ms = value.getMilliseconds();
	return `${date} ${time}${ms ? `.${pad(ms, 3)}` : ''}`;
}

export function serializeCellValue(value: any) {
	if (value === null || value === undefined) return null;
	if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return value;
	if (typeof value === 'bigint') return value.toString();
	if (value instanceof Date) return value.toISOString();
	if (Buffer.isBuffer(value)) return `0x${value.toString('hex')}`;
	try {
		return JSON.stringify(value);
	} catch {
		return String(value);
	}
}

export async function executeWithDbProfile(profile: DbProfile, sql: string, maxRows = 1000, params: any[] = []) {
	const results = await executeStatementsWithDbProfile(profile, [{ sql, params }], maxRows);
	return results[0];
}

export async function executeStatementsWithDbProfile(profile: DbProfile, items: DbStatement[], maxRows = 1000) {
	const port = Number(profile.port) || DEFAULT_DB_PORTS[profile.dialect] || 3306;

	if (profile.dialect === 'mysql' || profile.dialect === 'mariadb') {
		const conn = await mysql.createConnection({
			host: profile.host,
			port,
			user: profile.user,
			password: profile.password,
			database: profile.database || undefined,
			connectTimeout: profile.connectTimeoutMs || 15000,
			rowsAsArray: true,
			dateStrings: true,
			supportBigNumbers: true,
			ssl: profile.tls?.enabled ? { rejectUnauthorized: profile.tls.rejectUnauthorized !== false } : undefined
		});
		try {
			const results: DbResult[] = [];
			for (const item of items) {
				const started = Date.now();
				const [rows, fields] = await conn.query<any>(item.sql, item.params || []);
				const durationMs = Date.now() - started;
				if (!Array.isArray(rows)) {
					results.push({
						kind: 'update',
						columns: [],
						rows: [],
						rowCount: 0,
						affectedRows: Number(rows?.affectedRows ?? 0),
						truncated: false,
						durationMs,
						messages: rows?.info ? [String(rows.info)] : [],
						sql: item.sql
					});
					continue;
				}
				const truncated = rows.length > maxRows;
				const sliced = truncated ? rows.slice(0, maxRows) : rows;
				const columns = (fields || []).map((f, index) => ({
					name: f.name || `col_${index + 1}`,
					typeName: String(f.type ?? ''),
					index
				}));
				results.push({
					kind: 'rows',
					columns,
					rows: sliced.map(row => row.map(serializeCellValue)),
					rowCount: sliced.length,
					truncated,
					durationMs,
					messages: [],
					sql: item.sql
				});
			}
			return results;
		} finally {
			await conn.end().catch((): undefined => undefined);
		}
	}

	if (profile.dialect === 'postgres') {
		const client = new pg.Client({
			host: profile.host,
			port,
			user: profile.user,
			password: profile.password,
			database: profile.database || undefined,
			connectionTimeoutMillis: profile.connectTimeoutMs || 15000,
			types: { getTypeParser: pgTypeParser },
			ssl: profile.tls?.enabled ? { rejectUnauthorized: profile.tls.rejectUnauthorized !== false } : undefined
		});
		await client.connect();
		try {
			const results: DbResult[] = [];
			for (const item of items) {
				const started = Date.now();
				const queryArg = (item.params && item.params.length)
					? { text: item.sql, values: item.params, rowMode: 'array' }
					: { text: item.sql, rowMode: 'array' };
				const rawRes = await client.query(queryArg);
				const result = Array.isArray(rawRes) ? rawRes[rawRes.length - 1] : rawRes;
				const durationMs = Date.now() - started;
				if (!result?.fields || result.fields.length === 0) {
					results.push({
						kind: 'update',
						columns: [],
						rows: [],
						rowCount: 0,
						affectedRows: Number(result?.rowCount ?? 0),
						truncated: false,
						durationMs,
						messages: result?.command ? [`${result.command} (${result.rowCount ?? 0})`] : [],
						sql: item.sql
					});
					continue;
				}
				const truncated = result.rows.length > maxRows;
				const sliced = truncated ? result.rows.slice(0, maxRows) : result.rows;
				const columns = result.fields.map((f: any, index: number) => ({
					name: f.name || `col_${index + 1}`,
					typeName: String(f.dataTypeID ?? ''),
					index
				}));
				results.push({
					kind: 'rows',
					columns,
					rows: sliced.map((row: any[]) => row.map(serializeCellValue)),
					rowCount: sliced.length,
					truncated,
					durationMs,
					messages: [],
					sql: item.sql
				});
			}
			return results;
		} finally {
			await client.end().catch((): undefined => undefined);
		}
	}

	if (profile.dialect === 'oracle') {
		const oracledb = await loadOracleDb();
		const connectString = profile.oracle?.connectString
			|| (profile.oracle?.connectType === 'sid'
				? `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${profile.host})(PORT=${port}))(CONNECT_DATA=(SID=${profile.database})))`
				: `${profile.host}:${port}/${profile.database}`);
		const conn = await oracledb.getConnection({
			user: profile.user,
			password: profile.password,
			connectString
		});
		try {
			const results: DbResult[] = [];
			for (const item of items) {
				const started = Date.now();
				const cleanedSql = item.sql.replace(/;\s*$/, '');
				const result = await conn.execute(cleanedSql, item.params || [], {
					outFormat: oracledb.OUT_FORMAT_ARRAY,
					maxRows: maxRows + 1,
					autoCommit: item.autoCommit !== false
				});
				const durationMs = Date.now() - started;
				if (!result.metaData || result.metaData.length === 0) {
					results.push({
						kind: 'update',
						columns: [],
						rows: [],
						rowCount: 0,
						affectedRows: Number(result.rowsAffected ?? 0),
						truncated: false,
						durationMs,
						messages: [],
						sql: item.sql
					});
					continue;
				}
				const allRows = result.rows || [];
				const truncated = allRows.length > maxRows;
				const sliced = truncated ? allRows.slice(0, maxRows) : allRows;
				const materializedRows = await Promise.all(sliced.map(async (row: any[]) => Promise.all(row.map(async (cell: any, index: number) => {
					if (cell && typeof cell === 'object' && typeof cell.getData === 'function') {
						try {
							return serializeCellValue(await cell.getData());
						} catch {
							return null;
						}
					}
					return formatOracleCell(cell, String(result.metaData[index]?.dbTypeName ?? ''));
				}))));
				const columns = result.metaData.map((m: any, index: number) => ({
					name: m.name || `col_${index + 1}`,
					typeName: String(m.dbTypeName ?? ''),
					index
				}));
				results.push({
					kind: 'rows',
					columns,
					rows: materializedRows,
					rowCount: materializedRows.length,
					truncated,
					durationMs,
					messages: [],
					sql: item.sql
				});
			}
			return results;
		} finally {
			await conn.close().catch((): undefined => undefined);
		}
	}

	throw new Error(`지원하지 않는 DB 종류입니다: ${profile.dialect}`);
}

export async function testDbProfile(profile: DbProfile) {
	const started = Date.now();
	const probeSql = profile.dialect === 'oracle' ? 'SELECT 1 AS ok FROM DUAL' : 'SELECT 1 AS ok';
	await executeWithDbProfile(profile, probeSql, 1);
	return { ok: true, durationMs: Date.now() - started };
}
