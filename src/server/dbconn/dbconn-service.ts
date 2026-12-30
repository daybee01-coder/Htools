import { randomUUID } from 'node:crypto';
import { getDbCatalog } from '../../shared/db/catalog.ts';
import { dropDbObjects } from '../../shared/db/drop-objects.ts';
import { DEFAULT_DB_PORTS, executeWithDbProfile, testDbProfile } from '../../shared/db/execute.ts';
import { extractDbObjectsDdl } from '../../shared/db/object-ddl.ts';
import { getDbObjectDetail } from '../../shared/db/object-detail.ts';
import { explainDbQuery, runDbQuery } from '../../shared/db/query.ts';
import { getDbColumns } from '../../shared/db/table-metadata.ts';
import type { DbObjectRef, DbProfile } from '../../shared/db/types.ts';
import type { CryptoVault } from '../auth/crypto-vault.ts';

const STORE_NAME = 'dbconn-profiles';
const DEFAULT_PORTS: Record<string, number> = DEFAULT_DB_PORTS;

interface ProfileStore {
	version: number;
	folders: string[];
	profiles: DbProfile[];
}

function defaultStore(): ProfileStore {
	return { version: 1, folders: [], profiles: [] };
}

function sanitizeProfileForList(profile: DbProfile) {
	return {
		id: profile.id,
		name: profile.name,
		dialect: profile.dialect,
		host: profile.host,
		port: profile.port,
		database: profile.database,
		user: profile.user,
		readOnly: profile.readOnly === true,
		useLocalBridge: profile.useLocalBridge === true,
		environment: profile.environment || 'development',
		folder: profile.folder || '',
		tls: profile.tls || { enabled: false, rejectUnauthorized: true },
		oracle: profile.oracle,
		connectTimeoutMs: profile.connectTimeoutMs || 15000,
		hasPassword: Boolean(profile.password),
		createdAt: profile.createdAt || 0
	};
}

/**
 * Encrypted DBConn profile store + multi-dialect SQL execution & catalog service.
 * Profiles & passwords are stored encrypted on disk (`dbconn-profiles.enc`) via CryptoVault.
 */
export class DbconnService {
	private readonly vault: CryptoVault;
	private readonly defaultMaxRows: number;

	constructor(vault: CryptoVault, defaultMaxRows = 1000) {
		this.vault = vault;
		this.defaultMaxRows = defaultMaxRows;
	}

	readStore(key: Buffer) {
		const data = this.vault.readEncrypted(STORE_NAME, key, defaultStore);
		if (!data || !Array.isArray(data.profiles)) {
			return defaultStore();
		}
		return {
			version: 1,
			folders: Array.isArray(data.folders) ? data.folders : [],
			profiles: data.profiles
		};
	}

	writeStore(key: Buffer, store: ProfileStore) {
		this.vault.writeEncrypted(STORE_NAME, store, key);
	}

	listProfiles(key: Buffer) {
		const store = this.readStore(key);
		const folderSet = new Set<string>(store.folders.filter((f: string) => typeof f === 'string' && f.trim()));
		for (const p of store.profiles) {
			if (p.folder) folderSet.add(p.folder);
		}
		return {
			folders: [...folderSet].sort((a, b) => a.localeCompare(b, 'ko')),
			profiles: store.profiles
				.map(sanitizeProfileForList)
				.sort((a: DbProfile, b: DbProfile) => a.name.localeCompare(b.name, 'ko'))
		};
	}

	getProfileDecrypted(key: Buffer, id: string) {
		const store = this.readStore(key);
		const profile = store.profiles.find((p: DbProfile) => p.id === id);
		if (!profile) {
			throw new Error('데이터베이스 연결 프로필을 찾을 수 없습니다.');
		}
		return profile;
	}

	addFolder(key: Buffer, folderPath: string) {
		const normalized = String(folderPath || '').trim().replace(/^\/+|\/+$/g, '');
		if (!normalized) throw new Error('폴더 이름을 입력하세요.');
		const store = this.readStore(key);
		if (!store.folders.includes(normalized)) {
			store.folders.push(normalized);
			this.writeStore(key, store);
		}
		return { folder: normalized };
	}

	deleteFolder(key: Buffer, folderPath: string) {
		const target = String(folderPath || '').trim();
		const store = this.readStore(key);
		store.folders = store.folders.filter((f: string) => f !== target && !f.startsWith(`${target}/`));
		for (const p of store.profiles) {
			if (p.folder === target || (p.folder && p.folder.startsWith(`${target}/`))) {
				p.folder = '';
			}
		}
		this.writeStore(key, store);
	}

	moveProfile(key: Buffer, id: string, targetFolder = '') {
		const normalized = String(targetFolder || '').trim().replace(/^\/+|\/+$/g, '');
		const store = this.readStore(key);
		const profile = store.profiles.find((p: DbProfile) => p.id === id);
		if (!profile) throw new Error('연결 프로필을 찾을 수 없습니다.');
		if (normalized && !store.folders.includes(normalized)) {
			store.folders.push(normalized);
		}
		profile.folder = normalized;
		this.writeStore(key, store);
		return sanitizeProfileForList(profile);
	}

	moveFolder(key: Buffer, sourceFolder: string, targetParentFolder = '') {
		const src = String(sourceFolder || '').trim().replace(/^\/+|\/+$/g, '');
		const dstParent = String(targetParentFolder || '').trim().replace(/^\/+|\/+$/g, '');
		if (!src) throw new Error('이동할 폴더를 지정하세요.');
		const leaf = src.split('/').pop();
		const nextPath = dstParent ? `${dstParent}/${leaf}` : leaf;
		if (nextPath === src) {
			return { folder: src };
		}
		if (dstParent === src || dstParent.startsWith(`${src}/`)) {
			throw new Error('폴더를 자기 자신이나 하위 폴더로 이동할 수 없습니다.');
		}
		const store = this.readStore(key);
		const remap = (val: string) => {
			if (val === src) return nextPath;
			if (val.startsWith(`${src}/`)) return `${nextPath}${val.slice(src.length)}`;
			return val;
		};
		store.folders = [...new Set(store.folders.map(remap))];
		if (!store.folders.includes(nextPath)) store.folders.push(nextPath);
		for (const p of store.profiles) {
			if (p.folder) p.folder = remap(p.folder);
		}
		this.writeStore(key, store);
		return { folder: nextPath };
	}

	saveProfile(key: Buffer, input: any, existingId: string | null = null) {
		const dialect = input.dialect;
		if (!['mysql', 'mariadb', 'postgres', 'oracle'].includes(dialect)) {
			throw new Error('지원하는 DB 종류는 mysql, mariadb, postgres, oracle 입니다.');
		}
		const name = String(input.name || '').trim();
		const host = String(input.host || '').trim() || 'localhost';
		const port = Number.parseInt(String(input.port ?? DEFAULT_PORTS[dialect]), 10);
		if (!name) throw new Error('연결 이름을 입력하세요.');
		if (!Number.isInteger(port) || port < 1 || port > 65535) {
			throw new Error('포트는 1~65535 사이여야 합니다.');
		}

		const store = this.readStore(key);
		const folder = String(input.folder || '').trim().replace(/^\/+|\/+$/g, '');
		if (folder && !store.folders.includes(folder)) {
			store.folders.push(folder);
		}

		if (existingId) {
			const idx = store.profiles.findIndex((p: DbProfile) => p.id === existingId);
			if (idx === -1) throw new Error('연결 프로필을 찾을 수 없습니다.');
			const prev = store.profiles[idx];
			const updated = {
				...prev,
				name,
				dialect,
				host,
				port,
				database: String(input.database ?? prev.database ?? '').trim(),
				user: String(input.user ?? prev.user ?? '').trim(),
				password: input.clearPassword ? '' : (typeof input.password === 'string' && input.password.length > 0 ? input.password : prev.password),
				readOnly: input.readOnly === true,
				useLocalBridge: input.useLocalBridge === true,
				environment: ['development', 'staging', 'production'].includes(input.environment) ? input.environment : (prev.environment || 'development'),
				folder,
				tls: {
					enabled: Boolean(input.tls?.enabled),
					rejectUnauthorized: input.tls?.rejectUnauthorized !== false
				},
				oracle: dialect === 'oracle'
					? {
						connectType: input.oracle?.connectType === 'sid' ? 'sid' : 'service',
						connectString: typeof input.oracle?.connectString === 'string' ? input.oracle.connectString.trim() : ''
					}
					: undefined,
				connectTimeoutMs: Number(input.connectTimeoutMs) || prev.connectTimeoutMs || 15000
			};
			store.profiles[idx] = updated;
			this.writeStore(key, store);
			return sanitizeProfileForList(updated);
		}

		const created = {
			id: randomUUID(),
			name,
			dialect,
			host,
			port,
			database: String(input.database || '').trim(),
			user: String(input.user || '').trim(),
			password: typeof input.password === 'string' ? input.password : '',
			readOnly: input.readOnly === true,
			useLocalBridge: input.useLocalBridge === true,
			environment: ['development', 'staging', 'production'].includes(input.environment) ? input.environment : 'development',
			folder,
			tls: {
				enabled: Boolean(input.tls?.enabled),
				rejectUnauthorized: input.tls?.rejectUnauthorized !== false
			},
			oracle: dialect === 'oracle'
				? {
					connectType: input.oracle?.connectType === 'sid' ? 'sid' : 'service',
					connectString: typeof input.oracle?.connectString === 'string' ? input.oracle.connectString.trim() : ''
				}
				: undefined,
			connectTimeoutMs: Number(input.connectTimeoutMs) || 15000,
			createdAt: Date.now()
		};
		store.profiles.push(created);
		this.writeStore(key, store);
		return sanitizeProfileForList(created);
	}

	deleteProfile(key: Buffer, id: string) {
		const store = this.readStore(key);
		store.profiles = store.profiles.filter((p: DbProfile) => p.id !== id);
		this.writeStore(key, store);
	}

	async resolveTargetProfile(key: Buffer, input: any) {
		if (input.profileId) {
			const stored = this.getProfileDecrypted(key, input.profileId);
			return {
				...stored,
				...(input.password ? { password: input.password } : {})
			};
		}
		return {
			dialect: input.dialect,
			host: String(input.host || 'localhost').trim(),
			port: Number(input.port) || DEFAULT_PORTS[input.dialect] || 3306,
			database: String(input.database || '').trim(),
			user: String(input.user || '').trim(),
			password: typeof input.password === 'string' ? input.password : '',
			readOnly: input.readOnly === true,
			tls: input.tls || { enabled: false, rejectUnauthorized: true },
			oracle: input.oracle,
			connectTimeoutMs: Number(input.connectTimeoutMs) || 15000
		};
	}

	async testConnection(key: Buffer, input: any) {
		const profile = await this.resolveTargetProfile(key, input);
		return testDbProfile(profile);
	}

	async getCatalog(key: Buffer, profileId: string) {
		const profile = this.getProfileDecrypted(key, profileId);
		return getDbCatalog(profile);
	}

	async getColumns(key: Buffer, profileId: string, schema: string, table: string) {
		const profile = this.getProfileDecrypted(key, profileId);
		return getDbColumns(profile, schema, table);
	}

	async executeQuery(key: Buffer, { profileId, sql, maxRows }: { profileId: string; sql: string; maxRows?: number }) {
		const profile = this.getProfileDecrypted(key, profileId);
		return runDbQuery(profile, sql, maxRows ?? this.defaultMaxRows);
	}

	async explainQuery(key: Buffer, { profileId, sql, analyze = false }: { profileId: string; sql: string; analyze?: boolean }) {
		const profile = this.getProfileDecrypted(key, profileId);
		return explainDbQuery(profile, sql, Boolean(analyze));
	}

	async getObjectDetail(key: Buffer, { profileId, ref }: { profileId: string; ref: DbObjectRef }) {
		const profile = this.getProfileDecrypted(key, profileId);
		return getDbObjectDetail(profile, ref);
	}

	async extractObjectsDdl(key: Buffer, { profileId, objects }: { profileId: string; objects: DbObjectRef[] }) {
		const profile = this.getProfileDecrypted(key, profileId);
		return extractDbObjectsDdl(profile, objects);
	}

	async dropObjects(key: Buffer, { profileId, objects }: { profileId: string; objects: DbObjectRef[] }) {
		const profile = this.getProfileDecrypted(key, profileId);
		return dropDbObjects(profile, objects);
	}

	async executeWithProfile(profile: DbProfile, sql: string, maxRows: number, params: any[] = []) {
		return executeWithDbProfile(profile, sql, maxRows, params);
	}
}
