'use strict';

const { REST, Routes } = require('discord.js');

const { commandData } = require('./commands');
const { redact } = require('./lib/redaction');

async function resolveApplicationId({ rest, configuredId, logger }) {
  try {
    const application = await rest.get('/users/@me');
    if (application?.id) {
      if (configuredId && application.id !== configuredId) {
        logger.warn(
          'DISCORD_CLIENT_ID does not match the application that owns DISCORD_BOT_TOKEN; using the token application ID instead',
          { configuredId, tokenApplicationId: application.id },
        );
      }
      return application.id;
    }
  } catch (error) {
    logger.warn('Could not read the token application ID; falling back to DISCORD_CLIENT_ID', {
      error: redact(error.message),
    });
  }
  return configuredId;
}

async function registerCommands({ token, clientId, guildId, logger }) {
  const rest = new REST({ version: '10' }).setToken(token);
  const body = commandData();
  const applicationId = await resolveApplicationId({ rest, configuredId: clientId, logger });

  try {
    const result = await rest.put(Routes.applicationGuildCommands(applicationId, guildId), {
      body,
    });
    logger.info('Registered guild slash commands', {
      guildId,
      applicationId,
      count: result.length,
    });
    return result;
  } catch (error) {
    logger.error('Failed to register guild slash commands', {
      guildId,
      applicationId,
      error: redact(error.message),
    });
    throw error;
  }
}

module.exports = { registerCommands };
