// JSX without React: a tiny factory turning elements into text (the loader applies the React preset; this file supplies
// the `h` factory through the pragma). Useful for HTML snippets in logs or object-store reports.
/** @jsx h */
declare global { namespace JSX { interface IntrinsicElements { [element: string]: any } } }
const h = (tag: string, _props: Record<string, unknown> | null, ...children: unknown[]): string => `<${tag}>${children.flat().join('')}</${tag}>`;

export function Dashboard(props: { equity: string; orders: number }): string {
  return <section>equity {props.equity}, orders {props.orders}</section>;
}
