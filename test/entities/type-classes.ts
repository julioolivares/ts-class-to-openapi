/** Classes without decorators, for the schemas of every kind of type. */

export enum ShapeColor {
  RED = 'red',
  BLUE = 'blue',
}

export enum ShapeLevel {
  LOW = 1,
  HIGH = 2,
}

export type ShapeSize = 'small' | 'medium' | 'large'

export interface ShapePoint {
  /** Distance to the left side */
  x: number
  y?: number
  label: string | null
}

export type ShapeBox = { corner: ShapePoint; size: ShapeSize }

export interface ShapeBase {
  id: number
}

export interface ShapeExtended extends ShapeBase {
  readonly names: string[]
  draw(): void
}

/** Contains itself in every way that it can. */
export interface ShapeNode {
  name: string
  parent: ShapeNode | null
  children: ShapeNode[]
  byName: Record<string, ShapeNode>
}

export type ShapeJson =
  string | number | ShapeJson[] | { [key: string]: ShapeJson }

export interface ShapeOwner {
  user: ShapeUser
}

export class ShapeUser {
  id: number
  name: string
}

/** Every number that has no decorator. */
export class PlainNumbers {
  plain: number
  optional?: number
  nullable: number | null
  inferred = 5
  fromInterface: ShapePoint
  inline: { total: number }
  byName: Record<string, number>
  list: number[]
  matrix: number[][]
  nullableList: (number | null)[]
  level: ShapeLevel
  literal: 1 | 2

  constructor(public parameter: number) {}
}

export class InferredTypes {
  text = 'a'
  flag = true
  date = new Date()
  readonly constant = 'fixed'
  tags = ['a']
  nums = [1, 2]
  user = new ShapeUser()
  users = [new ShapeUser()]
  options = { page: 1, sort: 'name' }
  size = 'small' as ShapeSize
  color = ShapeColor.RED as ShapeColor
  pages = new Map<string, number>()
}

export class NullableTypes {
  text: string | null
  textOrNothing: string | null | undefined
  optional?: string | null
  notNull: string | undefined
  date: Date | null
  color: ShapeColor | null
  size: 'small' | 'large' | null
  list: string[] | null
  listOfNullable: (string | null)[]
  user: ShapeUser | null
  users: ShapeUser[] | null
  self: NullableTypes | null
  selves: (NullableTypes | null)[]
  point: { x: number } | null
  nothing: null
}

export class LiteralAndUnionTypes {
  literal: 'only'
  size: ShapeSize
  numbers: 1 | 2
  yes: true
  mixed: 'auto' | 10
  textOrNumber: string | number
  numberOrAuto: number | 'auto'
  anyText: 'a' | string
  textOrUser: string | ShapeUser
  textOrList: string | string[]
  nullableUnion: string | number | null
  sizes: ShapeSize[]
  nullableSizes: (ShapeSize | null)[] | null
  mixedList: (string | number)[]
}

export class ObjectTypes {
  point: ShapePoint
  box: ShapeBox
  extended: ShapeExtended
  owner: ShapeOwner
  inline: { a: string; b?: { c: boolean } }
  points: ShapePoint[]
  inlines: { a: string }[]
}

export class RecordTypes {
  texts: Record<string, string>
  anything: Record<string, any>
  points: Record<string, ShapePoint>
  lists: Record<string, string[]>
  users: Record<string, ShapeUser | null>
  known: Record<'a' | 'b', number>
  bySize: Record<ShapeSize, boolean>
  byColor: Record<ShapeColor, string>
  indexed: { [key: string]: ShapeSize }
  list: Record<string, string>[]
}

export class ArrayTypes {
  matrix: string[][]
  cube: boolean[][][]
  users: ShapeUser[][]
  readonlyList: readonly string[]
  readonlyArray: ReadonlyArray<ShapePoint>
  pair: [string, number]
  named: [name: string, size?: ShapeSize]
  rest: [string, ...number[]]
  pairs: [string, ShapeUser][]
  readonlyPair: readonly [string, boolean]
  nullablePair: [string, string] | null
}

export class RecursiveTypes {
  node: ShapeNode
  json: ShapeJson
}

/** Nothing here is part of the JSON of a class that the library knows. */
export class UnknownTypes {
  map: Map<string, number>
  set: Set<string>
  promise: Promise<string>
  callback: () => void
  expression: RegExp
  nullableMap: Map<string, number> | null
  maps: Map<string, number>[]
}

export class MemberBase {
  id: number
  /** Status of the base */
  status: string
  note: string
  extra?: string
}

/** Changes the type, and what is required, of what it inherits. */
export class MemberOverride extends MemberBase {
  own: boolean
  declare status: 'open' | 'closed'
  declare note: any
  declare extra: string
}

export class MemberOverrideAgain extends MemberOverride {
  declare status: 'open'
}

export class ParameterProperties {
  body: string

  constructor(
    public id: number,
    readonly name?: string,
    public readonly tags: string[] = [],
    public count = 1,
    public owner: ShapeUser | null = null,
    private secret: string = '',
    protected internal: string = '',
    plain: string = ''
  ) {
    this.body = plain + this.secret + this.internal
  }
}

export class ParameterPropertiesChild extends ParameterProperties {
  child: boolean
}

/** The members of an enum may have the name of any other type. */
export enum ShapeStatus {
  Unknown,
  Any,
  UploadFile,
}

export enum ShapeWord {
  Date = 'date',
  Number = 'number',
}

export class EnumMembers {
  one: ShapeStatus.Unknown
  several: ShapeStatus.Any | ShapeStatus.UploadFile
  nullable: ShapeStatus.Unknown | null
  list: ShapeStatus.Any[]
  text: ShapeWord.Date
}

export class ShapeEnvelope<T> {
  data: T
  ok: boolean
}

export type ShapeAlias<T> = T

/** Every place where the type parameter is only a part of the type. */
export class ShapeSlots<T> {
  only: T
  onlyList: T[]
  optional?: T
  nullable: T | null
  orNothing: T | undefined
  orNumber: T | number
  byName: Record<string, T>
  pair: [T, number]
  matrix: T[][]
  inline: { value: T }
  envelope: ShapeEnvelope<T> | null
}

export class SlotsOfUsers extends ShapeSlots<ShapeUser[]> {}

export class SlotsOfTexts extends ShapeSlots<string[]> {}

export class SlotsOfUnion extends ShapeSlots<string | null> {}

export class InferredGenerics {
  users = new ShapeEnvelope<ShapeUser[]>()
  texts = new ShapeEnvelope<string[]>()
  nullable = new ShapeEnvelope<string | null>()
}

/** What these types have always returned, which is not what they mean. */
export class GenericProperties {
  omitted: Omit<ShapeUser, 'id'>
  partials?: Partial<ShapeUser>[]
  partialArray: Array<Partial<ShapeUser>>
  users: Set<ShapeUser>
  envelope: ShapeEnvelope<ShapeUser>
  envelopes: ShapeEnvelope<ShapeUser>[]
  envelopeArray: Array<ShapeEnvelope<ShapeUser>>
  ofText: ShapeEnvelope<string>
  aliases: Array<ShapeAlias<ShapeUser>>
}

/** The same types where they had no schema of their own. */
export class NestedGenerics {
  omitted: Omit<ShapeUser, 'id'> | null
  orNothing: Omit<ShapeUser, 'id'> | undefined
  partials: Partial<ShapeUser>[] | null
  readonlyPartials: readonly Partial<ShapeUser>[]
  matrix: Partial<ShapeUser>[][]
  picked: Pick<ShapeUser, 'id'> | string
  byName: Record<string, Partial<ShapeUser>>
  pair: [Partial<ShapeUser>, Set<ShapeUser>]
  inline: { part: Partial<ShapeUser>; soon: Promise<ShapeUser> }
  users: Set<ShapeUser> | null
  map: Map<ShapeUser, string> | null
  envelope: ShapeEnvelope<ShapeUser> | null
  ofText: ShapeEnvelope<string> | undefined
  envelopes: { list: ShapeEnvelope<ShapeUser[]>[] }
  nested: ShapeEnvelope<ShapeEnvelope<string>> | null
}

export class BinaryTypes {
  buffer: Buffer
  bytes: Uint8Array
  ofArrayBuffer: Buffer<ArrayBuffer>
  buffers: Buffer[]
  bytesArray: Array<Uint8Array>
  nullable: Buffer | null
  nullableList: Uint8Array<ArrayBuffer>[] | null
  optional?: Buffer
  file: File
}
