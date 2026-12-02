'use strict';

const { config } = require('./config');
const { createLogger } = require('./lib/logger');
const { registerCommands } = require('./register');

const logger = createLogger(config.logLevel);

async function main() {
  await registerCommands({
    token: config.discord.token,
    clientId: config.discord.clientId,
    guildId: config.discord.guildId,
    logger,
  });
}

main().catch((error) => {
  logger.error('Command deployment failed', { error: error.message });
  process.exitCode = 1;
});
