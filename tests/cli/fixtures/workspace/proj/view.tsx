/** @jsx h */
const h = (tag: string, props: Record<string, unknown> | null, ...children: unknown[]) => ({ tag, props, children });
export const view = <div id="x">{'hi'}</div>;
