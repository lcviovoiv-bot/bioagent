export async function register() {
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startSshHpcPoller } = await import("@/lib/hpc/ssh-poller");
  startSshHpcPoller();
}
