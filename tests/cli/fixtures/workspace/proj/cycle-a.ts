import { b } from './cycle-b';
export const a = 'a';
export const seenB = () => b;
