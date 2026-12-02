'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { EmbedBuilder, SlashCommandBuilder } = require('discord.js');

const { addSecret, redact } = require('../lib/redaction');
const { truncate } = require('../lib/format');

const execFileAsync = promisify(execFile);

function binaryCandidates() {
  return [
    process.env.OPENCODE_BIN,
    'opencode',
    path.join(os.homedir(), '.opencode', 'bin', 'opencode'),
  ].filter(Boolean);
}

async function runServiceCommand(args) {
  let lastError = null;

  for (const binary of binaryCandidates()) {
    try {
      const { stdout, stderr } = await execFileAsync(binary, ['service', ...args], {
        timeout: 20_000,
        windowsHide: true,
        maxBuffer: 256 * 1024,
      });
      return { binary, stdout, stderr };
    } catch (error) {
      lastError = error;
    }
  }

  // Do not forward raw CLI output in error messages; it can contain credentials.
  if (lastError) {
    throw new Error(`OpenCode service command failed (${args.join(' ') || 'service'}).`);
  }
  throw new Error('Could not find the opencode executable.');
}

function parseUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s]+/);
  return match ? match[0].replace(/[),.;]+$/, '') : null;
}

function readServiceFile(serviceFile) {
  try {
    const parsed = JSON.parse(fs.readFileSync(serviceFile, 'utf8'));
    return {
      username: 'opencode',
      remote: typeof parsed.remote === 'string' ? parsed.remote : null,
    };
  } catch {
    return { username: 'opencode', remote: null };
  }
}

// Read the OpenCode password only to register it for output redaction; never return it to callers that render output.
function readServicePassword(serviceFile) {
  try {
    const parsed = JSON.parse(fs.readFileSync(serviceFile, 'utf8'));
    return typeof parsed.password === 'string' && parsed.password.length > 0 ? parsed.password : null;
  } catch {
    return null;
  }
}

async function restartOpenCode(ctx) {
  const restart = await runServiceCommand(['restart']);
  const status = await runServiceCommand(['status']).catch(() => ({ stdout: restart.stdout, stderr: '' }));

  const url =
    parseUrl(status.stdout) ||
    parseUrl(status.stderr) ||
    parseUrl(restart.stdout) ||
    parseUrl(restart.stderr);
  const serviceFile = ctx.config.code.serviceFile;
  const credentials = readServiceFile(serviceFile);
  const remote = credentials.remote || null;
  const password = readServicePassword(serviceFile);

  // Make sure the password is scrubbed if it ever appears in command output.
  if (password) addSecret(password);

  const output = [restart.stdout, restart.stderr, status.stdout, status.stderr]
    .filter((value) => value && value.trim())
    .join('\n')
    .trim();

  return {
    url,
    remote,
    username: credentials.username,
    // Password is intentionally NOT returned; it must never reach Discord or logs.
    serviceFile,
    output: truncate(redact(output), 900),
  };
}

module.exports = {
  parseUrl,
  readServiceFile,
  restartOpenCode,
  data: new SlashCommandBuilder()
    .setName('restart')
    .setDescription('Restart the local OpenCode service and show its connection details (authorized users only).')
    .setDMPermission(false),

  async execute(interaction, ctx) {
    if (!ctx.config.discord.isAllowed(interaction.user.id)) {
      await interaction.reply({
        content: 'Not authorized. This bot is private.',
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      const details = await restartOpenCode(ctx);

      // The service may have changed its URL or credentials during the
      // restart; force the API client to rediscover it on the next request.
      ctx.opencode.invalidateService();

      const fields = [
        {
          name: 'Local URL',
          value: details.url ? `\`${details.url}\`` : 'Not reported by `opencode service status`',
          inline: false,
        },
        {
          name: 'Username',
          value: `\`${details.username}\``,
          inline: true,
        },
      ];

      if (details.remote) {
        fields.push({
          name: 'Remote URL',
          value: `\`${details.remote}\``,
          inline: false,
        });
      }

      if (details.output) {
        fields.push({
          name: 'Command output',
          value: `\`\`\`\n${details.output.replace(/```/g, '``\\u200b`')}\n\`\`\``,
          inline: false,
        });
      }

      const embed = new EmbedBuilder()
        .setTitle('🔄 OpenCode service restarted')
        .setColor(0x57f287)
        .setDescription(
          'The local OpenCode service was restarted. Connection password is never shown.',
        )
        .addFields(...fields)
        .setFooter({ text: `Service file: ${redact(details.serviceFile)}` })
        .setTimestamp(new Date());

      await interaction.editReply({ embeds: [embed] });

      ctx.logger.info('OpenCode service restarted via Discord', {
        userId: interaction.user.id,
        url: details.url,
      });
    } catch (error) {
      ctx.logger.error('Failed to restart OpenCode service', {
        userId: interaction.user.id,
        error: redact(error.message),
      });

      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle('❌ Could not restart OpenCode')
            .setColor(0xed4245)
            .setDescription(truncate(redact(error.message), 1_500)),
        ],
      });
    }
  },
};
