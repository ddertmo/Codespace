'use strict';

const fs = require('node:fs');
const os = require('node:os');

const { formatBytes, percent } = require('./format');

function cpuSnapshot() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    for (const value of Object.values(cpu.times)) total += value;
    idle += cpu.times.idle;
  }
  return { idle, total };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cpuUsage(sampleMs = 400) {
  const start = cpuSnapshot();
  await sleep(sampleMs);
  const end = cpuSnapshot();
  const totalDelta = end.total - start.total;
  const idleDelta = end.idle - start.idle;
  if (totalDelta <= 0) return 0;
  return Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100));
}

async function diskUsage(path) {
  try {
    const stats = await fs.promises.statfs(path);
    const total = stats.blocks * stats.bsize;
    const free = stats.bfree * stats.bsize;
    const available = stats.bavail * stats.bsize;
    return {
      total,
      used: total - free,
      free,
      available,
      percent: percent(total - free, total),
    };
  } catch {
    return null;
  }
}

async function collectStats(path) {
  const [cpu, disk] = await Promise.all([cpuUsage(), diskUsage(path)]);
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const load = os.loadavg();

  return {
    cpu,
    cpuCount: os.cpus().length,
    load,
    memory: {
      total: totalMem,
      free: freeMem,
      used: usedMem,
      percent: percent(usedMem, totalMem),
      usedLabel: formatBytes(usedMem),
      totalLabel: formatBytes(totalMem),
      freeLabel: formatBytes(freeMem),
    },
    disk,
    systemUptimeMs: os.uptime() * 1_000,
    botUptimeMs: process.uptime() * 1_000,
    hostname: process.env.CODESPACE_NAME || os.hostname(),
  };
}

module.exports = { collectStats, cpuUsage, diskUsage };
