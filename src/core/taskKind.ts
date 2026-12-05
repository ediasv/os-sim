/**
 * Task types of Project B (DEC-53). This first step only gives the tests a
 * place to build task definitions; the next commit derives the type here.
 */

/** Returns the definition unchanged for now. */
export function withDerivedShape<T extends object>(task: T): T {
    return task;
}
