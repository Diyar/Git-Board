/** What usually stands behind an error of a remote, in words that say what to do. The order matters: the first that fits is used. */
const KNOWN: [code: string, sign: RegExp, text: string][] = [
  ['HOST_KEY', /Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i, 'SSH doesn’t trust this server yet, or the server’s key has changed. Run “git fetch” once in a terminal to check the key, then try again.'],
  ['SSH_KEY', /Permission denied \([^)]*publickey|no mutual signature|Too many authentication failures/i, 'The remote didn’t accept your SSH key. Check that the key is added to your account there. If it has a passphrase, add it to your SSH agent first, because Git Board can’t ask for it.'],
  ['OFFLINE', /Could not resolve host|Couldn'?t connect to server|Failed to connect to|Connection (timed out|refused|reset)|Network is unreachable|Operation timed out/i, 'The remote could not be reached. Check your internet connection or VPN, then try again.'],
  ['NOT_ALLOWED', /returned error: 403|remote: Permission to \S+ denied|not allowed to (push|upload)/i, 'You are signed in, but that account may not do this here. Check which account git uses for this remote, and whether it has access.'],
  ['SIGN_IN', /Authentication failed|could not read (Username|Password)|terminal prompts disabled|Access denied|returned error: 401|Invalid username or (password|token)/i, 'Git has no sign-in that this remote accepts. Run “git fetch” once in a terminal to sign in, then try again.'],
  ['NO_REPO_THERE', /Repository not found|repository '[^']*' not found|returned error: 404|does not appear to be a git repository|project you were looking for could not be found/i, 'There is no repo at this address, or your account may not see it. Check the address of the remote under Repo settings.'],
];
/** Explains why a remote refused, or null when the error is about something else. Git's own words stay in the activity list. */
export const explainRemote = (stderr: string): { code: string; message: string } | null => {
  const found = KNOWN.find(([, sign]) => sign.test(stderr));
  return found ? { code: found[0], message: found[2] } : null;
};
