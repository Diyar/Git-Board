/** Changes that were discarded are kept in a stash with this name, until the user deletes it. */
export const isDiscarded = ({ message }: { message: string }) => /^On [^:]+: Discarded: /.test(message);
