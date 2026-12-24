// required by Node's own `require` (createRequire) through the registered .ts hook
export const plain: string = 'plain-ts';
export default function greet(name: string): string { return `hi ${name}`; }
