import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const { createProcessWatch } = createRequire(import.meta.url)(
  "../services/webos/src/processWatch.js"
);

test("the watch keeps the memory from before a web process died, across a service restart", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "watch-"));
  const proc = path.join(root, "proc");
  const file = path.join(root, "events.json");
  const add = (pid, comm, cmdline) => {
    fs.mkdirSync(path.join(proc, pid), { recursive: true });
    fs.writeFileSync(path.join(proc, pid, "comm"), `${comm}\n`);
    fs.writeFileSync(path.join(proc, pid, "cmdline"), cmdline);
    fs.writeFileSync(path.join(proc, pid, "status"), "VmRSS:\t 91136 kB\nVmSwap:\t 40960 kB\n");
    fs.writeFileSync(path.join(proc, pid, "oom_score_adj"), "300\n");
  };
  add("10", "WebAppMgr", "WebAppMgr\0--type=renderer\0");
  add("11", "sh", "sh");
  fs.writeFileSync(path.join(proc, "meminfo"), "MemAvailable: 108544 kB\nSwapFree: 198656 kB\n");
  fs.writeFileSync(path.join(proc, "vmstat"), "oom_kill 2\n");

  const watch = createProcessWatch({ proc, file });
  watch.check();
  fs.rmSync(path.join(proc, "11"), { recursive: true });
  watch.check();
  assert.equal(watch.events().length, 0);

  fs.rmSync(path.join(proc, "10"), { recursive: true });
  fs.writeFileSync(path.join(proc, "vmstat"), "oom_kill 3\n");
  watch.check();
  const [event] = createProcessWatch({ proc, file }).events();
  assert.deepEqual(event.gone, ["WebAppMgr:renderer#10"]);
  assert.match(
    event.before.at(-1),
    /tv 106 swap 194 kill 2 \| WebAppMgr:renderer#10 89\+40 oom300/
  );
  assert.match(event.after, /kill 3/);
  fs.rmSync(root, { recursive: true });
});
