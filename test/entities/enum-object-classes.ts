import { IsEnum } from 'class-validator'

/**
 * Values that look like an enum and are not one. The schemas depend on how the
 * compiler describes the type of these objects, which is not the same in every
 * version of TypeScript.
 */
export const Base = { A: 'a', B: 'b' } as const
export const Extra = { X: 'x', B: 'other b' } as const
export enum Letter {
  First = 'first',
  Last = 'last',
}

export const Tuple = ['admin', 'user'] as const
export const Frozen = Object.freeze({ On: 'on', Off: 'off' })
export const Extended = { ...Base, C: 'c' } as const
export const Prepended = { C: 'c', ...Base } as const
export const Replaced = { ...Base, A: 'new a' } as const
export const Mixed = { Z: 'z', ...Base, M: 'm', ...Extra, Q: 'q' } as const
export const Nested = { ...Mixed, ...Letter, N: 'n' } as const
export const Copied = { ...Letter }

export class ObjectsAsEnums {
  @IsEnum(Base) base: string
  @IsEnum(Tuple) tuple: string
  @IsEnum(Frozen) frozen: string
  @IsEnum(Extended) extended: string
  @IsEnum(Prepended) prepended: string
  @IsEnum(Replaced) replaced: string
  @IsEnum(Mixed) mixed: string
  @IsEnum(Nested) nested: string
  @IsEnum(Copied) copied: string
  @IsEnum({ ...Base, D: 'd' }) inline: string
}

export class LinkedComments {
  /** Same as {@link ObjectsAsEnums#base} and {@link ObjectsAsEnums.tuple}. */
  text: string
}
