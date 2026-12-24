export default async function () {
  await new Promise((r) => setTimeout(r, 5));
  (globalThis as any).__qcLoaderRan = true;
}
