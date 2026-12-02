'use strict';

const SNOWFLAKE_RE = /^\d{17,20}$/;

function isSnowflake(value) {
  return typeof value === 'string' && SNOWFLAKE_RE.test(value.trim());
}

/**
 * Parse a comma/space separated list of Discord IDs. Invalid entries are
 * reported by the caller so a typo cannot silently grant or deny access.
 */
function parseIdList(raw) {
  const values = String(raw ?? '')
    .split(/[\s,]+/)
    .map((value) => value.trim())
    .filter(Boolean);

  const valid = [];
  const invalid = [];

  for (const value of values) {
    if (isSnowflake(value)) {
      if (!valid.includes(value)) valid.push(value);
    } else {
      invalid.push(value);
    }
  }

  return { valid, invalid };
}

module.exports = { isSnowflake, parseIdList };
