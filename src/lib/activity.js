'use strict';

class ActivityTracker {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.lastActivityAt = now();
    this.lastReason = 'startup';
    this.idleNotified = false;
  }

  touch(reason = 'activity') {
    this.lastActivityAt = this.now();
    this.lastReason = reason;
    this.idleNotified = false;
  }

  idleMs(now = this.now()) {
    return Math.max(0, now - this.lastActivityAt);
  }
}

module.exports = { ActivityTracker };
