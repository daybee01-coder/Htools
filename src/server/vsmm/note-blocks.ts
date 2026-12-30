import MarkdownIt from 'markdown-it';
import { PAGE_EXTENSION, TEXT_PAGE_EXTENSION } from './note-names.ts';
import type { NoteBlock, Reminder } from './types.ts';

const REMINDER_LINK = '#vsmm-reminder';
const mdParser = new MarkdownIt({ html: true });

export function writeBlocks(blocks: NoteBlock[]) {
	return JSON.stringify({ version: 1, blocks }, undefined, '\t') + '\n';
}

export function readBlocks(text: string) {
	const page = JSON.parse(text.replace(/^\ufeff/, ''));
	if (page?.version !== 1 || !Array.isArray(page.blocks)) {
		throw new Error('유효하지 않은 VSMM 문서입니다.');
	}
	return page.blocks;
}

export function newPage(title: string) {
	return writeBlocks([
		{ type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: title, styles: {} }] },
		{ type: 'paragraph', content: [] }
	]);
}

/** Returns the text written next to a reminder, or an empty string when the reminder is not in the blocks. */
export function reminderText(blocks: NoteBlock[], reminderId: string) {
	const href = reminderId === 'legacy' ? REMINDER_LINK : `${REMINDER_LINK}/${reminderId}`;
	const isReminder = (item: any) => item?.type === 'link' && item.href === href;
	for (const block of blocks) {
		if (Array.isArray(block?.content) && block.content.some(isReminder)) {
			return inlinePlainText(block.content.filter((item: any) => !isReminder(item))).trim();
		}
		const nested: any = Array.isArray(block?.children) ? reminderText(block.children, reminderId) : '';
		if (nested) {
			return nested;
		}
	}
	return '';
}

/** Returns when a stored reminder should notify next, or null when nothing is pending. */
export function nextNotificationTime([, dueAt, , completed, snoozedUntil]: Reminder) {
	return completed ? snoozedUntil : dueAt;
}

function inlinePlainText(content: any) {
	if (typeof content === 'string') return content;
	if (!Array.isArray(content)) return '';
	let out = '';
	for (const item of content) {
		if (!item || typeof item !== 'object') continue;
		if (item.type === 'inlineImage') {
			out += item.props?.caption || item.props?.name || '';
		} else if (item.type === 'text' && typeof item.text === 'string') {
			out += item.text;
		} else if (item.type === 'link') {
			out += inlinePlainText(item.content);
		} else if (typeof item.text === 'string') {
			out += item.text;
		} else if (item.content !== undefined) {
			out += inlinePlainText(item.content);
		}
	}
	return out;
}

function inlineToMarkdown(content: any) {
	if (typeof content === 'string') return content;
	if (!Array.isArray(content)) return '';
	let out = '';
	for (const item of content) {
		if (!item || typeof item !== 'object') continue;
		if (item.type === 'inlineImage') {
			const { caption, name, url } = item.props || {};
			const alt = String(caption || name || '').replace(/[\[\]\\]/g, '\\$&').replace(/[\r\n]+/g, ' ');
			out += typeof url === 'string' && /^(?:\.vsmm-assets\/[a-f0-9]{64}\.(?:png|jpeg|gif|webp)|https:\/\/[^\s<>\\]+)$/.test(url)
				? `![${alt}](${url.replaceAll('(', '%28').replaceAll(')', '%29')})` : alt;
		} else if (item.type === 'link') {
			const label = inlineToMarkdown(item.content) || item.href || '';
			out += `[${label}](${item.href || ''})`;
		} else if (item.type === 'text' && typeof item.text === 'string') {
			let text = item.text;
			const styles = item.styles || {};
			if (styles.code) text = `\`${text}\``;
			if (styles.bold) text = `**${text}**`;
			if (styles.italic) text = `*${text}*`;
			if (styles.strike) text = `~~${text}~~`;
			out += text;
		} else if (typeof item.text === 'string') {
			out += item.text;
		}
	}
	return out;
}

/**
 * Converts BlockNote `.vsmm` JSON into editable Markdown for the cross-platform web/mobile editor.
 */
export function blocksToMarkdown(blocks: NoteBlock[]) {
	const lines: any[] = [];
	const visit = (items: any[], depth: number) => {
		const indent = '  '.repeat(depth);
		let num = 0;
		for (const raw of items) {
			if (!raw || typeof raw !== 'object') continue;
			const type = raw.type || 'paragraph';
			const props = raw.props || {};
			if (type !== 'numberedListItem') num = 0;
			if (type === 'heading') {
				const level = Math.min(6, Math.max(1, Number(props.level) || 1));
				lines.push(`${'#'.repeat(level)} ${inlineToMarkdown(raw.content)}`);
			} else if (type === 'bulletListItem') {
				lines.push(`${indent}- ${inlineToMarkdown(raw.content)}`);
			} else if (type === 'numberedListItem') {
				num = num === 0 ? (Number(props.start) || 1) : num + 1;
				lines.push(`${indent}${num}. ${inlineToMarkdown(raw.content)}`);
			} else if (type === 'checkListItem') {
				lines.push(`${indent}- [${props.checked ? 'x' : ' '}] ${inlineToMarkdown(raw.content)}`);
			} else if (type === 'quote') {
				lines.push(`${indent}> ${inlineToMarkdown(raw.content)}`);
			} else if (type === 'codeBlock') {
				const lang = typeof props.language === 'string' ? props.language : '';
				lines.push(`\`\`\`${lang}\n${inlinePlainText(raw.content)}\n\`\`\``);
			} else if (type === 'divider') {
				lines.push('---');
			} else if (type === 'table' && raw.content && Array.isArray(raw.content.rows)) {
				const rows = raw.content.rows;
				rows.forEach((row: any, idx: number) => {
					const cells = (row.cells || []).map((cell: any) => {
						const cellContent = cell && typeof cell === 'object' && !Array.isArray(cell) && 'content' in cell ? cell.content : cell;
						return inlineToMarkdown(cellContent).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
					});
					lines.push(`| ${cells.join(' | ')} |`);
					if (idx === 0) {
						lines.push(`| ${cells.map(() => '---').join(' | ')} |`);
					}
				});
			} else {
				lines.push(`${indent}${inlineToMarkdown(raw.content)}`);
			}
			if (Array.isArray(raw.children) && raw.children.length > 0) {
				visit(raw.children, depth + 1);
			}
		}
	};
	visit(blocks, 0);
	return lines.join('\n') + '\n';
}

function parseInlineMarkdown(text: string) {
	if (!text) return [];
	const items = [];
	const pattern = /(\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|~~([^~]+)~~)/g;
	let lastIndex = 0;
	let match;
	while ((match = pattern.exec(text)) !== null) {
		if (match.index > lastIndex) {
			items.push({ type: 'text', text: text.slice(lastIndex, match.index), styles: {} });
		}
		if (match[2] !== undefined && match[3] !== undefined) {
			items.push({ type: 'link', href: match[3], content: [{ type: 'text', text: match[2], styles: {} }] });
		} else if (match[4] !== undefined) {
			items.push({ type: 'text', text: match[4], styles: { code: true } });
		} else if (match[5] !== undefined) {
			items.push({ type: 'text', text: match[5], styles: { bold: true } });
		} else if (match[6] !== undefined) {
			items.push({ type: 'text', text: match[6], styles: { italic: true } });
		} else if (match[7] !== undefined) {
			items.push({ type: 'text', text: match[7], styles: { strike: true } });
		}
		lastIndex = pattern.lastIndex;
	}
	if (lastIndex < text.length) {
		items.push({ type: 'text', text: text.slice(lastIndex), styles: {} });
	}
	return items;
}

/**
 * Converts Markdown written in Htools web/mobile editor back to BlockNote `.vsmm` JSON.
 */
export function markdownToBlocksDocument(markdown: string, fallbackTitle = '') {
	const clean = markdown.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
	const lines = clean.split('\n');
	const blocks = [];
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		const fenceMatch = /^```([^\s`]*)\s*$/.exec(line);
		if (fenceMatch) {
			const lang = fenceMatch[1] || 'text';
			const codeLines = [];
			i++;
			while (i < lines.length && !/^```\s*$/.test(lines[i])) {
				codeLines.push(lines[i]);
				i++;
			}
			if (i < lines.length) i++;
			blocks.push({
				type: 'codeBlock',
				props: { language: lang },
				content: codeLines.length ? [{ type: 'text', text: codeLines.join('\n'), styles: {} }] : []
			});
			continue;
		}
		const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
		if (headingMatch) {
			blocks.push({
				type: 'heading',
				props: { level: headingMatch[1].length },
				content: parseInlineMarkdown(headingMatch[2])
			});
			i++;
			continue;
		}
		const checkMatch = /^\s*[-*]\s+\[([ xX])\]\s*(.*)$/.exec(line);
		if (checkMatch) {
			blocks.push({
				type: 'checkListItem',
				props: { checked: checkMatch[1].toLowerCase() === 'x' },
				content: parseInlineMarkdown(checkMatch[2])
			});
			i++;
			continue;
		}
		const bulletMatch = /^\s*[-*+]\s+(.*)$/.exec(line);
		if (bulletMatch) {
			blocks.push({
				type: 'bulletListItem',
				content: parseInlineMarkdown(bulletMatch[1])
			});
			i++;
			continue;
		}
		const numMatch = /^\s*(\d+)\.\s+(.*)$/.exec(line);
		if (numMatch) {
			blocks.push({
				type: 'numberedListItem',
				props: { start: Number.parseInt(numMatch[1], 10) || 1 },
				content: parseInlineMarkdown(numMatch[2])
			});
			i++;
			continue;
		}
		const quoteMatch = /^\s*>\s?(.*)$/.exec(line);
		if (quoteMatch) {
			blocks.push({
				type: 'quote',
				content: parseInlineMarkdown(quoteMatch[1])
			});
			i++;
			continue;
		}
		if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
			blocks.push({ type: 'divider' });
			i++;
			continue;
		}
		if (line.trim() === '' && i === lines.length - 1 && blocks.length > 0) {
			i++;
			continue;
		}
		blocks.push({
			type: 'paragraph',
			content: parseInlineMarkdown(line)
		});
		i++;
	}

	if (blocks.length === 0) {
		return newPage(fallbackTitle || '메모');
	}
	return writeBlocks(blocks);
}

export function blocksToPlainText(blocks: NoteBlock[]) {
	const lines: any[] = [];
	const visit = (items: any[], depth: number) => {
		const indent = '  '.repeat(depth);
		let num = 0;
		for (const raw of items) {
			if (!raw || typeof raw !== 'object') continue;
			const type = raw.type || '';
			const props = raw.props || {};
			if (type !== 'numberedListItem') num = 0;
			if (type === 'bulletListItem') {
				lines.push(`${indent}• ${inlinePlainText(raw.content)}`);
			} else if (type === 'numberedListItem') {
				num = num === 0 ? (Number(props.start) || 1) : num + 1;
				lines.push(`${indent}${num}. ${inlinePlainText(raw.content)}`);
			} else if (type === 'checkListItem') {
				lines.push(`${indent}${props.checked ? '[x] ' : '[ ] '}${inlinePlainText(raw.content)}`);
			} else if (type === 'divider') {
				lines.push(`${indent}---`);
			} else if (type === 'table' && raw.content && Array.isArray(raw.content.rows)) {
				for (const row of raw.content.rows) {
					const cells = (row.cells || []).map((cell: any) => {
						const cellContent = cell && typeof cell === 'object' && !Array.isArray(cell) && 'content' in cell ? cell.content : cell;
						return inlinePlainText(cellContent).replace(/\r?\n/g, ' ');
					});
					lines.push(`${indent}${cells.join('\t')}`);
				}
			} else {
				lines.push(`${indent}${inlinePlainText(raw.content)}`);
			}
			if (Array.isArray(raw.children) && raw.children.length > 0) {
				visit(raw.children, depth + 1);
			}
		}
	};
	visit(blocks, 0);
	return lines.join('\n').replace(/\n+$/, '');
}

export function noteContentToPlainText(text: string, suffix: string) {
	const lower = suffix.toLowerCase();
	if (lower === TEXT_PAGE_EXTENSION) return text;
	if (lower === PAGE_EXTENSION) {
		try {
			const plain = blocksToPlainText(readBlocks(text));
			return plain ? plain + '\n' : '';
		} catch {
			return text;
		}
	}
	return text;
}

export function plainTextToBlocksDocument(text: string, title: string) {
	const clean = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
	if (!clean.trim()) return newPage(title);
	const lines = clean.replace(/\n$/, '').split('\n');
	const trimmedTitle = title.trim();
	const bodyLines = trimmedTitle && lines[0].trim() === trimmedTitle ? lines.slice(1) : lines;
	const blocks: NoteBlock[] = [
		{ type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: trimmedTitle || lines[0], styles: {} }] }
	];
	if (bodyLines.length === 0) {
		blocks.push({ type: 'paragraph', content: [] });
	} else {
		for (const line of bodyLines) {
			blocks.push({ type: 'paragraph', content: line ? [{ type: 'text', text: line, styles: {} }] : [] });
		}
	}
	return writeBlocks(blocks);
}

export function renderMarkdownHtml(markdown: string) {
	return mdParser.render(markdown || '');
}
