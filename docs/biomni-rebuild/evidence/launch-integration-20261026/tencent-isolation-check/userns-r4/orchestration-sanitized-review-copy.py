"""Small, injectable finally-path used by the one-shot remote proposal runner."""
from __future__ import annotations

class OneShotFailure(RuntimeError):
    def __init__(self, phase: str, cause: BaseException | None, cleanup_errors: list[tuple[str, BaseException]]):
        self.phase = phase
        self.cause = cause
        self.cleanup_errors = cleanup_errors
        pieces = [f"one-shot {phase} failed"]
        if cause is not None:
            pieces.append(f"cause={type(cause).__name__}")
        if cleanup_errors:
            pieces.append("cleanup_errors=" + ",".join(f"{name}:{type(err).__name__}" for name, err in cleanup_errors))
        super().__init__("; ".join(pieces))

def run_once(load_profile, start_and_collect, stop_target, unload_profile):
    """Run the three phases, then always attempt scoped stop and owned-profile unload.

    Cleanup is best-effort: OS termination, host loss, or a kernel refusal to
    unload can still prevent completion. Every cleanup exception is surfaced.
    """
    phase = "load"
    cause = None
    cleanup_errors = []
    try:
        load_profile()
        phase = "start_and_collect"
        start_and_collect()
    except BaseException as exc:
        cause = exc
    finally:
        for name, action in (("stop_target", stop_target), ("unload_profile", unload_profile)):
            try:
                action()
            except BaseException as exc:
                cleanup_errors.append((name, exc))
    if cause is not None or cleanup_errors:
        raise OneShotFailure(phase, cause, cleanup_errors) from cause