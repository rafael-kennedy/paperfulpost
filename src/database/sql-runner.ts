// Node-only (scripts and tests). Workers never apply schema.
export type SQLRunner = {
  exec: (statements: string) => Promise<void>;
  query: <Row>(text: string, params?: readonly unknown[]) => Promise<readonly Row[]>;
};
