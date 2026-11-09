import traceback
import a1_kernel_adapter as adapter

class W:
    def execute(self, code, runtime="python", timeout_seconds=600):
        return {"status": "completed", "text": "42\n"}

ROOT = r"E:\ResDomain\_parity\wp3-kernel\upstream\biomni"
events = []
try:
    out = adapter.run_turn(
        "What is 6 * 7?",
        ["<think>Compute the product.</think><execute>print(6 * 7)</execute>",
         "<think>The observation shows 42.</think><solution>The answer is 42.</solution>"],
        executor=W(), upstream_root=ROOT, enabled=True, timeout_seconds=60,
        on_event=events.append,
    )
    print("OK", out.reply, len(events))
except Exception as error:
    print("ERR", type(error).__name__, error)
    traceback.print_exc()