// 바뀐 코드가 속한 기능을 tests/feature-map.json에서 찾아 필요한 테스트만 실행하고 짧게 보고한다. 사용법은 docs/verification.md에 있다.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { run } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MODULE = '(모듈 코드)';
const EXIT = { ok: 0, failed: 1, askUser: 2 };
// 불러와 쓰면 로컬 포트를 여는 함수. 새로 만들면 여기에 더한다.
const PORT_OPENERS = new Set(['createHtoolsServer', 'createLocalWslBridge', 'openApp', 'openVssh', 'startDatabase', 'startServer', 'startSshServer']);

class AskUser extends Error {}

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
const readSource = path => readFileSync(join(root, path), 'utf8');
const isCode = path => /^(src\/.*\.tsx?|scripts\/.*\.mjs)$/.test(path) && !path.endsWith('.d.ts');

/** 파일의 최상위 함수·상수·API 분기와 줄 범위를 찾는다. 안쪽 함수는 바깥 함수에 포함한다. */
function analyze(path, text) {
	const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
	const lineOf = pos => source.getLineAndCharacterOfPosition(pos).line + 1;
	const nodes = [];
	const routes = [];
	const typeRanges = [];
	const nameOf = node => {
		if (ts.isConstructorDeclaration(node)) return 'constructor';
		if (node.name) return node.name.getText(source);
		const { parent } = node;
		if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) return parent.name.getText(source);
		if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) return parent.left.getText(source);
		return null;
	};
	const add = (name, kind, node) => nodes.push({ name, kind, node, from: lineOf(node.getStart(source)), to: lineOf(node.end) });
	const visit = (node, className, inFunction) => {
		if (ts.isIfStatement(node)) {
			const condition = node.expression.getText(source);
			const paths = [...condition.matchAll(/'(\/[^']*)'/g)].map(match => match[1]);
			if (/pathname/.test(condition) && paths.length && /routes\/|agent\/bridge\.ts/.test(path)) {
				const method = /method === '(\w+)'/.exec(condition)?.[1] ?? '*';
				routes.push({ key: `${path.startsWith('src/agent/') ? 'agent' : 'server'} ${method} ${paths.join('…')}`, from: lineOf(node.getStart(source)), to: lineOf(node.end) });
			}
		}
		if (ts.isFunctionLike(node) && node.body && !inFunction) {
			const name = nameOf(node);
			if (name) {
				add(className ? `${className}.${name}` : name, 'function', node);
				inFunction = true;
			}
		}
		const nextClass = ts.isClassLike(node) && node.name ? node.name.text : className;
		ts.forEachChild(node, child => visit(child, nextClass, inFunction));
	};
	visit(source, null, false);
	for (const statement of source.statements) {
		// 실행에 쓰는 import는 줄이 아니라 이름으로 비교한다(changedImports).
		if (ts.isImportDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
			|| (ts.isExportDeclaration(statement) && statement.isTypeOnly)) {
			typeRanges.push([lineOf(statement.getStart(source)), lineOf(statement.end)]);
		} else if (ts.isVariableStatement(statement)) {
			for (const declaration of statement.declarationList.declarations) {
				const name = declaration.name.getText(source);
				if (!nodes.some(item => item.name === name)) add(name, 'constant', declaration);
			}
		}
	}
	const codeLines = new Set();
	const collect = node => {
		if (node.getChildCount(source) === 0 && node.getWidth(source) > 0) {
			for (let line = lineOf(node.getStart(source)); line <= lineOf(node.end); line++) codeLines.add(line);
		}
		node.getChildren(source).forEach(child => { if (child.kind < ts.SyntaxKind.FirstJSDocNode || child.kind > ts.SyntaxKind.LastJSDocNode) collect(child); });
	};
	return { source, nodes, routes, typeRanges, codeLines, collectLines: () => { if (!codeLines.size) collect(source); return codeLines; } };
}

function functionNames(info) {
	const names = [...new Set(info.nodes.filter(node => node.kind === 'function').map(node => node.name))];
	const hasCode = info.source.statements.some(statement => !ts.isImportDeclaration(statement) && !ts.isInterfaceDeclaration(statement)
		&& !ts.isTypeAliasDeclaration(statement) && !ts.isVariableStatement(statement) && !ts.isExportDeclaration(statement));
	return names.length || !hasCode ? names : [MODULE];
}

function loadMap() {
	const map = JSON.parse(readSource('tests/feature-map.json'));
	const owner = new Map();
	const errors = [];
	const claim = (key, feature) => {
		if (owner.has(key)) errors.push(`두 기능에 중복 등록: ${key} (${owner.get(key).id}, ${feature.id})`);
		owner.set(key, feature);
	};
	for (const feature of map.features) {
		feature.group = feature.id.split('-')[0];
		for (const [file, names] of Object.entries(feature.functions)) for (const name of names) claim(`${file}:${name}`, feature);
		for (const route of feature.api) claim(route, feature);
		for (const test of feature.tests) if (!existsSync(join(root, test))) errors.push(`없는 테스트 파일: ${feature.id} ${test}`);
	}
	const patterns = (map.inProgress ?? []).map(pattern => new RegExp(pattern));
	return { ...map, owner, errors, isInProgress: path => patterns.some(pattern => pattern.test(path)) };
}

/** 코드의 모든 함수·API와 테스트 파일이 분류되어 있는지 확인한다. */
function checkMap(map, infos) {
	const errors = [...map.errors];
	const found = new Set();
	for (const [file, info] of infos) {
		const optional = map.isInProgress(file);
		for (const name of functionNames(info)) {
			const key = `${file}:${name}`;
			found.add(key);
			if (!optional && !map.owner.has(key)) {
				const near = [...new Set(map.features.filter(feature => feature.functions[file]).map(feature => feature.id))];
				errors.push(`분류 안 된 함수: ${key}${near.length ? ` (같은 파일: ${near.join(', ')})` : ''}`);
			}
		}
		for (const { key } of info.routes) {
			found.add(key);
			if (!optional && !map.owner.has(key)) errors.push(`분류 안 된 API: ${key}`);
		}
	}
	for (const [key, feature] of map.owner) if (!found.has(key) && !map.isInProgress(key.slice(0, key.lastIndexOf(':')))) errors.push(`코드에 없는 항목: ${feature.id} ${key}`);
	const used = new Set(map.features.flatMap(feature => feature.tests));
	for (const test of listTests()) if (!used.has(test) && !map.isInProgress(test)) errors.push(`기능에 연결되지 않은 테스트: ${test}`);
	const localPortTests = new Set(map.localPortTests);
	for (const test of listTests()) if (!localPortTests.has(test) && !map.isInProgress(test) && opensLocalPort(test)) errors.push(`localPortTests에 없는 포트 사용 테스트: ${test}`);
	for (const test of localPortTests) if (!used.has(test)) errors.push(`로컬 포트를 사용하는 테스트가 기능에 연결되지 않음: ${test}`);
	return errors;
}

/** 테스트가 포트를 여는 함수를 불러오거나 직접 listen을 부르는지 찾는다. */
function opensLocalPort(path) {
	const visit = node => (ts.isImportSpecifier(node) && PORT_OPENERS.has((node.propertyName ?? node.name).text))
		|| (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'listen')
		|| Boolean(ts.forEachChild(node, visit));
	return visit(ts.createSourceFile(path, readSource(path), ts.ScriptTarget.Latest, true));
}

function listFiles(...patterns) {
	return [...new Set(git('ls-files', '-co', '--exclude-standard', '--', ...patterns).split('\n'))].filter(path => path && existsSync(join(root, path)));
}

const listTests = () => listFiles('tests').filter(path => /\.(test|browser)\.mjs$/.test(path));

/** 도우미 파일을 직접 또는 다른 도우미를 거쳐 쓰는 테스트를 찾는다. */
function testsUsing(helper) {
	const importers = new Map();
	for (const path of listFiles('tests').filter(file => /\.(?:mjs|ts|tsx)$/.test(file))) {
		const source = ts.createSourceFile(path, readSource(path), ts.ScriptTarget.Latest, true);
		const visit = node => {
			let specifier;
			if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
			else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) specifier = node.arguments[0];
			if (specifier && ts.isStringLiteralLike(specifier) && /^\.\.?\//.test(specifier.text)) {
				const dependency = posix.normalize(posix.join(posix.dirname(path), specifier.text));
				if (!importers.has(dependency)) importers.set(dependency, new Set());
				importers.get(dependency).add(path);
			}
			ts.forEachChild(node, visit);
		};
		visit(source);
	}
	const users = follow(importers, [helper], () => true);
	return listTests().filter(test => users.has(test) || users.has(test.replace(/\.browser\.mjs$/, '.entry.ts')));
}

/** 기준과 작업 파일을 비교해 파일별로 바뀐 줄을 돌려준다. 줄 번호는 이전·이후를 따로 둔다. */
function readChanges(base) {
	const changes = new Map();
	let current;
	for (const line of git('-c', 'core.quotePath=false', 'diff', '-U0', '--no-renames', '--no-ext-diff', '--no-color', base, '--').split('\n')) {
		const header = /^diff --git a\/(.*) b\/\1$/.exec(line);
		if (header) changes.set(header[1], current = { before: [], after: [] });
		const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
		if (hunk) {
			const lines = (start, count = '1') => Array.from({ length: Number(count) }, (_, index) => Number(start) + index);
			current.before.push(...lines(hunk[1], hunk[2]));
			current.after.push(...lines(hunk[3], hunk[4]));
		}
	}
	for (const path of git('-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean)) {
		changes.set(path, { before: [], after: null });
	}
	return changes;
}

/** 줄이 속한 가장 안쪽 함수·상수를 찾는다. */
function keyAt(path, info, line) {
	const node = info.nodes.filter(item => item.from <= line && line <= item.to).sort((a, b) => (a.to - a.from) - (b.to - b.from))[0];
	return `${path}:${node ? node.name : MODULE}`;
}

/** 실행에 쓰는 import를 이름별 출처로 읽는다. import type은 뺀다. 이름 없이 불러온 모듈은 따로 둔다. */
function runtimeImports({ source }) {
	const names = new Map();
	const modules = new Set();
	const order = new Set();
	for (const statement of source.statements) {
		if (ts.isExportDeclaration(statement) && !statement.isTypeOnly && statement.moduleSpecifier) order.add(statement.moduleSpecifier.text);
		if (!ts.isImportDeclaration(statement)) continue;
		const from = statement.moduleSpecifier.text;
		const clause = statement.importClause;
		if (clause?.isTypeOnly) continue;
		order.add(from);
		if (!clause) modules.add(from);
		if (!clause) continue;
		if (clause.name) names.set(clause.name.text, `${from} default`);
		if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) names.set(clause.namedBindings.name.text, `${from} *`);
		else clause.namedBindings?.elements.forEach(item => { if (!item.isTypeOnly) names.set(item.name.text, `${from} ${(item.propertyName ?? item.name).text}`); });
	}
	return { names, modules, order };
}

/** import의 출처가 바뀐 이름을 쓰는 함수·상수를 찾는다. 어디서 쓰는지 모르면 파일 전체로 본다. */
function changedImports(path, before, after) {
	const [old, now] = [runtimeImports(before), runtimeImports(after)];
	const keys = new Set();
	const sharedOrder = (first, second) => JSON.stringify([...first].filter(module => second.has(module)));
	if (sharedOrder(old.order, now.order) !== sharedOrder(now.order, old.order)) {
		keys.add(`${path}:${MODULE}`);
		for (const { name } of after.nodes) keys.add(`${path}:${name}`);
	}
	if (old.modules.size !== now.modules.size || [...old.modules].some(module => !now.modules.has(module))) keys.add(`${path}:${MODULE}`);
	for (const name of new Set([...old.names.keys(), ...now.names.keys()])) {
		if (old.names.get(name) === now.names.get(name)) continue;
		let used = false;
		for (const info of [before, after]) {
			const visit = (node, inType) => {
				if (ts.isImportDeclaration(node)) return;
				inType ||= ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node);
				if (ts.isIdentifier(node) && node.text === name) {
					used = true;
					if (!inType) keys.add(keyAt(path, info, info.source.getLineAndCharacterOfPosition(node.getStart(info.source)).line + 1));
				}
				ts.forEachChild(node, child => visit(child, inType));
			};
			visit(info.source, false);
		}
		if (!used) keys.add(`${path}:${MODULE}`);
	}
	return keys;
}

/** 바뀐 줄이 속한 함수·상수·API를 찾는다. 주석과 타입만 바뀐 줄은 타입 검사로 확인하므로 제외한다. */
function touchedKeys(path, info, lines) {
	const keys = new Set();
	const codeLines = info.collectLines();
	for (const line of lines ?? codeLines) {
		if (!codeLines.has(line) || info.typeRanges.some(([from, to]) => from <= line && line <= to)) continue;
		const route = info.routes.find(item => item.from <= line && line <= item.to);
		if (route) keys.add(route.key);
		// API 분기가 바뀌면 같은 라우터의 다른 API도 영향을 받으므로 라우터 함수도 넣는다.
		keys.add(keyAt(path, info, line));
	}
	return keys;
}

/** 함수·상수마다 그것을 직접 쓰는 함수·상수를 찾는다. 파일마다 그것을 불러오는 파일도 찾는다. */
function buildCallers(infos) {
	const callers = new Map();
	const importers = new Map();
	const link = (graph, key, from) => {
		if (key === from) return;
		if (!graph.has(key)) graph.set(key, new Set());
		graph.get(key).add(from);
	};
	for (const config of ['tsconfig.json', 'src/client/tsconfig.json']) {
		const parsed = ts.getParsedCommandLineOfConfigFile(join(root, config), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
		const program = ts.createProgram(parsed.fileNames, parsed.options);
		const checker = program.getTypeChecker();
		for (const source of program.getSourceFiles()) {
			const path = relative(root, source.fileName);
			if (!infos.has(path)) continue;
			const linkSymbol = (symbol, node) => {
				if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
				const declaration = symbol?.valueDeclaration;
				const target = declaration && relative(root, declaration.getSourceFile().fileName);
				if (!declaration || !infos.has(target)) return;
				// 클래스를 쓰는 곳은 생성자를 쓰는 곳으로 본다.
				const name = ts.isClassLike(declaration) ? `${declaration.name?.text}.constructor`
					: infos.get(target).nodes.find(item => item.node.pos === declaration.pos && item.node.end === declaration.end
						|| (declaration.initializer && item.node.pos === declaration.initializer.pos && item.node.end === declaration.initializer.end))?.name;
				if (name) link(callers, `${target}:${name}`, keyAt(path, infos.get(path), source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1));
			};
			const linkModule = specifier => {
				const file = checker.getSymbolAtLocation(specifier)?.valueDeclaration;
				if (file && ts.isSourceFile(file)) link(importers, relative(root, file.fileName), path);
			};
			const visit = node => {
				if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) linkModule(node.moduleSpecifier);
				if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) linkModule(node.arguments[0]);
				if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
				if (ts.isIdentifier(node)) linkSymbol(ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node), node);
				if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
					linkSymbol(checker.getTypeAtLocation(node.parent).getProperty((node.propertyName ?? node.name).getText(source)), node);
				}
				ts.forEachChild(node, visit);
			};
			visit(source);
		}
	}
	return { callers, importers };
}

function deployedTree() {
	try {
		const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
		const tags = docker('image', 'inspect', '--format', '{{join .RepoTags "\\n"}}', docker('inspect', '--format', '{{.Image}}', 'htools'));
		const trees = [...new Set([...tags.matchAll(/:tree-([0-9a-f]+)$/gm)].map(match => match[1]))];
		if (trees.length !== 1) throw new Error(`운영 이미지의 트리 태그가 ${trees.length}개`);
		git('cat-file', '-e', `${trees[0]}^{tree}`);
		return trees[0];
	} catch (error) {
		throw new AskUser(`운영에 배포된 트리를 확인하지 못했습니다. ${String(error.stderr || error.message).trim().split('\n')[0]}`);
	}
}

/** 쓰는 곳을 따라가며 만난 함수·상수를 모은다. goOn이 거짓이면 그곳에서 멈춘다. */
function follow(callers, keys, goOn) {
	const seen = new Set(keys);
	const queue = [...keys];
	for (const key of queue) {
		for (const caller of callers.get(key) ?? []) {
			if (seen.has(caller)) continue;
			seen.add(caller);
			if (goOn(caller, key)) queue.push(caller);
		}
	}
	return seen;
}

function isAdded(base, path) {
	return !git('ls-tree', '--name-only', base, '--', path).trim();
}

/** 변경을 기능과 테스트로 바꾼다. */
function selectChanged(map, infos, base, release) {
	const direct = new Set();
	const affected = new Set();
	const far = new Set();
	const tests = new Set();
	const notes = new Set();
	const keys = new Set();
	let typecheck = false;
	let npmScripts = [];
	const changes = readChanges(base);
	for (const [path, lines] of changes) {
		if (map.isInProgress(path)) {
			if (/^src\/.*\.tsx?$/.test(path)) typecheck = true;
			continue;
		}
		const rule = map.files.find(item => new RegExp(item.match).test(path));
		if (rule) {
			if (rule.full) {
				if (path === 'package.json') npmScripts = changedNpmScripts(base);
				else throw new AskUser(`${path} 변경은 영향 범위를 특정할 수 없습니다.`);
			}
			rule.tests?.forEach(test => tests.add(test));
			if (rule.note) notes.add(`${path}: ${rule.note}`);
		} else if (path.startsWith('tests/')) {
			const name = path.replace(/\.entry\.ts$/, '.browser.mjs');
			if (/\.(test|browser)\.mjs$/.test(name)) {
				if (existsSync(join(root, name))) tests.add(name);
				continue;
			}
			const users = testsUsing(path);
			users.forEach(test => tests.add(test));
			if (!users.length) notes.add(`${path}: 쓰는 테스트를 찾지 못했다`);
		} else if (/^src\/.*\.tsx?$/.test(path) || isCode(path)) {
			if (path.startsWith('src/')) typecheck = true;
			if (!isCode(path)) continue;
			const after = infos.get(path);
			const before = lines.after && !isAdded(base, path) ? analyze(path, git('show', `${base}:${path}`)) : null;
			if (after) touchedKeys(path, after, lines.after).forEach(key => keys.add(key));
			if (before) touchedKeys(path, before, lines.before).forEach(key => keys.add(key));
			if (after && before) changedImports(path, before, after).forEach(key => keys.add(key));
		} else throw new AskUser(`${path}에 맞는 검증 방법이 정해져 있지 않습니다.`);
	}
	if (keys.size) {
		const { callers, importers } = buildCallers(infos);
		const inFile = file => map.features.filter(feature => feature.functions[file]);
		const fileOf = key => key.slice(0, key.lastIndexOf(':'));
		// 함수 밖의 코드는 파일의 모든 기능에 영향을 준다. 상수는 빈 목록이고, 쓰는 곳을 따라가야 한다.
		const featuresOf = key => map.owner.has(key) ? [map.owner.get(key)] : key.endsWith(`:${MODULE}`) ? inFile(fileOf(key)) : [];
		for (const key of keys) {
			const users = [...callers.get(key) ?? []];
			let found = [...featuresOf(key), ...map.owner.has(key) ? [] : users.flatMap(featuresOf)];
			if (!found.length && !users.length) found = inFile(fileOf(key));
			// 다시 내보내기만 하는 파일처럼 기능이 없으면 그 파일을 불러오는 쪽을 본다.
			const files = new Set([fileOf(key)]);
			for (const file of !found.length && !users.length ? files : []) for (const importer of importers.get(file) ?? []) {
				if (inFile(importer).length) found.push(...inFile(importer));
				else files.add(importer);
			}
			// 지운 코드와 분류되지 않은 함수는 타입 검사와 분류 오류로 드러난다.
			const known = key.endsWith(`:${MODULE}`) || infos.get(fileOf(key))?.nodes.some(node => node.kind === 'constant' && key.endsWith(`:${node.name}`));
			if (known && infos.has(fileOf(key)) && !found.length && !users.length) throw new AskUser(`${key}의 변경이 어느 기능에 영향을 주는지 찾지 못했습니다.`);
			found.forEach(feature => direct.add(feature));
		}
		// 상수는 쓰는 함수까지, 함수는 직접 부르는 곳까지 본다. 같은 기능 안에서는 끝까지 따라간다.
		const near = follow(callers, keys, (caller, key) => !map.owner.has(caller) || map.owner.get(caller) === map.owner.get(key));
		near.forEach(key => featuresOf(key).forEach(feature => affected.add(feature)));
		// 배포 전에는 기능 경계를 넘어 끝까지 따라간다.
		if (release) follow(callers, keys, () => true).forEach(key => featuresOf(key).forEach(feature => far.add(feature)));
	}
	direct.forEach(feature => affected.delete(feature));
	const groups = new Set([...direct, ...affected].map(feature => feature.group));
	const selected = release ? map.features.filter(feature => groups.has(feature.group) || far.has(feature)) : [...direct, ...affected];
	selected.forEach(feature => feature.tests.forEach(test => tests.add(test)));
	return { changed: changes.size, direct: [...direct], affected: release ? selected.filter(feature => !direct.has(feature)) : [...affected], tests, notes, typecheck, npmScripts };
}

/** 바뀐 npm 스크립트 이름을 돌려준다. package.json의 다른 곳이 바뀌었으면 영향을 알 수 없다. */
function changedNpmScripts(base) {
	const { scripts: previousScripts = {}, ...previous } = JSON.parse(git('show', `${base}:package.json`));
	const { scripts: currentScripts = {}, ...current } = JSON.parse(readSource('package.json'));
	if (JSON.stringify(previous) !== JSON.stringify(current)) throw new AskUser('package.json 변경은 영향 범위를 특정할 수 없습니다.');

	return [...new Set([...Object.keys(previousScripts), ...Object.keys(currentScripts)])]
		.filter(name => previousScripts[name] !== currentScripts[name]);
}

function command(name, args) {
	return new Promise(done => {
		const child = spawn(name, args, { cwd: root });
		let output = '';
		child.stdout.on('data', data => { output += data; });
		child.stderr.on('data', data => { output += data; });
		child.on('error', error => done({ code: 1, output: error.message }));
		child.on('close', code => done({ code: code ?? 1, output }));
	});
}

/** 샌드박스가 로컬 포트를 막으면 테스트가 모두 실패한 것처럼 보이므로 먼저 확인한다. */
async function requireLocalPort() {
	await new Promise((done, fail) => {
		const server = createServer().once('error', fail).listen(0, '127.0.0.1', () => server.close(done));
	}).catch(error => {
		throw new Error(`실행 환경이 로컬 포트를 막아 테스트를 시작하지 않았습니다(${error.code}). 샌드박스 밖에서 같은 명령을 실행해야 합니다.`);
	});
}

async function runTests(files) {
	const results = new Map(files.map(file => [file, { passed: 0, failed: 0, skipped: 0 }]));
	const failures = [];
	const knownBugs = [];
	const skips = new Map();
	for await (const { type, data } of run({ files: files.map(file => join(root, file)), cwd: root, concurrency: true })) {
		const file = data?.file && relative(root, data.file);
		if (type === 'test:summary' && results.has(file)) {
			const { passed, failed, cancelled, skipped, todo } = data.counts;
			results.set(file, { passed, failed: failed + cancelled, skipped: skipped + todo });
		} else if (data?.skip !== undefined && file) {
			skips.set(file, data.skip);
		} else if (type === 'test:fail' && data.todo !== undefined) {
			knownBugs.push(`${data.name}${typeof data.todo === 'string' ? `: ${data.todo}` : ''}`);
		} else if (type === 'test:fail' && data.details?.error?.failureType !== 'subtestsFailed') {
			const cause = data.details.error?.cause ?? data.details.error;
			failures.push({ file: file ?? data.name, line: data.line, name: data.name, message: String(cause?.message ?? cause), stack: String(cause?.stack ?? '') });
		}
	}
	return { results, failures, knownBugs, skips };
}

function printFeature(feature) {
	console.log(`${feature.id} ${feature.path} > ${feature.name} [${feature.how.join(', ')}] 우선순위 ${feature.priority}`);
	feature.cases.forEach(text => console.log(`  있음: ${text}`));
	feature.gaps.forEach(text => console.log(`  없음: ${text}`));
	feature.tests.forEach(test => console.log(`  테스트: ${test}`));
	for (const [file, names] of Object.entries(feature.functions)) console.log(`  ${file}: ${names.join(', ')}`);
	if (feature.api.length) console.log(`  API: ${feature.api.join(', ')}`);
}

function findFeatures(map, ids) {
	return ids.flatMap(id => {
		const found = map.features.filter(feature => feature.id === id || feature.group === id || feature.path.split(' > ')[0] === id);
		if (!found.length) throw new Error(`없는 기능 ID: ${id}`);
		return found;
	});
}

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: { release: { type: 'boolean' }, all: { type: 'boolean' }, check: { type: 'boolean' }, list: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, base: { type: 'string' } }
	});
	const map = loadMap();
	if (values.list) {
		if (positionals.length) findFeatures(map, positionals).forEach(printFeature);
		else map.features.forEach(feature => console.log(`${feature.id} ${feature.path} > ${feature.name}${feature.tests.length ? '' : ' (테스트 없음)'}`));
		return EXIT.ok;
	}
	const infos = new Map(listFiles('src', 'scripts').filter(isCode).map(path => [path, analyze(path, readSource(path))]));
	const mapErrors = checkMap(map, infos);
	let selection;
	if (values.check) selection = { direct: [], affected: [], tests: new Set(), notes: new Set() };
	else if (values.all) selection = { direct: [], affected: [], tests: new Set(listTests().filter(test => !map.isInProgress(test))), notes: new Set(), typecheck: true };
	else if (positionals.length) {
		const direct = findFeatures(map, positionals);
		selection = { direct, affected: [], tests: new Set(direct.flatMap(feature => feature.tests)), notes: new Set(), typecheck: false };
	} else {
		const base = values.base ?? (values.release ? deployedTree() : 'HEAD');
		selection = selectChanged(map, infos, base, values.release);
		console.log(`변경 파일 ${selection.changed}개 (기준 ${base.slice(0, 12)})`);
	}
	const { direct, affected, notes, typecheck, npmScripts = [] } = selection;
	if (npmScripts.length) notes.add(`package.json의 npm 스크립트 변경(${npmScripts.join(', ')})은 해당 명령의 직접 확인이 필요합니다.`);
	const tests = [...selection.tests].filter(test => positionals.length || !map.isInProgress(test)).sort();
	const inProgress = listFiles('src', 'scripts', 'tests').filter(map.isInProgress);
	if (inProgress.length && !positionals.length) notes.add(`개발 중인 파일 ${inProgress.length}개는 분류와 테스트를 검사하지 않았다. 테스트하려면 기능 ID를 지정한다(${inProgress.slice(0, 3).join(', ')}${inProgress.length > 3 ? ' 등' : ''})`);
	const short = test => test.replace(/^.*\/|\.(test|browser)\.mjs$/g, '');
	if (values['dry-run']) {
		direct.forEach(feature => console.log(`대상 ${feature.id} ${feature.name}`));
		if (affected.length) console.log(`함께 확인: ${affected.slice(0, 15).map(feature => feature.id).join(', ')}${affected.length > 15 ? ` 외 ${affected.length - 15}개` : ''}`);
		console.log(`실행할 테스트: ${tests.map(short).join(', ') || '없음'}${typecheck ? ' + 타입 검사' : ''}`);
		notes.forEach(note => console.log(`확인 필요 ${note}`));
		mapErrors.forEach(error => console.log(`분류 오류: ${error}`));
		return mapErrors.length ? EXIT.failed : npmScripts.length ? EXIT.askUser : EXIT.ok;
	}

	const localPortTests = new Set(map.localPortTests);
	if (tests.some(test => localPortTests.has(test))) await requireLocalPort();
	const problems = [];
	const logs = [];
	const npm = async script => {
		const { code, output } = await command('npm', ['run', '--silent', script]);
		logs.push(`## npm run ${script} (종료 코드 ${code})\n${output}`);
		if (code) problems.push(`${script} 실패: ${output.trim().split('\n').slice(0, 5).join('\n  ')}`);
		return code === 0;
	};
	const [, outcome] = await Promise.all([
		typecheck && npm('typecheck'),
		(async () => {
			if (values.all && !await npm('build')) return null;
			// 앱 서버나 에이전트를 띄우는 테스트는 빌드한 화면과 에이전트 파일을 쓴다.
			const needsBuild = tests.some(test => /helpers\/(server|app)\.mjs|dist\//.test(readSource(test)) || test === 'tests/server/server.test.mjs');
			if (!values.all && needsBuild && !await npm('build:web')) return null;
			return tests.length ? runTests(tests) : null;
		})()
	]);
	const results = outcome?.results ?? new Map();
	for (const { file, line, name, message, stack } of outcome?.failures ?? []) {
		problems.push(`${file}:${line ?? ''} ${name}: ${message.split('\n').slice(0, 3).join(' ').slice(0, 300)}`);
		logs.push(`## ${file} ${name}\n${stack}`);
	}
	const total = { passed: 0, failed: 0, skipped: 0 };
	for (const [file, counts] of results) {
		for (const key of Object.keys(total)) total[key] += counts[key];
		if (outcome.skips.has(file)) notes.add(`${file}: 건너뛴 테스트가 있다(${outcome.skips.get(file)})`);
		else if (!counts.passed && !counts.failed) problems.push(`${file}: 실행된 테스트가 없습니다.`);
		else if (counts.failed && !outcome.failures.some(failure => failure.file === file)) problems.push(`${file}: 실패 ${counts.failed}건`);
	}

	for (const feature of direct) {
		const summary = feature.tests.map(test => {
			const counts = results.get(test);
			return `${short(test)} ${counts ? `${counts.failed ? `실패 ${counts.failed}, ` : ''}통과 ${counts.passed}` : '실행 안 됨'}`;
		}).join(', ');
		console.log(`${feature.id} ${feature.name}: ${summary || '테스트 없음'}`);
	}
	if (affected.length) console.log(`함께 확인: ${affected.slice(0, 15).map(feature => feature.id).join(', ')}${affected.length > 15 ? ` 외 ${affected.length - 15}개` : ''}`);
	const unverified = direct.filter(feature => feature.gaps.length || !feature.tests.length);
	for (const feature of unverified) {
		console.log(`미검증 ${feature.id}: ${feature.gaps.slice(0, 2).join(' / ') || '수동 확인'}${feature.gaps.length > 2 ? ` / 외 ${feature.gaps.length - 2}건` : ''}`);
	}
	notes.forEach(note => console.log(`확인 필요 ${note}`));
	outcome?.knownBugs.forEach(bug => console.log(`알려진 버그 ${bug}`));
	mapErrors.slice(0, 10).forEach(error => console.log(`분류 오류: ${error}`));
	if (mapErrors.length > 10) console.log(`분류 오류 외 ${mapErrors.length - 10}건`);
	problems.slice(0, 10).forEach(problem => console.log(`실패 ${problem}`));
	if (problems.length > 10) console.log(`실패 외 ${problems.length - 10}건`);
	if (problems.length) {
		const log = join(mkdtempSync(join(tmpdir(), 'htools-verify-')), 'verify.log');
		writeFileSync(log, logs.join('\n\n'));
		console.log(`로그: ${log}`);
	}
	const failed = problems.length || mapErrors.length;
	const counts = `테스트 ${tests.length}개 파일, 통과 ${total.passed}, 실패 ${total.failed}, 건너뜀 ${total.skipped}${typecheck ? ', 타입 검사 포함' : ''}`;
	const missing = unverified.length || notes.size ? ` · 미검증 항목 ${unverified.length + notes.size}개` : '';
	console.log(values.check ? `결과: ${failed ? '실패' : '통과'} · 분류한 기능 ${map.features.length}개`
		: `결과: ${failed ? '실패' : npmScripts.length ? '확인 필요' : tests.length ? '통과' : typecheck ? '타입 검사만 통과, 실행한 테스트 없음' : '실행할 테스트 없음'} · ${counts}${missing}`);
	return failed ? EXIT.failed : npmScripts.length ? EXIT.askUser : EXIT.ok;
}

try {
	process.exitCode = await main();
} catch (error) {
	if (!(error instanceof AskUser)) {
		console.log(`결과: 실행 불가 · ${error.message}`);
		process.exitCode = EXIT.failed;
	} else {
		console.log(`결과: 확인 필요 · ${error.message} 전체 검증(npm run verify -- --all)을 할지 사용자에게 묻는다.`);
		process.exitCode = EXIT.askUser;
	}
}
