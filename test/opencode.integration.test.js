'use strict';

const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { OpenCodeClient } = require('../src/opencode/client');
const { sleep } = require('../src/lib/format');

const enabled = process.env.OPENCODE_INTEGRATION === '1';

test(
  'talks to the existing local OpenCode service',
  { skip: enabled ? false : 'set OPENCODE_INTEGRATION=1 to run this live test', timeout: 90_000 },
  async () => {
    const noop = { debug() {}, info() {}, warn() {}, error() {} };
    const client = new OpenCodeClient({
      url: null,
      password: null,
      serviceFile: path.join(os.homedir(), '.config', 'opencode', 'service.json'),
      model: null,
      logger: noop,
    });

    const info = await client.health();
    assert.equal(typeof info.version, 'string');

    const directory = process.cwd();
    const model = await client.resolveModel(directory);
    const session = await client.createSession({
      title: 'Automated bot integration test',
      directory,
      agent: 'build',
      model,
    });

    assert.match(session.id, /^ses/);
    const startedAt = Date.now();
    await client.sendPrompt(
      session.id,
      'Reply with exactly the single word PONG and nothing else. Do not use any tools.',
    );

    let idle = null;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const idles = await client.getMessages(session.id, { type: 'idle', order: 'desc', limit: 5 });
      idle = idles.find((message) => (message.time?.created ?? 0) >= startedAt - 1_500) ?? null;
      if (idle) break;
      await sleep(1_000);
    }

    assert.ok(idle, 'OpenCode did not finish the test prompt');
    assert.equal(idle.outcome, 'succeeded');

    const messages = await client.getMessages(session.id, {
      type: 'assistant',
      order: 'desc',
      limit: 5,
    });
    const text = messages
      .map((message) => (message.content ?? []).filter((item) => item.type === 'text'))
      .flat()
      .map((item) => item.text)
      .join(' ');

    assert.match(text, /PONG/);
  },
);
