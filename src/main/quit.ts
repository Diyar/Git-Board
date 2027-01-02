interface Options { ask: (names: string[]) => Promise<boolean>; quit: () => void }
/** Asks before the app closes while git is still working in a repo. */
export const createQuitGuard = ({ ask, quit }: Options) => {
  let working: string[] = [];
  let asking = false;
  let sure = false;
  const question = async () => {
    asking = true;
    try { sure = await ask(working); } finally { asking = false; }
    if (sure) quit();
  };
  return {
    busy: (names: string[]) => { working = names; },
    /** Whether to close now. If not, the user is asked, and `quit` is called after a yes. */
    mayQuit: () => {
      if (sure || !working.length) return true;
      if (!asking) void question();
      return false;
    },
  };
};
