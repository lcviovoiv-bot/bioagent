import { rm } from "node:fs/promises";

/**
 * Remove a temporary directory without failing the test on a sandbox quirk.
 *
 * This environment ships a safe-delete shim that intercepts `fs.rm` and routes
 * directories through the platform trash. Trashing a tree it cannot fully
 * enumerate fails with `Error during a 'trash' operation: Unknown`, which turns
 * an already-passing assertion into a hook failure. Cleanup is not the subject
 * of these tests, so a shim refusal is logged and ignored; every other error is
 * still raised.
 */
export async function removeTempDir(target: string): Promise<void> {
  try {
    await rm(target, { recursive: true, force: true });
  } catch (error) {
    const message = error instanceof Error ? `${error.message}` : String(error);
    if (!/trash operation|safe-delete/.test(message)) throw error;
    console.warn(`[cleanup] sandbox refused to remove ${target}`);
  }
}
