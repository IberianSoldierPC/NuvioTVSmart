"use strict";

// Test build only: notes which TV process dies, and what memory looked like in
// the seconds before, even while the app itself is gone.
var fs = require("fs");
var path = require("path");

var WATCHED = /^(WebAppMgr|starfish-med|umediaserver|sam$|space\.nuvio)/;
var SAMPLE_MS = 1000;
var KEPT_SAMPLES = 12;
var KEPT_EVENTS = 4;

function createProcessWatch(options) {
  var proc = (options && options.proc) || "/proc";
  var file = options && options.file;
  var now = (options && options.now) || Date.now;
  var known = Object.create(null);
  var samples = [];
  var events = [];
  var timer = null;

  try {
    events = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(events)) events = [];
  } catch (_) {
    // No earlier event.
  }

  function text(name) {
    try {
      return fs.readFileSync(path.join(proc, name), "utf8");
    } catch (_) {
      return "";
    }
  }

  function kb(source, name) {
    var match = new RegExp("^" + name + ":?\\s+(\\d+)", "m").exec(source);
    return match ? Number(match[1]) : 0;
  }

  function describe(pid) {
    var name = text(pid + "/comm").trim();
    if (!WATCHED.test(name)) return "";
    var type = /--type=([\w-]+)/.exec(text(pid + "/cmdline"));
    return name.slice(0, 9) + (type ? ":" + type[1].slice(0, 8) : "") + "#" + pid;
  }

  function check() {
    var pids;
    try {
      pids = fs.readdirSync(proc).filter(function (name) {
        return /^\d+$/.test(name);
      });
    } catch (_) {
      return;
    }
    var alive = Object.create(null);
    var parts = [];
    pids.forEach(function (pid) {
      // A new process gets its final name a moment after it starts.
      if (!known[pid] || known[pid].checks < 3) {
        known[pid] = { label: describe(pid), checks: ((known[pid] || {}).checks || 0) + 1 };
      }
      alive[pid] = true;
      if (!known[pid].label) return;
      var status = text(pid + "/status");
      parts.push(
        known[pid].label +
          " " +
          Math.round(kb(status, "VmRSS") / 1024) +
          "+" +
          Math.round(kb(status, "VmSwap") / 1024) +
          " oom" +
          (text(pid + "/oom_score_adj").trim() || "?")
      );
    });
    var gone = Object.keys(known).filter(function (pid) {
      return !alive[pid];
    });
    var labels = gone
      .map(function (pid) {
        return known[pid].label;
      })
      .filter(Boolean);
    gone.forEach(function (pid) {
      delete known[pid];
    });
    var memory = text("meminfo");
    var vm = text("vmstat");
    var line =
      new Date(now()).toTimeString().slice(0, 8) +
      " tv " +
      Math.round(kb(memory, "MemAvailable") / 1024) +
      " swap " +
      Math.round(kb(memory, "SwapFree") / 1024) +
      " kill " +
      (/^oom_kill /m.test(vm) ? kb(vm, "oom_kill") : "?") +
      " | " +
      parts.join(", ");
    if (labels.length) {
      events.push({ at: now(), gone: labels, before: samples.slice(-KEPT_SAMPLES), after: line });
      events = events.slice(-KEPT_EVENTS);
      try {
        fs.writeFileSync(file, JSON.stringify(events));
      } catch (_) {
        // The running service still has them.
      }
    }
    samples.push(line);
    samples = samples.slice(-KEPT_SAMPLES);
  }

  return {
    check: check,
    events: function () {
      return events;
    },
    start: function () {
      if (timer) return;
      check();
      timer = setInterval(check, SAMPLE_MS);
      timer.unref();
    }
  };
}

module.exports = { createProcessWatch: createProcessWatch };
