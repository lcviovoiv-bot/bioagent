// Standalone fault-injection child: never touches application data or sockets.
// The parent withholds "release" until it has enforced its deadline.
const { Worker } = require("node:worker_threads");
const mode = process.argv[2];
if (!process.send || !["before-hook", "after-hook"].includes(mode)) throw new Error("invalid child invocation");
const original = Worker.prototype.postMessage;
function install() { Worker.prototype.postMessage = function () {}; }
if (mode === "after-hook") install();
process.on("message", (message) => {
  if (message === "release" && mode === "before-hook") install();
});
process.send({ ready: true, mode, hookInstalled: Worker.prototype.postMessage !== original });
