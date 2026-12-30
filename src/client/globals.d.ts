// index.html이 <script>로 먼저 불러오는 라이브러리와 브라우저 확장 API.
interface Window {
	Terminal: any;
	FitAddon: any;
}

interface Navigator {
	standalone?: boolean;
	windowControlsOverlay?: any;
}

declare module '/vendor/ghostty/*';

declare module '*.css';
