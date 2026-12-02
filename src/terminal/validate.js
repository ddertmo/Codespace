'use strict';

const os = require('node:os');

const { redact } = require('../lib/redaction');

const DANGEROUS_ROOTS = [
  '/',
  '/*',
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/home',
  '/lib',
  '/lib64',
  '/opt',
  '/proc',
  '/root',
  '/sbin',
  '/srv',
  '/sys',
  '/usr',
  '/var',
  '/workspace',
  '/workspaces',
];

// These are blocked both exactly and as directory prefixes. `/home` is only
// blocked exactly so that project-local absolute paths can still be deleted
// after confirmation.
const SYSTEM_PREFIXES = [
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/lib',
  '/lib64',
  '/opt',
  '/proc',
  '/root',
  '/sbin',
  '/srv',
  '/sys',
  '/usr',
  '/var',
  '/workspace',
  '/workspaces',
];

const HARD_BLOCK_RULES = [
  {
    re: /--no-preserve-root/i,
    reason: 'The --no-preserve-root flag is blocked.',
  },
  {
    re: /\b(?:mkfs(?:\.[a-z0-9]+)?|mke2fs|fdisk|sfdisk|parted|wipefs|blkdiscard)\b/i,
    reason: 'Disk formatting and partitioning tools are blocked.',
  },
  {
    re: /\bdd\b[^\n]*\bof=\/dev\//i,
    reason: 'Writing directly to block devices with dd is blocked.',
  },
  {
    re: /\b(?:shutdown|reboot|poweroff|halt)\b/i,
    reason: 'Powering off or rebooting the Codespace is blocked.',
  },
  {
    re: /\binit\s+[06]\b/i,
    reason: 'Changing the machine runlevel is blocked.',
  },
  {
    re: /\b(?:sudo|doas)\b/i,
    reason: 'Privilege escalation with sudo/doas is blocked.',
  },
  {
    re: /(?:^|[;&|]\s*)\bsu(?:\s|$)/i,
    reason: 'Switching users with su is blocked.',
  },
  {
    re: /:\(\)\s*\{[^}]*:\s*\|\s*:/,
    reason: 'Fork bombs are blocked.',
  },
  {
    re: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|k|da)?sh\b/i,
    reason: 'Piping a remote download directly into a shell is blocked.',
  },
  {
    re: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:python[0-9.]*|node|perl|ruby)\b/i,
    reason: 'Piping a remote download directly into an interpreter is blocked.',
  },
  {
    re: /\b(?:ba|z|k|da)?sh\s+<\(\s*(?:curl|wget)\b/i,
    reason: 'Executing a remote download through process substitution is blocked.',
  },
  {
    re: /\b(?:cat|less|more|head|tail|grep|strings|xxd|od|base64|cp|scp|rsync|tar|zip)\b[^\n]*(?:\.env(?:\.|\b)|service\.json|\.npmrc|\.git-credentials|id_(?:rsa|ed25519|ecdsa)|\.ssh\/|\.aws\/|\.config\/opencode|\.config\/gh|\.docker\/config\.json)/i,
    reason: 'Reading credential or secret files is blocked.',
  },
  {
    re: /\b(?:cat|less|more|head|tail)\b[^\n]*\/proc\/(?:self|\d+)\/environ\b/i,
    reason: 'Reading process environment files is blocked.',
  },
  {
    re: /(?:^|[;&|]\s*)(?:env|printenv|set|export)\s*(?:$|[;&|])/i,
    reason: 'Dumping the process environment is blocked.',
  },
  {
    re: /\$\{?(?:DISCORD_[A-Z0-9_]+|OPENCODE_[A-Z0-9_]+|GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN|AWS_SECRET_ACCESS_KEY)\b/i,
    reason: 'Referencing bot or credential environment variables is blocked.',
  },
  {
    re: /\b(?:gh\s+auth\s+token|npm\s+token|gcloud\s+auth\s+print-[a-z-]+token|aws\s+configure\s+get)\b/i,
    reason: 'Printing stored credentials is blocked.',
  },
  {
    re: /\bchmod\s+(?:-[a-zA-Z]+\s+)*[0-7]{3,4}\s+\/(?:\s|$)/i,
    reason: 'Changing permissions on the filesystem root is blocked.',
  },
  {
    re: />\s*\/(?:etc|usr|bin|sbin|boot|dev\/sd|dev\/nvme)\b/i,
    reason: 'Redirecting output into system directories is blocked.',
  },
  {
    re: /\bfind\b[^\n]*\s-delete\b/i,
    reason: 'Unbounded find -delete operations are blocked. Use a narrower command.',
  },
];

const CONFIRMATION_RULES = [
  { re: /\brm\b/i, reason: 'deletes files' },
  { re: /\brmdir\b/i, reason: 'removes directories' },
  { re: /\bmv\b/i, reason: 'moves or overwrites files' },
  { re: /\bdd\b/i, reason: 'writes raw data' },
  { re: /\btruncate\b/i, reason: 'truncates files' },
  { re: /\bfind\b[^\n]*\s-exec\s+rm\b/i, reason: 'deletes files through find' },
  {
    re: /\bgit\s+(?:reset\s+--hard|clean\s+-[a-z]*f|checkout\s+--|restore\b)/i,
    reason: 'discards uncommitted changes',
  },
  { re: /\bgit\s+push\b[^\n]*(?:--force|-f)\b/i, reason: 'force-pushes a branch' },
  { re: /\bgit\s+push\b/i, reason: 'pushes commits to a remote' },
  { re: /\b(?:chmod|chown|chgrp)\b/i, reason: 'changes file permissions or ownership' },
  { re: /\b(?:kill|pkill|killall)\b/i, reason: 'stops a process' },
  {
    re: /\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|remove|uninstall|publish|global|link)\b/i,
    reason: 'changes installed packages',
  },
  { re: /\bnpx\b/i, reason: 'downloads and executes a package' },
  {
    re: /\b(?:apt|apt-get|dpkg|snap|brew)\b/i,
    reason: 'changes system packages',
  },
  {
    re: /\b(?:systemctl|service|crontab|docker|podman)\b/i,
    reason: 'changes system or container state',
  },
  { re: /\b(?:curl|wget)\b/i, reason: 'makes a network request' },
  { re: /\btee\b/i, reason: 'writes command output to a file' },
  {
    re: /(?:^|[^2&])>\s*(?!\/dev\/null\b|-|&)\S+/i,
    reason: 'redirects output into a file',
  },
];

const SECRET_LITERAL_PATTERNS = [
  /\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
];

function isDangerousRecursiveDelete(command) {
  // Inspect each simple command segment. This is intentionally conservative:
  // deleting a system/home/root path recursively is never allowed, while
  // deleting a project-local directory is still possible after confirmation.
  const home = os.homedir();
  const segments = command.split(/(?:&&|\|\||;|\n)/);
  for (const segment of segments) {
    const tokens = segment
      .trim()
      .replace(/^[({]\s*/, '')
      .split(/\s+/)
      .filter(Boolean);

    const rmIndex = tokens.findIndex((token) => token === 'rm');
    if (rmIndex === -1) continue;

    const rest = tokens.slice(rmIndex + 1);
    const flags = rest.filter((token) => token.startsWith('-')).join('');
    const targets = rest.filter((token) => !token.startsWith('-'));
    const recursive = /r/i.test(flags);
    const force = /f/i.test(flags);

    if (!recursive && !force) continue;

    for (const target of targets) {
      const normalized = target.replace(/^['"]|['"]$/g, '');
      const dangerous =
        DANGEROUS_ROOTS.includes(normalized) ||
        SYSTEM_PREFIXES.some(
          (root) => normalized === root || normalized.startsWith(`${root}/`),
        ) ||
        normalized === '~' ||
        normalized === '~/' ||
        normalized === '$HOME' ||
        normalized === '${HOME}' ||
        normalized === home ||
        normalized === `${home}/` ||
        normalized === `${home}/*` ||
        normalized === '.' ||
        normalized === './' ||
        normalized === '..' ||
        normalized === '../' ||
        normalized === '*' ||
        normalized === './*' ||
        normalized === '../*';

      if (dangerous) return true;
    }
  }
  return false;
}

function validateCommand(rawCommand, { maxLength = 1_500 } = {}) {
  const command = String(rawCommand ?? '').trim();

  if (!command) {
    return { ok: false, reason: 'The command is empty.' };
  }

  if (command.length > maxLength) {
    return {
      ok: false,
      reason: `The command is too long (${command.length} characters; limit is ${maxLength}).`,
    };
  }

  if (command.includes('\u0000')) {
    return { ok: false, reason: 'Null bytes are not allowed in commands.' };
  }

  for (const pattern of SECRET_LITERAL_PATTERNS) {
    if (pattern.test(command)) {
      return {
        ok: false,
        reason: 'The command appears to contain a literal token or API key. Use an environment variable instead.',
      };
    }
  }

  if (isDangerousRecursiveDelete(command)) {
    return {
      ok: false,
      reason: 'Recursive deletion of a root, home, system, or wildcard path is blocked.',
    };
  }

  for (const rule of HARD_BLOCK_RULES) {
    if (rule.re.test(command)) {
      return { ok: false, reason: rule.reason };
    }
  }

  const reasons = [];
  for (const rule of CONFIRMATION_RULES) {
    if (rule.re.test(command) && !reasons.includes(rule.reason)) {
      reasons.push(rule.reason);
    }
  }

  return {
    ok: true,
    command,
    requiresConfirmation: reasons.length > 0,
    reasons,
    displayCommand: redact(command),
  };
}

module.exports = { validateCommand, isDangerousRecursiveDelete };
