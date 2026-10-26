import { existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

/** Reserve a NEW private root before any Prisma/application import or write. */
export function prepareFreshDatabaseFixture(databaseArgument, accountArgument) {
  if (!databaseArgument || !accountArgument || !isAbsolute(databaseArgument) || !isAbsolute(accountArgument)) {
    throw new Error("absolute database and account output paths are required");
  }
  const database = resolve(databaseArgument);
  const account = resolve(accountArgument);
  const root = dirname(database);
  if (dirname(account) !== root || database === account) throw new Error("fixture outputs must be distinct siblings");
  const parent = dirname(root);
  const parentStat = lstatSync(parent);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink() || realpathSync(parent) !== parent) {
    throw new Error("fixture parent must not resolve through a symlink or junction");
  }
  if (existsSync(root)) throw new Error("refusing an existing fixture directory or database");
  if (relative(root, database).startsWith("..") || relative(root, account).startsWith("..")) throw new Error("fixture path escape");
  mkdirSync(root, { recursive: false, mode: 0o700 });
  writeFileSync(database, "", { flag: "wx", mode: 0o600 });
  return { root, database, account, databaseUrl: `file:${database.replaceAll("\\", "/")}` };
}
