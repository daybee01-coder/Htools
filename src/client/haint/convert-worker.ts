import { ImageMagick, initializeImageMagick, MagickFormat, MagickReadSettings, ResourceLimits } from '@imagemagick/magick-wasm';

// One conversion per worker. Terminating it frees the decoder's WebAssembly heap.
self.addEventListener('message', async ({ data: file }: MessageEvent<File>) => {
	try {
		const wasm = await fetch(new URL('./magick.wasm', import.meta.url));
		if (!wasm.ok) throw new Error();
		await initializeImageMagick(new Uint8Array(await wasm.arrayBuffer()));
		ResourceLimits.width = ResourceLimits.height = 16384n;
		ResourceLimits.memory = 256n * 1024n * 1024n;
		ResourceLimits.disk = 0n;
		ResourceLimits.listLength = 32n;
		const settings = new MagickReadSettings({ frameCount: 1 });
		if (/\.tga$/i.test(file.name)) settings.format = MagickFormat.Tga;
		const input = new Uint8Array(await file.arrayBuffer());
		const result = ImageMagick.read(input, settings, image => {
			if (image.width * image.height > 16777216) throw new Error();
			image.autoOrient();
			return image.write(MagickFormat.Png, bytes => new Blob([bytes.slice()], { type: 'image/png' }));
		});
		self.postMessage(result);
	} catch {
		self.postMessage(null);
	}
});
