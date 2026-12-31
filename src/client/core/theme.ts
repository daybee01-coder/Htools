export function isLightThemeActive() {
	return document.documentElement.classList.contains('theme-light') || document.body.classList.contains('theme-light');
}
