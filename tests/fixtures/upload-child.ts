/** Test-only independent upload process. No production hooks are installed. */
type Options = {
  root: string; userId: string; uploadId: string; operation: "put" | "complete";
  body?: string; pause?: "snapshot" | "part-published" | "final-published";
};

const options = JSON.parse(process.argv[2]) as Options;
let phase = "bootstrap";
const expired = () => { console.error(`upload child timeout during ${phase}`); process.exit(124); };
let deadline = setTimeout(expired, 120_000);
let prisma: typeof import("../../src/lib/db").prisma | undefined;
// Install this before loading application modules; a fast parent cannot send
// go before the child has a listener ready to receive it.
const go = new Promise<void>((resolve) => {
  const onMessage = (message: unknown) => {
    if (message && typeof message === "object" && "type" in message && message.type === "go") {
      process.off("message", onMessage);
      resolve();
    }
  };
  process.on("message", onMessage);
});

async function send(message: object) {
  await new Promise<void>((resolve, reject) => {
    if (!process.send) return reject(new Error("IPC required"));
    process.send({ ...message, pid: process.pid }, (error) => error ? reject(error) : resolve());
  });
}

async function pause(snapshot?: object) {
  phase = `${options.pause}:paused`;
  const resume = new Promise<void>((resolve) => {
    const onMessage = (message: unknown) => {
      if (message && typeof message === "object" && "type" in message && message.type === "release") {
        process.off("message", onMessage);
        resolve();
      }
    };
    process.on("message", onMessage);
  });
  await send({ type: "paused", phase: options.pause, snapshot });
  await resume;
  phase = "operation";
}

async function main() {
  ({ prisma } = await import("../../src/lib/db"));
  const uploads = await import("../../src/lib/uploads/session");
  process.chdir(options.root);
  let armed = Boolean(options.pause);
  prisma.$use(async (params, next) => {
    const sameUpload = params.model === "UploadSession" && params.args?.where?.id === options.uploadId;
    if (armed && options.pause === "snapshot" && sameUpload && params.action === "findUnique") {
      armed = false;
      const snapshot = await next(params);
      await pause({ status: snapshot.status, receivedJson: snapshot.receivedJson, fileId: snapshot.fileId });
      return snapshot;
    }
    if (armed && options.pause === "part-published" && sameUpload && params.action === "updateMany" && !params.runInTransaction) {
      armed = false;
      await pause();
    }
    if (armed && options.pause === "final-published" && params.model === "ProjectFile" &&
        params.action === "create" && params.args.data.name === `${options.uploadId}.bin`) {
      armed = false;
      await pause({ transactional: params.runInTransaction });
    }
    return next(params);
  });
  await prisma.$connect();
  phase = "ready-awaiting-go";
  await send({ type: "ready" });
  await go;
  clearTimeout(deadline);
  phase = "operation";
  deadline = setTimeout(expired, 30_000);
  const result = options.operation === "put"
    ? await uploads.putUploadPart({
      userId: options.userId, uploadId: options.uploadId, partNumber: 0, body: Buffer.from(options.body!, "base64"),
    })
    : await uploads.completeUploadSession({ userId: options.userId, uploadId: options.uploadId });
  await send({ type: "result", ok: true, result });
  phase = "disconnect";
}

main().catch(async (error: unknown) => {
  const failure = error as { name?: string; message?: string; status?: number };
  await send({ type: "result", ok: false, error: { name: failure.name, message: failure.message, status: failure.status } });
}).finally(async () => {
  await prisma?.$disconnect();
  clearTimeout(deadline);
  process.disconnect?.();
});
