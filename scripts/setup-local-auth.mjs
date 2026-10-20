import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

// Never accept the password as a CLI argument or print it into terminal history.
if (!process.stdin.isTTY) throw new Error('请在交互式终端运行，账号和密码均不回显。');
const silentOutput = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
const terminal = createInterface({ input: process.stdin, output: silentOutput, terminal: true });
async function hiddenInput(label) {
  process.stdout.write(label);
  const answer = await terminal.question('');
  process.stdout.write('\n');
  return answer;
}

try {
  const username = await hiddenInput('登录账号（输入不回显）：');
  const password = await hiddenInput('登录密码（输入不回显）：');
  if (!username || username.length > 128 || !password || password.length > 1024) throw new Error('账号或密码长度无效。');
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('hex');
  const bindings = {
    APP_LOGIN_USERNAME: username,
    APP_LOGIN_PASSWORD_HASH: `pbkdf2-sha256$100000$${salt.toString('hex')}$${hash}`,
    APP_SESSION_SECRET: randomBytes(32).toString('hex'),
  };
  let previous = '';
  try { previous = await readFile('.dev.vars', 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const preserved = previous.split(/\r?\n/).filter(line => !/^\s*(?:export\s+)?APP_(LOGIN_USERNAME|LOGIN_PASSWORD_HASH|SESSION_SECRET)\s*=/.test(line)).join('\n').trimEnd();
  const addition = Object.entries(bindings).map(([name, value]) => `${name}=${JSON.stringify(value)}`).join('\n');
  await writeFile('.dev.vars.auth-tmp', `${preserved}${preserved ? '\n' : ''}${addition}\n`, { mode: 0o600 });
  await rename('.dev.vars.auth-tmp', '.dev.vars');
  console.log('已写入被 Git 忽略的 .dev.vars，保留其他配置。重启本地开发服务后生效。');
} finally {
  terminal.close();
}
