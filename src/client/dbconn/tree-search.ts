import { state } from '../core/state.ts';

// 연결 트리의 검색 판정. query는 앞뒤 공백을 없앤 소문자이며, 비어 있으면 검색하지 않는 상태다.

/** 연결의 이름·호스트·DB·종류·폴더가 검색어와 맞는지 본다. 검색하지 않을 때는 항상 참이다. */
export function profileMatchesDirectly(p: any, query: string) {
	return !query || [p.name, p.host, p.database, p.dialect, p.folder]
		.filter(Boolean)
		.some(v => String(v).toLowerCase().includes(query));
}

/** 연결된 DB에 검색어와 맞는 스키마나 객체가 있는지 본다. 검색하지 않을 때는 항상 거짓이다. */
export function catalogMatches(p: any, query: string) {
	if (!query || !state.dbconn.connectedProfileIds.has(p.id)) return false;
	const catalog = state.dbconn.catalogs.get(p.id);
	if (!catalog) return false;
	return (catalog.schemas || []).some((schema: any) => schemaNameMatches(schema, query) || [
		...(schema.tables || []),
		...(schema.views || []),
		...(schema.indexes || []),
		...(schema.sequences || []),
		...(schema.routines || []),
		...(schema.others || [])
	].some(o => objectMatches(o, query)));
}

export function schemaNameMatches(schema: any, query: string) {
	return String(schema.name || '').toLowerCase().includes(query);
}

export function objectMatches(o: any, query: string) {
	return String(o.name || '').toLowerCase().includes(query) || String(o.comment || '').toLowerCase().includes(query);
}
