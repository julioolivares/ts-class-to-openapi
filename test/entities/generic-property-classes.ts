/** Properties whose type is a generic type of the project. */
export class InnerUser {
  id: number
  name: string
}
export class InnerOrder {
  total: number
}

export class Wrapper<T> {
  data: T
}
export class Couple<A, B = InnerOrder> {
  first: A
  second?: B
}
export interface Holder<T> {
  value: T
  list: T[]
}
export type Listing<T> = { rows: T[]; wrapped: Wrapper<T> }
type Renamed<T> = Wrapper<T>
type Rows<T> = T[]

export class HasWrappers {
  one: Wrapper<InnerUser>
  list: Wrapper<InnerUser>[]
  array: Array<Wrapper<InnerUser>>
  text: Wrapper<string>
  ofList: Wrapper<InnerUser[]>
  couple: Couple<InnerUser, string>
  withDefault: Couple<InnerUser>
  optional?: Wrapper<InnerUser>
  nullable: Wrapper<InnerUser> | null
  twice: Wrapper<Wrapper<InnerUser>>
  holder: Holder<InnerUser>
  listing: Listing<InnerUser>
  renamed: Renamed<InnerUser>
  rows: Rows<InnerUser>
  inferred = new Wrapper<InnerUser>()
}

/** The same class without generics. */
export class WrapperOfUser {
  data: InnerUser
}
export class HasOwnWrapper {
  one: WrapperOfUser
}

export class Outer<T> {
  inner: Wrapper<T>
  inners?: Wrapper<T[]>[]
}
export class OuterOfUser extends Outer<InnerUser> {}
export class HasOuter {
  outer: Outer<InnerOrder>
}

export class Tree<T> {
  value: T
  children: Tree<T>[]
}
export class HasTree {
  tree: Tree<string>
}

export class Growing<T> {
  value: T
  next?: Growing<T[]>
}
export class HasGrowing {
  start: Growing<string>
}

export class Swapped<A, B> {
  a: A
  other?: Swapped<B, A>
}
export class HasSwapped {
  start: Swapped<string, boolean>
}

type SoftUser<T> = Partial<T>
type Soon<T> = Promise<T>
type SoonAgain<T> = Soon<T>
type Unique<T> = Set<T>

/** They have always been the schema of the first type argument. */
export class NotOfTheProject {
  omitted: Omit<InnerUser, 'id'>
  picked: Pick<InnerUser, 'id'>
  partial: Partial<InnerUser>
  required: Required<InnerUser>
  readonly: Readonly<InnerUser>
  promise: Promise<InnerUser>
  set: Set<InnerUser>
  map: Map<InnerUser, string>
  soft: SoftUser<InnerUser>
  soon: SoonAgain<InnerUser>
  unique: Unique<InnerUser>
}

/** Properties that are only a type parameter, whatever its argument is. */
export class Slot<T> {
  only: T
  list: T[]
  optional?: T
  optionalList?: Array<T>
}
export class SlotOfUser extends Slot<InnerUser> {}
export class SlotOfUsers extends Slot<InnerUser[]> {}
export class SlotOfArray extends Slot<Array<InnerUser>> {}
export class SlotOfReadonly extends Slot<readonly InnerUser[]> {}
export class SlotOfTexts extends Slot<string[]> {}
export class SlotOfMatrix extends Slot<InnerUser[][]> {}
export class MiddleSlot<A> extends Slot<A> {}
export class SlotOfLevels extends MiddleSlot<InnerUser[]> {}
export class SlotOfParts<A> extends Slot<A[]> {}
export class SlotOfPartLevels extends SlotOfParts<InnerUser> {}
export class SlotOfNullable extends Slot<InnerUser | null> {}
export class SlotOfUnion extends Slot<InnerUser | string> {}

export enum SlotColor {
  RED = 'red',
}
export class SlotOfInterface extends Slot<Holder<string>> {}
export class SlotOfEnum extends Slot<SlotColor> {}
export class SlotOfLiterals extends Slot<'x' | 'y'> {}
export class SlotOfInline extends Slot<{ a: string }> {}

export class SlotWithDefault<A, B = A[]> {
  first: A
  second: B
}
export class SlotOfDefault extends SlotWithDefault<InnerUser> {}
export class SlotOfOwnDefault<T = InnerUser[]> {
  only: T
}

export class SlotOfPromise extends Slot<Promise<InnerUser>> {}
export class SlotOfPartial extends Slot<Partial<InnerUser>> {}

/** They only combine types of TypeScript over their parameter. */
type Patch<T extends { id: number }> = Partial<Omit<T, 'id'>>
type Frozen<T> = Readonly<Required<T>>
type Several<T> = Promise<T[]>
type NullableLater<T> = Promise<T | null>
type Dated<T> = T & { at: Date }

export class AliasesOfLibraryTypes {
  patch: Patch<InnerUser>
  frozen: Frozen<InnerUser>
  several: Several<InnerUser>
  later: NullableLater<InnerUser>
  dated: Dated<InnerUser>
}

/** A `Record` is described as it is, in any order of its parameters. */
type Dictionary<V, K extends string = string> = Record<K, V>
type Groups<T, K extends string> = Record<K, T[]>

export class AliasesOfRecord {
  users: Dictionary<InnerUser>
  list: Dictionary<InnerUser>[]
  groups: Groups<InnerUser, 'a'>
}
