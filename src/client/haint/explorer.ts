import { SVG_ICONS } from '../ui/icons.ts';
import { toast } from '../ui/toast.ts';

export function wireImageExplorer(open: (files: File[]) => void) {
	const tree = document.getElementById('haint-tree');
	const clear = document.getElementById('haint-clear-tree');
	const sources = document.getElementById('haint-sources');
	const folder = document.querySelector<HTMLInputElement>('#haint-folder');
	const file = document.querySelector<HTMLInputElement>('#haint-file');
	const rows = new Map<File, HTMLButtonElement>();
	let selected: HTMLButtonElement;

	function select(image?: File) {
		selected?.classList.remove('active');
		selected = rows.get(image);
		selected?.classList.add('active');
	}
	function reset() {
		select();
		rows.clear();
		tree.replaceChildren();
		clear.hidden = true;
		sources.hidden = false;
	}
	function label(row: HTMLElement, name: string, icon: string) {
		row.className = 'tree-row';
		row.innerHTML = '<span class="tree-icon">' + icon + '</span><span class="tree-name"></span>';
		row.lastElementChild.textContent = name;
	}
	function addFile(parent: HTMLElement, image: File) {
		const row = document.createElement('button');
		row.type = 'button';
		label(row, image.name, SVG_ICONS.file);
		row.title = image.webkitRelativePath || image.name;
		row.onclick = () => open([image]);
		rows.set(image, row);
		parent.append(row);
		clear.hidden = false;
		sources.hidden = true;
	}
	function addFiles(files: File[]) {
		for (const image of files) addFile(tree, image);
		if (files.length) open(files);
	}
	function showFolder(files: File[]) {
		const images = files.filter(image => image.type.startsWith('image/') ||
			/\.(avif|bmp|gif|heic|heif|ico|jpe?g|jp2|jxl|pbm|pgm|png|ppm|psd|svg|tga|tiff?|webp)$/i.test(image.name));
		if (!images.length) return toast('폴더에 열 수 있는 이미지가 없습니다.');
		reset();
		const folders = new Map<string, HTMLDetailsElement>();
		const order = new Intl.Collator('ko', { numeric: true });
		images.sort((a, b) => order.compare(a.webkitRelativePath, b.webkitRelativePath));
		for (const image of images) {
			let parent: HTMLElement = tree;
			let path = '';
			for (const name of image.webkitRelativePath.split('/').slice(0, -1)) {
				path += name + '/';
				let group = folders.get(path);
				if (!group) {
					group = document.createElement('details');
					group.open = parent === tree;
					const summary = document.createElement('summary');
					label(summary, name, SVG_ICONS.chevronClosed + SVG_ICONS.folder);
					group.append(summary);
					parent.append(group);
					folders.set(path, group);
				}
				parent = group;
			}
			addFile(parent, image);
		}
	}

	document.getElementById('haint-open-folder').onclick = () => folder.click();
	document.getElementById('haint-open-file').onclick = () => file.click();
	clear.onclick = reset;
	folder.onchange = () => {
		if (folder.files.length) showFolder(Array.from(folder.files));
		folder.value = '';
	};
	file.onchange = () => {
		addFiles(Array.from(file.files));
		file.value = '';
	};
	return { select, addFiles };
}
