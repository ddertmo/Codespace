'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const { codespaceUrl } = require('./codespace');

// Custom IDs handled by src/index.js. Keeping them in one place avoids typos
// between the message builders and the interaction handler.
const BUTTONS = {
  refresh: 'ctl:refresh',
  restartOpenCode: 'ctl:restart-opencode',
  restartBot: 'ctl:restart-bot',
  keepAwake: 'ctl:keepawake',
  stopCodespace: 'ctl:stop-codespace',
};

function codespaceLinkRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel('▶ Start / Open Codespace')
      .setURL(codespaceUrl()),
  );
}

/**
 * The live dashboard buttons. These only work while the bot is online, so the
 * link row is always included as an offline fallback.
 */
function dashboardComponents() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(BUTTONS.refresh)
        .setLabel('Refresh')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('🔄'),
      new ButtonBuilder()
        .setCustomId(BUTTONS.restartOpenCode)
        .setLabel('Restart OpenCode')
        .setStyle(ButtonStyle.Primary)
        .setEmoji('🔧'),
      new ButtonBuilder()
        .setCustomId(BUTTONS.restartBot)
        .setLabel('Restart bot')
        .setStyle(ButtonStyle.Danger)
        .setEmoji('🔁'),
      new ButtonBuilder()
        .setCustomId(BUTTONS.keepAwake)
        .setLabel('Keep awake')
        .setStyle(ButtonStyle.Success)
        .setEmoji('☕'),
    ),
    codespaceLinkRow(),
  ];
}

/**
 * Buttons for the idle warning. Stop Codespace is only offered here because it
 * is a deliberate resource-saving action, not part of normal operation.
 */
function idleComponents() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(BUTTONS.keepAwake)
        .setLabel('Keep awake')
        .setStyle(ButtonStyle.Success)
        .setEmoji('☕'),
      new ButtonBuilder()
        .setCustomId(BUTTONS.stopCodespace)
        .setLabel('Stop Codespace')
        .setStyle(ButtonStyle.Danger)
        .setEmoji('⏹️'),
    ),
  ];
}

/**
 * Incoming webhooks cannot receive button clicks, so the idle warning falls
 * back to the plain Codespace link if the bot cannot post in the channel.
 */
function idleFallbackComponents() {
  return [codespaceLinkRow()];
}

module.exports = {
  BUTTONS,
  codespaceLinkRow,
  dashboardComponents,
  idleComponents,
  idleFallbackComponents,
};
