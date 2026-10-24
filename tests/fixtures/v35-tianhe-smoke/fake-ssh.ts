/**
 * WB6B fake SSH factory for tests/browser…/tianhe-yh-smoke — loaded ONLY via
 * TIANHE_SMOKE_FAKE_SSH by scripts/tianhe-yh-smoke.ts (which refuses fixture
 * paths outside this fixtures directory). Never touches a network socket.
 *
 * Behaviour is selected with FAKE_SSH_MODE:
 *   probe-ok-submit-ok    probe succeeds; script write succeeds; yhbatch
 *                         prints "Submitted batch job 123456"
 *   probe-ok-submit-fail  yhbatch exits 1 with a scheduler error (no job id)
 *   probe-ok-submit-lost  yhbatch RUNS but the SSH response is lost (exec
 *                         throws) — the submission state is UNKNOWN
 *   probe-ok-submit-closed-255  exec returns code 255 with a closed-channel
 *                         message but no scheduler refusal evidence
 *   probe-fail            gateway probe unreachable
 * Every command is appended to the JSONL log at FAKE_SSH_LOG so tests can
 * assert ordering (script write BEFORE yhbatch; no rm/cleanup command).
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname } from "node:path";
import type { HisConfig } from "../../../../src/lib/hpc/his";
import type { TianheGatewayClient, TianheGatewayFactory } from "../../../../src/lib/hpc/gateway";

type ExecResult = { code: number; stdout: string; stderr: string };

function log(entry: Record<string, unknown>) {
  const path = process.env.FAKE_SSH_LOG;
  if (!path) return;
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n", "utf8");
}

export const factory: TianheGatewayFactory = (cfg: HisConfig): TianheGatewayClient => {
  const mode = process.env.FAKE_SSH_MODE ?? "probe-ok-submit-ok";
  return {
    probe: async () => {
      log({ kind: "probe", mode, host: cfg.host });
      return mode !== "probe-fail";
    },
    exec: async (command: string): Promise<ExecResult> => {
      const intentFiles = process.env.TIANHE_SMOKE_STATE_DIR && existsSync(process.env.TIANHE_SMOKE_STATE_DIR)
        ? readdirSync(process.env.TIANHE_SMOKE_STATE_DIR).filter((name) => name.startsWith("run-") && name.endsWith(".json"))
        : [];
      log({ kind: "exec", mode, command, intentExists: intentFiles.length > 0 });
      if (command.includes("OK_PROBE")) {
        return { code: 0, stdout: `/home/${cfg.user}\nfake-login-node\nOK_PROBE\n`, stderr: "" };
      }
      if (command.startsWith("yhi")) {
        return { code: 0, stdout: "PARTITION UP\n", stderr: "" };
      }
      if (command.includes("printf")) {
        return { code: 0, stdout: "", stderr: "" };
      }
      if (command.startsWith("yhbatch")) {
        if (mode === "probe-ok-submit-closed-255") {
          return { code: 255, stdout: "", stderr: "channel closed before exit status" };
        }
        if (mode === "probe-ok-submit-fail") {
          return { code: 1, stdout: "", stderr: "sbatch: error: Batch job submission failed: Invalid partition" };
        }
        if (mode === "probe-ok-submit-lost") {
          // The command executed remotely, but the response never came back.
          throw new Error("fake ssh: channel closed before exit status (response lost)");
        }
        return { code: 0, stdout: "Submitted batch job 123456\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    },
  };
};

export default factory;
