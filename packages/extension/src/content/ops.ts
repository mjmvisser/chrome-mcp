/** One content script operation (TSD-05 section 2). Each DOM tool task adds one entry. */
export type Op = (params: unknown) => unknown;

export const ops: Record<string, Op> = {};
