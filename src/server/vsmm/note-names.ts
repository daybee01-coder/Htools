import { randomBytes } from 'node:crypto';

export const PAGE_EXTENSION = '.vsmm';
export const LEGACY_PAGE_EXTENSION = '.vsmm.md';
export const TEXT_PAGE_EXTENSION = '.txt';

const NOTE_FILE_PREFIX_RE = /^(?<prefix>vsmm_[0-9a-f]{8}__)(?<rest>.+)$/i;
const NOTE_SUFFIX_RE = /(?:\.vsmm\.md|\.vsmm|\.md|\.txt)$/i;

export function noteSuffix(name: string) {
	return NOTE_SUFFIX_RE.exec(name)?.[0] ?? '';
}

export function isTextNote(name: string) {
	return name.toLowerCase().endsWith(TEXT_PAGE_EXTENSION);
}

export function noteFormat(name: string) {
	return isTextNote(name) ? 'text' : 'markdown';
}

export function formatNoteFilePrefix(token: string) {
	return `vsmm_${token.toLowerCase()}__`;
}

export function extractNoteFilePrefix(fileName: string) {
	const match = NOTE_FILE_PREFIX_RE.exec(fileName);
	if (!match?.groups) {
		return '';
	}
	const rest = match.groups.rest;
	const stem = rest.slice(0, rest.length - noteSuffix(rest).length);
	return stem ? match.groups.prefix : '';
}

export function stripNoteFilePrefix(fileName: string) {
	const prefix = extractNoteFilePrefix(fileName);
	return prefix ? fileName.slice(prefix.length) : fileName;
}

export function noteName(name: string) {
	const stripped = stripNoteFilePrefix(name);
	return stripped.slice(0, stripped.length - noteSuffix(stripped).length);
}

export function displayName(id: string) {
	const slash = id.lastIndexOf('/');
	const base = slash === -1 ? id : id.slice(slash + 1);
	return noteName(base);
}

export function validName(name: string) {
	return !!name && name.length <= 200 && !name.startsWith('.') && !name.endsWith('.')
		&& !/[<>:"/\\|?*\x00-\x1f]/.test(name)
		&& !/^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i.test(name);
}

export function generateUid() {
	return randomBytes(6).toString('base64url');
}

export function generateFilePrefix() {
	return formatNoteFilePrefix(randomBytes(4).toString('hex'));
}

function classifyChar(code: number) {
	if (code >= 0x30 && code <= 0x39) return 0;
	if ((code >= 0x41 && code <= 0x5A) || (code >= 0x61 && code <= 0x7A)) return 1;
	if ((code >= 0xAC00 && code <= 0xD7A3) || (code >= 0x1100 && code <= 0x11FF) || (code >= 0x3130 && code <= 0x318F)) return 2;
	return 3;
}

function tokenizeNoteName(input: any) {
	const tokens: any[] = [];
	if (!input) return tokens;
	let start = 0;
	let kind = classifyChar(input.charCodeAt(0));
	for (let i = 1; i < input.length; i++) {
		const nextKind = classifyChar(input.charCodeAt(i));
		if (nextKind !== kind) {
			tokens.push({ kind, value: input.slice(start, i) });
			start = i;
			kind = nextKind;
		}
	}
	tokens.push({ kind, value: input.slice(start) });
	return tokens;
}

export function compareNoteNames(a: string, b: string) {
	if (a === b) return 0;
	const tokensA = tokenizeNoteName(a);
	const tokensB = tokenizeNoteName(b);
	const count = Math.min(tokensA.length, tokensB.length);
	for (let i = 0; i < count; i++) {
		const tokA = tokensA[i];
		const tokB = tokensB[i];
		if (tokA.kind !== tokB.kind) {
			return tokA.kind - tokB.kind;
		}
		let diff = 0;
		if (tokA.kind === 0) {
			const numA = BigInt(tokA.value);
			const numB = BigInt(tokB.value);
			diff = numA < numB ? -1 : numA > numB ? 1 : tokA.value.length - tokB.value.length;
		} else if (tokA.kind === 1) {
			const lowerA = tokA.value.toLowerCase();
			const lowerB = tokB.value.toLowerCase();
			diff = lowerA < lowerB ? -1 : lowerA > lowerB ? 1 : (tokA.value < tokB.value ? -1 : tokA.value > tokB.value ? 1 : 0);
		} else {
			diff = tokA.value.localeCompare(tokB.value, 'ko');
		}
		if (diff !== 0) return diff;
	}
	return tokensA.length - tokensB.length || a.localeCompare(b, 'ko');
}
