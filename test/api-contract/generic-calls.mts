/**
 * The library searches the sources for calls like these to know the type
 * arguments of a generic class. This file is only read, never run. It is .mts so
 * that the tsconfig of the repository does not include it: it would change the
 * results of the other tests.
 */
import type { Base } from '../entities/evaluation/generics.js'
import type { PaginatedResponse } from '../entities/generic-args-classes.js'
import type { UserEntity } from '../../examples/entities/user.entity.js'

declare function transform(cls: unknown): void
declare const library: { transform(cls: unknown): void }
declare const classes: {
  PaginatedResponse: typeof PaginatedResponse
  Base: typeof Base
}

transform(classes.PaginatedResponse<UserEntity>)
library.transform(classes.Base<string>)
