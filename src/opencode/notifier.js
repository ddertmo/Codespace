'use strict';

class DiscordNotifier {
  constructor(target, { destination, logger }) {
    this.target = target;
    this.destination = destination;
    this.logger = logger;
  }

  async send(payload) {
    return this.target.send(payload);
  }

  async edit(message, payload) {
    return message.edit(payload);
  }
}

async function createNotifier({ client, ownerId, fallbackChannel, logger }) {
  try {
    const owner = await client.users.fetch(ownerId);
    const dm = await owner.createDM();
    return new DiscordNotifier(dm, { destination: 'DM', logger });
  } catch (error) {
    logger.warn('Could not open a DM with the owner; falling back to the command channel', {
      error: error.message,
    });
    return new DiscordNotifier(fallbackChannel, { destination: 'channel', logger });
  }
}

module.exports = { createNotifier, DiscordNotifier };
