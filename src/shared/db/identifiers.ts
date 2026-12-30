export function quoteIdentifier(name: string, dialect = 'postgres') {
	const text = String(name || '');
	if (dialect === 'mysql' || dialect === 'mariadb') {
		return `\`${text.replace(/`/g, '``')}\``;
	}
	return `"${text.replace(/"/g, '""')}"`;
}

export function quoteQualified(schema: string, name: string, dialect = 'postgres') {
	if (schema) {
		return `${quoteIdentifier(schema, dialect)}.${quoteIdentifier(name, dialect)}`;
	}
	return quoteIdentifier(name, dialect);
}
