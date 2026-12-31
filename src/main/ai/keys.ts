import fs from 'node:fs';
import path from 'node:path';
import { fail, messageOf } from '../git/run';
import type { ProviderId } from '../../shared/types';

export interface Cipher { available(): Promise<boolean>; encrypt(text: string): Promise<Buffer>; decrypt(data: Buffer): Promise<string> }
interface SavedKey { key: string; origin?: string | null }

const originOf = (address: string) => { try { return new URL(address).origin; } catch { return null; } };

/** API keys, encrypted by the operating system. Kept apart from the settings, so exporting settings never includes them. */
class KeyStore {
  private readonly file: string;
  private readonly cipher: Cipher;
  private data: Partial<Record<ProviderId, SavedKey>>;
  constructor(file: string, cipher: Cipher) {
    this.file = file;
    this.cipher = cipher;
    try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { this.data = {}; }
  }
  private saved(provider: ProviderId, address?: string) {
    const entry = Object.hasOwn(this.data, provider) ? this.data[provider] : null;
    return entry && (address === undefined || entry.origin === originOf(address)) ? entry : null;
  }
  has(provider: ProviderId, address?: string) { return this.saved(provider, address) !== null; }
  /** With an address, the key is only given out for the server it was saved for. */
  async get(provider: ProviderId, address?: string) {
    const entry = this.saved(provider, address);
    if (!entry) return null;
    try { return await this.cipher.decrypt(Buffer.from(entry.key, 'base64')); } catch (e) {
      return fail('AI_KEY', `Your system could not unlock the saved key (${messageOf(e)}). Save it again under Settings, AI.`);
    }
  }
  async set(provider: ProviderId, key: string, address?: string) {
    const clean = String(key ?? '').trim();
    if (!clean) delete this.data[provider];
    else {
      if (!(await this.cipher.available())) fail('AI_KEY', 'Your system could not encrypt the key, so it was not saved. On Linux this needs a keyring, such as GNOME Keyring or KWallet.');
      this.data[provider] = { key: (await this.cipher.encrypt(clean)).toString('base64'), ...(address !== undefined && { origin: originOf(address) }) };
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }
}
export { KeyStore };
