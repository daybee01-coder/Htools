const WRITE_SQL_RE = /^\s*(?:insert|update|delete|drop|alter|truncate|create|grant|revoke|merge|replace|call|exec)\b/i;

export function stripLeadingSqlComments(sql: string) {
	let text = String(sql || '');
	while (true) {
		const trimmed = text.trimStart();
		if (trimmed.startsWith('--')) {
			const nl = trimmed.indexOf('\n');
			text = nl === -1 ? '' : trimmed.slice(nl + 1);
		} else if (trimmed.startsWith('/*')) {
			const end = trimmed.indexOf('*/');
			text = end === -1 ? '' : trimmed.slice(end + 2);
		} else {
			return trimmed;
		}
	}
}

export function isDestructiveOrWriteSql(sql: string) {
	return WRITE_SQL_RE.test(stripLeadingSqlComments(sql));
}

/**
 * Splits a SQL script into individual executable statements on top-level semicolons,
 * ignoring semicolons inside string literals, quoted identifiers, dollar-quoted blocks, and comments.
 */
export function splitSqlStatements(sql: string) {
	const text = String(sql || '');
	const statements: string[] = [];
	let start = 0;
	let state = 'code'; // 'code' | 'single' | 'double' | 'backtick' | 'lineComment' | 'blockComment' | 'dollar'
	let dollarTag = '';

	const pushSlice = (end: number) => {
		const chunk = text.slice(start, end).trim();
		if (chunk && stripLeadingSqlComments(chunk).length > 0) {
			statements.push(chunk);
		}
	};

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		const next = text[i + 1];

		if (state === 'code') {
			if (ch === ';') {
				pushSlice(i);
				start = i + 1;
			} else if (ch === "'") {
				state = 'single';
			} else if (ch === '"') {
				state = 'double';
			} else if (ch === '`') {
				state = 'backtick';
			} else if (ch === '-' && next === '-') {
				state = 'lineComment';
				i++;
			} else if (ch === '/' && next === '*') {
				state = 'blockComment';
				i++;
			} else if (ch === '$') {
				const m = /^\$([A-Za-z0-9_]*)\$/.exec(text.slice(i));
				if (m) {
					dollarTag = m[0];
					state = 'dollar';
					i += dollarTag.length - 1;
				}
			}
		} else if (state === 'single') {
			if (ch === '\\' && next) {
				i++;
			} else if (ch === "'" && next === "'") {
				i++;
			} else if (ch === "'") {
				state = 'code';
			}
		} else if (state === 'double') {
			if (ch === '"' && next === '"') {
				i++;
			} else if (ch === '"') {
				state = 'code';
			}
		} else if (state === 'backtick') {
			if (ch === '`' && next === '`') {
				i++;
			} else if (ch === '`') {
				state = 'code';
			}
		} else if (state === 'lineComment') {
			if (ch === '\n') state = 'code';
		} else if (state === 'blockComment') {
			if (ch === '*' && next === '/') {
				state = 'code';
				i++;
			}
		} else if (state === 'dollar') {
			if (text.startsWith(dollarTag, i)) {
				i += dollarTag.length - 1;
				state = 'code';
			}
		}
	}
	pushSlice(text.length);
	return statements;
}
