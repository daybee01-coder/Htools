/** 요소 종류가 선택자마다 달라 any로 반환한다. 필요한 곳에서 타입을 좁혀 쓴다. */
export const qs = (sel: string, root: ParentNode = document): any => root.querySelector(sel);
export const qsa = (sel: string, root: ParentNode = document): any[] => Array.from(root.querySelectorAll(sel));
