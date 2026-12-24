import * as A from './cycle-a';
export const b = 'b';
export const partialA = Object.keys(A); // the cycle hands back the partially filled exports, as CommonJS does
