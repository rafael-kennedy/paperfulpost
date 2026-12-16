import type { TestProject } from 'vitest/node';
import { buildSnapshot } from '@/test-utils/test-database';

declare module 'vitest' {
  export interface ProvidedContext {
    testDatabaseSnapshot: string;
  }
}

export async function setup(project: TestProject): Promise<void> {
  project.provide('testDatabaseSnapshot', await buildSnapshot());
}
