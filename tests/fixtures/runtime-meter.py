"""POSIX helper for one timed child. Keep process metadata off the CLI wire."""
import json
import os
import signal
import subprocess
import sys
import threading
import time


def processes():
    # No arguments or environments. Follow parentage across process groups.
    listing = subprocess.check_output(
        ["/bin/ps", "-axo", "pid=,ppid=,rss=,stat="], timeout=2)
    rows = {}
    for line in listing.splitlines():
        pid, parent, rss, state = line.split()
        rows[int(pid)] = (int(parent), int(rss) * 1024, state[:1])
    return rows


def resident(root):
    rows = processes()
    if root not in rows or rows[root][0] != os.getpid() or not rows[root][1]:
        return None
    children = {}
    for pid, (parent, _, _) in rows.items():
        children.setdefault(parent, []).append(pid)
    total = 0
    pending = [root]
    while pending:
        pid = pending.pop()
        total += rows[pid][1]
        pending.extend(children.get(pid, []))
    return total, total > rows[root][1]


def stop_tree(root):
    # Never signal cached sample PIDs. First pin our own unreaped child,
    # then stop each generation before enumerating the next. Stopped
    # parents cannot spawn more children or reap and recycle child PIDs.
    try:
        if os.waitpid(root, os.WNOHANG)[0]:
            return
    except ChildProcessError:
        return
    frozen = {root: os.getpid()}
    deadline = time.monotonic() + 3
    try:
        os.kill(root, signal.SIGSTOP)
        while time.monotonic() < deadline:
            rows = processes()
            # Drop any branch whose parentage changed before shutdown.
            # Insertion order always puts parents before their children.
            for pid, parent in list(frozen.items()):
                if pid != root and (parent not in frozen or
                                    pid not in rows or rows[pid][0] != parent):
                    del frozen[pid]
            if root not in rows or rows[root][0] != os.getpid():
                break
            if any(rows[pid][2] not in (b'T', b'Z') for pid in frozen):
                time.sleep(0.01)
                continue
            children = {pid: parent for pid, (parent, _, state) in processes().items()
                        if parent in frozen and pid not in frozen and state != b'Z'}
            if not children:
                break
            for pid, parent in children.items():
                try:
                    os.kill(pid, signal.SIGSTOP)
                    frozen[pid] = parent
                except ProcessLookupError:
                    pass
    finally:
        for pid in reversed(frozen):
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        os.waitpid(root, 0)


class Cancelled(Exception):
    pass


def run():
    mode = sys.argv[1]
    if mode not in ('leaf', 'tree', 'family'):
        return 1
    tree = mode != 'leaf'
    done = threading.Event()
    samples = []
    errors = []
    cancelled = waiting = False

    def interrupt(*_):
        nonlocal cancelled
        cancelled = True
        if waiting:
            raise Cancelled

    def observe():
        try:
            while not done.is_set():
                # The ps process is a sibling, so it contributes no measured RSS.
                sample = resident(pid)
                if sample:
                    samples.append(sample)
                done.wait(0.025)
        except Exception:
            errors.append(True)

    os.set_inheritable(3, False)
    if tree:
        signal.signal(signal.SIGTERM, interrupt)
    start = time.perf_counter_ns()
    pid = os.posix_spawn(sys.argv[2], sys.argv[2:], os.environ)
    if tree:
        thread = threading.Thread(target=observe)
        thread.start()
    try:
        waiting = True
        if cancelled:
            raise Cancelled
        _, status, usage = os.wait4(pid, 0)
        elapsed = (time.perf_counter_ns() - start) / 1e6
    except Cancelled:
        waiting = False
        done.set()
        stop_tree(pid)
        return 1
    finally:
        waiting = False
        done.set()
        if tree:
            thread.join()
    if errors or cancelled or (tree and not samples) or not os.WIFEXITED(status):
        return 1
    if mode == 'family' and not any(child for _, child in samples):
        return 1
    # Darwin reports bytes, Linux reports KiB. wait4 also catches short
    # single-process commands that exit between two polling intervals.
    high = usage.ru_maxrss * (1 if sys.platform == 'darwin' else 1024)
    peak = max([high] + [total for total, _ in samples])
    report = dict(pid=pid, ms=elapsed, peakBytes=peak, status=os.WEXITSTATUS(status))
    os.write(3, json.dumps(report).encode())
    return 0


if __name__ == '__main__':
    sys.exit(run())
