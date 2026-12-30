export function normalizeLines(text: string) {
	return String(text ?? '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
}

export function formatSize(bytes: number) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
