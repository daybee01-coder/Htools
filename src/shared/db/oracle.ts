let oracleModulePromise: Promise<any>;
export async function loadOracleDb() {
	oracleModulePromise ??= import('oracledb').then(m => {
		const mod = m.default || m;
		try {
			if (mod.CLOB && (!Array.isArray(mod.fetchAsString) || !mod.fetchAsString.includes(mod.CLOB))) {
				mod.fetchAsString = [mod.CLOB];
			}
		} catch { /* ignore */ }
		return mod;
	});
	return oracleModulePromise;
}
