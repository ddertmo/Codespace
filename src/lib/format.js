'use strict';

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'unknown';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return 'unknown';
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  if (seconds || parts.length === 0) parts.push(`${seconds}s`);
  return parts.join(' ');
}

function truncate(text, max) {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  if (max <= 20) return value.slice(0, max);
  return `${value.slice(0, max - 15)}\n… (truncated)`;
}

function codeBlock(text, max = 1_850) {
  const language = 'bash';
  const innerBudget = Math.max(1, max - language.length - 8);
  const clipped = truncate(String(text ?? ''), innerBudget);
  return `\`\`\`${language}\n${clipped}\n\`\`\``;
}

function splitMessage(text, max = 1_900) {
  const value = String(text ?? '');
  if (value.length <= max) return [value];

  const chunks = [];
  let remaining = value;
  while (remaining.length > max) {
    let splitAt = remaining.lastIndexOf('\n', max);
    if (splitAt < max * 0.5) splitAt = remaining.lastIndexOf(' ', max);
    if (splitAt < max * 0.5) splitAt = max;
    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).replace(/^\n/, '');
  }
  if (remaining.length) chunks.push(remaining);
  return chunks;
}

function percent(part, total) {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return '0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  codeBlock,
  formatBytes,
  formatDuration,
  percent,
  sleep,
  splitMessage,
  truncate,
};
