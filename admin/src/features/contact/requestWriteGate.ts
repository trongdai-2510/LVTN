/** All forms on one request advance the same backend version. */
export type RequestWriteGate={busy:boolean;begin:()=>boolean;end:()=>void};
