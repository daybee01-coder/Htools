import { api } from '../core/api.ts';
import { toast } from '../ui/toast.ts';

export const vsmmImages = {
	async saveImage(data: any) {
		return (await api('/api/vsmm/image', { method: 'PUT', body: { data } })).url;
	},
	async readImage(url: string) {
		return (await api('/api/vsmm/image?url=' + encodeURIComponent(url))).data;
	},
	imageError() {
		toast('이미지를 첨부하지 못했습니다. 50 MiB 이하의 PNG, JPEG, GIF, WebP 파일을 사용하세요.');
	}
};
