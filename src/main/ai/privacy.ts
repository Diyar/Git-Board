import path from 'node:path';

const PRIVATE = [
  /^\.env(\.(?!example$|sample$|template$).*)?$/i, /\.(pem|key|pfx|p12|jks|keystore|kdbx)$/i, /^id_(rsa|dsa|ecdsa|ed25519)/i,
  /^appsettings.*\.json$/i, /service.?account.*\.json$/i, /^google-?service(s|-info)\.(json|plist)$/i,
  /^(secrets?|credentials?)(\..+)?$/i, /^\.(npmrc|pypirc|netrc)$/i, /^settings\.local\.json$/i,
];
/** Files that usually hold passwords or keys. Their contents are never sent to an AI provider. */
const isPrivateFile = (file: string) => PRIVATE.some((p) => p.test(path.posix.basename(file.replaceAll('\\', '/'))));

const MASK = '***';
/** Masks values that look like passwords or keys inside ordinary files. */
const hideSecrets = (text: string) => text
  .replace(/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, `$1${MASK}$2`)
  .replace(/\b(AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|gh[pousr]_\w{20,}|sk-[\w-]{16,}|xox[abprs]-[\w-]{10,})/g, MASK)
  .replace(/((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|token)\w*["']?\s*[:=]\s*)(["'])[^"'\r\n]{4,}\2/gi, `$1$2${MASK}$2`)
  .replace(/\b((?:password|pwd)=)[^;\s"']+/gi, `$1${MASK}`);

/**
 * Whether an added line most likely holds a real password or key. Stricter than the masking above, because a warning
 * that is usually wrong gets ignored: a label such as "password": "Password" doesn't count.
 */
const looksSecret = (line: string, file = '') => {
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|gh[pousr]_\w{20,}|sk-[\w-]{20,}|xox[abprs]-[\w-]{10,})/.test(line)) return true;
  if (/\.(arb|md|lock)$/i.test(file)) return false;
  const value = /(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|token)\w*(?:["']?\s*[:=]\s*["']([^"'\s]{8,})["']|=([^;\s"'(){}[\],]{8,});)/i.exec(line);
  const text = value?.[1] ?? value?.[2] ?? '';
  return /\d/.test(text) && /[a-z]/i.test(text) && !/^[$%<{]|\$\{|\{\{|^https?:/.test(text);
};

export { isPrivateFile, hideSecrets, looksSecret };
