'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

/**
 * The permanent Codespace name, e.g. "literate-spork-4qq55x666565f7xr".
 * This is not the same as the display name the user may have renamed.
 */
function codespaceName(value = process.env.CODESPACE_NAME) {
  return String(value ?? '').trim();
}

/**
 * A link that opens (and therefore starts) the Codespace.
 * If the name is unknown, fall back to the Codespaces list page.
 */
function codespaceUrl(name = codespaceName()) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return 'https://github.com/codespaces';
  return `https://github.com/codespaces/${encodeURIComponent(trimmed)}`;
}

/**
 * A Discord link button. Link buttons do not call the bot, so they keep
 * working even while the bot is offline.
 */
function openCodespaceRow(name = codespaceName()) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel('▶ Start / Open Codespace')
      .setURL(codespaceUrl(name)),
  );
}

function openCodespaceComponents(name = codespaceName()) {
  return [openCodespaceRow(name)];
}

module.exports = {
  codespaceName,
  codespaceUrl,
  openCodespaceRow,
  openCodespaceComponents,
};
