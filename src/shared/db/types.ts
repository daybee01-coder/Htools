export type DbDialect = 'mysql' | 'mariadb' | 'postgres' | 'oracle';

export interface DbProfile {
	id: string;
	name: string;
	dialect: DbDialect;
	host: string;
	port: number;
	database: string;
	user: string;
	password?: string;
	readOnly?: boolean;
	useLocalBridge?: boolean;
	environment?: string;
	folder?: string;
	tls?: { enabled: boolean; rejectUnauthorized: boolean };
	oracle?: { connectType?: string; connectString?: string };
	connectTimeoutMs?: number;
	createdAt?: number;
}

/** 테이블, 뷰, 인덱스, 시퀀스, 함수 등 카탈로그 객체를 가리킨다. */
export interface DbObjectRef {
	schema: string;
	name: string;
	kind: string;
	table?: string;
	dropArguments?: string;
	[key: string]: any;
}

export interface DbStatement {
	sql: string;
	params?: any[];
	autoCommit?: boolean;
}

export interface DbResultColumn {
	name: string;
	typeName: string;
	index: number;
}

export interface DbResult {
	kind: 'rows' | 'update';
	columns: DbResultColumn[];
	rows: any[][];
	rowCount: number;
	affectedRows?: number;
	truncated: boolean;
	durationMs: number;
	messages: string[];
	sql: string;
}

export interface DbColumn {
	name: string;
	typeName: string;
	nullable?: boolean;
	isPrimaryKey?: boolean;
	defaultValue?: string;
	comment?: string;
}

export interface DbSchemaBucket {
	name: string;
	tables: DbObjectRef[];
	views: DbObjectRef[];
	indexes: DbObjectRef[];
	sequences: DbObjectRef[];
	routines: DbObjectRef[];
	others: DbObjectRef[];
}

export interface DbObjectDetail {
	ref: DbObjectRef;
	dialect: DbDialect;
	attributes: { label: string; value: string }[];
	columns?: DbColumn[];
	indexes?: any[];
	foreignKeys?: any[];
	referencedBy?: any[];
	definition: string;
	definitionIsApproximate: boolean;
	notes: string[];
}
