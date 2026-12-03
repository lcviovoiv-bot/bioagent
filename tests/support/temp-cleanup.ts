import { rm } from "node:fs/promises";

/**
 * Remove a temporary directory without failing the test on a sandbox quirk.
 *
 * This environment ships a safe-delete shim that intercepts `fs.rm` and routes
 * directories through the platform trash. Trashing a tree it cannot fully
 * enumerate fails with `Error during a 'trash' operation: Unknown`, which turns
 * an already-passing assertion into a hook failure. Windows also refuses to
 * unlink a file another handle still holds (`EBUSY`), which happens when a suite
 * leaves the app's Prisma singleton connected to its temp database. Cleanup is
 * not the subject of these tests, so both cases are logged and ignored; every
 * other error is still raised.
 */
export async function removeTempDir(target: string): Promise<void> {
  try {
    await rm(target, { recursive: true, force: true });
  } catch (error) {
    const message = error instanceof Error ? `${error.message}` : String(error);
    if (!/trash operation|safe-delete|EBUSY|resource busy or locked/.test(message)) throw error;
    console.warn(`[cleanup] platform kept ${target}: ${message}`);
  }
}
