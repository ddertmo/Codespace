'use strict';

const ping = require('./ping');
const status = require('./status');
const terminal = require('./terminal');
const code = require('./code');
const restart = require('./restart');
const opencode = require('./opencode');

const commands = [ping, status, terminal, code, restart, opencode];

function commandData() {
  return commands.map((command) => command.data.toJSON());
}

function getCommand(name) {
  return commands.find((command) => command.data.name === name);
}

module.exports = { commands, commandData, getCommand };
