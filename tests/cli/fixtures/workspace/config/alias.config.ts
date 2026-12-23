// async factory of the alias table (module name → exports)
export default async () => ({ 'virtual-pkg': { hello: () => 'from alias' } });
