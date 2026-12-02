'use strict';

const os = require('node:os');
const { EmbedBuilder, SlashCommandBuilder } = require('discord.js');

const { formatBytes, formatDuration } = require('../lib/format');
const { redact } = require('../lib/redaction');
const { collectStats } = require('../lib/system');

function codespaceInfo() {
  const name = process.env.CODESPACE_NAME;
  const folder = process.env.CODESPACE_VSCODE_FOLDER || process.env.GITHUB_WORKSPACE;
  if (name) {
    return {
      detected: true,
      label: `Codespace detected${folder ? ` (${redact(folder)})` : ''}`,
    };
  }
  if (folder) return { detected: true, label: `Dev container detected (${redact(folder)})` };
  return { detected: false, label: 'Not running in a detected Codespace' };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('status')
    .setDescription('Show CPU, memory, disk, uptime, and Codespace status.')
    .setDMPermission(false),

  async execute(interaction, ctx) {
    await interaction.deferReply({ ephemeral: true });

    const [stats, opencodeHealth] = await Promise.all([
      collectStats(ctx.config.paths.terminalCwd),
      ctx.opencode.health().then(
        (info) => ({ ok: true, version: info?.version ?? 'unknown' }),
        (error) => ({ ok: false, error: error.message }),
      ),
    ]);

    const codespace = codespaceInfo();

    const embed = new EmbedBuilder()
      .setTitle('📊 Codespace status')
      .setColor(0x5865f2)
      .addFields(
        {
          name: 'CPU',
          value: [
            `Usage: **${stats.cpu.toFixed(1)}%**`,
            `Cores: ${stats.cpuCount}`,
            `Load: ${stats.load.map((value) => value.toFixed(2)).join(' / ')}`,
          ].join('\n'),
          inline: true,
        },
        {
          name: 'Memory',
          value: [
            `Used: **${stats.memory.usedLabel}** / ${stats.memory.totalLabel}`,
            `Free: ${stats.memory.freeLabel}`,
            `Usage: ${stats.memory.percent}`,
          ].join('\n'),
          inline: true,
        },
        {
          name: 'Disk',
          value: stats.disk
            ? [
                `Used: **${formatBytes(stats.disk.used)}** / ${formatBytes(stats.disk.total)}`,
                `Available: ${formatBytes(stats.disk.available)}`,
                `Usage: ${stats.disk.percent}`,
              ].join('\n')
            : 'Unavailable',
          inline: true,
        },
        {
          name: 'Uptime',
          value: [
            `System: ${formatDuration(stats.systemUptimeMs)}`,
            `Bot: ${formatDuration(stats.botUptimeMs)}`,
          ].join('\n'),
          inline: true,
        },
        {
          name: 'Codespace',
          value: codespace.label,
          inline: true,
        },
        {
          name: 'OpenCode',
          value: opencodeHealth.ok
            ? `Connected locally (v${opencodeHealth.version})`
            : `Unreachable: ${redact(opencodeHealth.error).slice(0, 200)}`,
          inline: true,
        },
        {
          name: 'Working directory',
          value: `\`${ctx.config.paths.terminalCwd}\``,
          inline: false,
        },
      )
      .setFooter({ text: 'Private status — only visible to you.' })
      .setTimestamp(new Date());

    await interaction.editReply({ embeds: [embed] });
  },
};
