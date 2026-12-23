import {
  ArrayMinSize,
  ArrayNotEmpty,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNotIn,
  IsNumber,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator'

/**
 * The library matches the decorators by name, so these do nothing. The results
 * that the tests expect are the ones of class-transformer 0.5.1.
 */
interface ExposureOptions {
  name?: string | undefined
  toClassOnly?: boolean
  toPlainOnly?: boolean
  groups?: string[]
  since?: number
  until?: number
}
const decorator =
  (_options?: ExposureOptions): any =>
  () => {}
const Expose = decorator
const Exclude = decorator

const NAMES = { nick: 'nick_name' } as const

export class AccountSecret {
  @Expose({ name: 'secret_id' })
  id: number

  @Exclude({ toPlainOnly: true })
  answer: string

  @Exclude({ toClassOnly: true })
  createdAt: Date
}

export class Account {
  id: number

  @Exclude()
  internal: string

  @Exclude({ toPlainOnly: true })
  password: string

  @Exclude({ toClassOnly: true })
  createdAt: Date

  @Expose({ name: 'full_name' })
  fullName: string

  @Expose({ name: NAMES.nick })
  nick?: string
}

export class AccountTeam {
  owner: AccountSecret
  members: AccountSecret[]
  guest: AccountSecret | null
  byName: Record<string, AccountSecret>
}

export class SharedItem {
  id: number
}

export class SharedOwner {
  first: SharedItem
  second: SharedItem | null
  rest: SharedItem[]
}

export class AccountPage<T> {
  rows: T[]

  @Expose({ name: 'next_page' })
  next: number
}

export class AccountTeamPage extends AccountPage<AccountSecret> {}

@Exclude()
export class OnlyExposed {
  @Expose()
  id: number

  password: string

  @Expose({ toPlainOnly: true })
  createdAt: Date

  @Expose({ toClassOnly: true })
  code: string

  @Expose()
  @Exclude()
  both: string

  @Expose({ name: 'full_name' })
  get fullName(): string {
    return ''
  }

  get ignored(): string {
    return ''
  }
}

/** The decorator of the parent class does not count, and the others do. */
export class OnlyExposedChild extends OnlyExposed {
  extra: string
}

@Exclude()
@Expose()
export class BothOnClass {
  id: number
}

/** The direction of the rules of a class is ignored by class-transformer. */
@Exclude({ toPlainOnly: true })
export class ExcludedOneWay {
  @Expose()
  id: number

  name: string
}

export class ExposedGetters {
  first: string

  /** Both names. */
  @Expose()
  get fullName(): string {
    return this.first
  }

  @Expose({ name: 'name_length' })
  get size() {
    return this.first.length
  }

  @Expose({ toPlainOnly: true })
  get onlyOutput(): AccountSecret | null {
    return null
  }

  get hidden(): string {
    return ''
  }

  // TypeScript only allows the decorators in the first accessor
  @Expose()
  set label(value: string) {
    this.first = value
  }
  get label(): string {
    return this.first
  }

  @Expose()
  static get version(): string {
    return ''
  }

  @Expose()
  private get token(): string {
    return ''
  }
}

export class ExposedGettersChild extends ExposedGetters {
  override get fullName(): 'child' {
    return 'child'
  }
}

export class ConditionalExposure {
  @Expose({ groups: ['admin'] })
  role: string

  @Expose({ since: 2 })
  added: string

  @Expose({ until: 2, name: 'old_name' })
  removed: string

  @Expose({ groups: ['admin'], toPlainOnly: true })
  audited: string

  @Expose({ since: 2, toClassOnly: true })
  confirmed: string

  @Expose({ groups: [] })
  always: string
}

export class ExposureBase {
  @Exclude()
  password: string

  @Expose({ name: 'full_name' })
  name: string

  @Expose({ name: 'mail' })
  email: string

  @Exclude()
  protected token: string

  @Exclude({ toPlainOnly: true })
  pin: string
}

export class ExposureChild extends ExposureBase {
  declare password: string
  declare name: 'child'

  @Expose({ name: 'e_mail' })
  declare email: string

  declare token: string

  @Expose()
  declare pin: string
}

export class SeveralExposures {
  // The first one that is written is the last one that runs
  @Expose({ name: 'first' })
  @Expose({ name: 'second' })
  repeated: string

  @Exclude({ toPlainOnly: true })
  @Exclude({ toClassOnly: true })
  notReturned: string

  // The name is also used for the output
  @Expose({ name: 'in_name', toClassOnly: true })
  forInput: string

  @Expose({ name: 'out_name', toPlainOnly: true })
  forOutput: string

  // In the input, the excluded name is another key
  @Exclude()
  @Expose({ name: 'both_name' })
  both: string

  // The input also accepts the name that is only for the output
  @Exclude({ toClassOnly: true })
  @Expose({ name: 'returned_name', toPlainOnly: true })
  returned: string

  @Exclude({ toClassOnly: true, toPlainOnly: true })
  never: string
}

export class RepeatedKeys {
  title: number

  @Expose({ name: 'title' })
  heading?: string

  @Expose({ name: 'code' })
  first: number

  @Expose({ name: 'code' })
  second: string
}

/** The groups of `price` decide if the key `price` is read. */
export class KeyWithGroups {
  @Expose({ name: 'price' })
  publicPrice: string

  @Expose({ groups: ['admin'] })
  price: number
}

/** The same with a version, and with names that are only for the output. */
export class KeyWithVersion {
  @Expose({ name: 'total' })
  amount: string

  @Expose({ since: 2 })
  total: number

  @Expose({ name: 'label', toPlainOnly: true })
  title: 'title'

  @Expose({ name: 'title', toPlainOnly: true, since: 2 })
  label: 'label'
}

export class MovedKeyBase {
  @Expose({ name: 'code' })
  first: string

  second: number
}

/** `first` is still written from the key `code`, also when it is not sent. */
export class MovedKeyChild extends MovedKeyBase {
  @Expose({ name: 'id' })
  declare first: string

  @Expose({ name: 'code' })
  declare second: number
}

/** Nothing arrives to `second`, and only the last key of `first` counts. */
@Exclude()
export class OnlyExposedMovedKey extends MovedKeyBase {
  @Expose({ name: 'id' })
  declare first: string

  @Expose({ name: 'code' })
  declare second: number
}

export class ExposedGetterKey {
  @Expose({ name: 'name' })
  get label(): 'label' {
    return 'label'
  }

  name: number
}

/** The parents go after the class, and the farthest one is the last. */
export class CaptionBase {
  @Expose({ name: 'title' })
  get caption(): 'caption' {
    return 'caption'
  }
}

export class CaptionParent extends CaptionBase {
  @Expose()
  get title(): 'title' {
    return 'title'
  }
}

export class CaptionChild extends CaptionParent {
  extra: string
}

export class OnlyExposedKeyBase {
  @Expose({ name: 'code' })
  first: 'first'
}

export class OnlyExposedKeyParent extends OnlyExposedKeyBase {
  @Expose()
  code: 'code'
}

@Exclude()
export class OnlyExposedKeyChild extends OnlyExposedKeyParent {}

/** The parameters are set before the other properties. */
export class ParameterKey {
  @Expose({ name: 'title' })
  heading: 'heading'

  constructor(public title: 'title') {}
}

export class ExposedParameters {
  constructor(
    @Exclude() public secret: string,
    @Expose({ name: 'full_name' }) readonly fullName: string,
    @Exclude({ toPlainOnly: true }) public pin: string,
    public id: number
  ) {}
}

export class ValidatedBase {
  @IsEmail()
  @MaxLength(50)
  email: string

  @MinLength(3)
  phone: string

  @IsOptional()
  @IsString()
  note: string

  @Min(1)
  @Max(10)
  amount: number

  @IsNotEmpty()
  title: string

  @MinLength(8)
  protected secret: string

  @MinLength(2)
  short?: string
}

export class ValidatedChild extends ValidatedBase {
  // Without decorators of class-validator
  declare email: string
  @Expose({ name: 'mobile' })
  declare phone: string
  declare secret: string
  declare short: string

  // Only rules, only a condition, and a rule against a condition
  @MinLength(5)
  declare note: string
  @IsOptional()
  declare amount: number
  @IsOptional()
  declare title: string
}

export class ValidatedOther extends ValidatedBase {
  // It has no effect on the schema, but it replaces the rules
  @IsPhoneNumber()
  declare phone: string

  @Min(3)
  declare amount: number

  @MaxLength(80)
  declare email: string
}

/** Without its own rules, a class has the ones of every parent. */
export class ValidatedGrandchild extends ValidatedOther {}

enum FirstColors {
  Red = 'red',
  Blue = 'blue',
}

enum SecondColors {
  Blue = 'blue',
  Green = 'green',
}

export class ValidatedLists {
  @ArrayMinSize(3)
  tags: string[]

  @IsIn(['a', 'b'])
  kind: string

  @IsNotIn(['a'])
  other: string

  @IsEnum(FirstColors)
  color: string

  @IsInt()
  size: number

  @IsIn(['a'])
  impossible: string
}

export class ValidatedListsParent extends ValidatedLists {
  @ArrayNotEmpty()
  declare tags: string[]

  @IsIn(['b', 'c'])
  declare kind: string

  @IsNotIn(['b', 'a'])
  declare other: string

  @IsEnum(SecondColors)
  declare color: string

  @IsNumber()
  declare size: number

  @IsIn(['b'])
  declare impossible: string
}

export class ValidatedListsChild extends ValidatedListsParent {}
