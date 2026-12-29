import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator'
import { ShapeColor } from './type-classes.js'
import type { ShapeSize } from './type-classes.js'

const LIMIT = 3
const NEGATIVE = -LIMIT
const limits = { name: { min: 2, max: 10 * 2 }, 'top-price': 99.5 } as const
const CODE = /^[A-Z]{3}$/
const allowedSizes = ['small', 'large'] as const

export class DecoratedNumbers {
  plain: number

  @IsInt()
  whole: number

  @IsNumber()
  decimal: number

  @IsNumber({}, { each: true })
  decimals: number[]

  @IsNumber()
  nullable: number | null

  @IsInt({ each: true })
  wholes: number[]
}

export class ConstantArguments {
  @MinLength(LIMIT)
  variable: string

  @Min(NEGATIVE)
  @Max(-1)
  negative: number

  @Length(limits.name.min, limits.name.max)
  property: string

  @Max(limits['top-price'])
  element: number

  @Min((LIMIT + 1) * 2 - 10 / 5)
  @Max(2 ** 10 % 1000)
  arithmetic: number

  @IsIn(allowedSizes)
  size: string
}

export class NullableWithDecorators {
  @IsString()
  text: string | null

  @IsInt()
  @Min(1)
  whole: number | null

  @IsBoolean()
  flag: boolean | null

  @IsEmail()
  email: string | null

  @IsEnum(ShapeColor)
  color: ShapeColor | null

  @IsEnum(ShapeColor)
  looseColor: string | null

  @IsIn(['a', 'b'])
  oneOf: string | null

  @IsArray()
  @IsString({ each: true })
  list: string[] | null

  @IsArray()
  @MinLength(2, { each: true })
  @ArrayMinSize(1)
  names: string[] | null

  @IsOptional()
  @IsString()
  optional: string | null

  @IsEnum(ShapeColor, { each: true })
  colors: ShapeColor[] | null
}

export class EachRules {
  @Min(1, { each: true })
  @Max(5, { each: true })
  numbers: number[]

  @IsPositive({ each: true })
  positives: number[]

  @Length(1, 3, { each: true })
  texts: string[]

  @MaxLength(4, { each: true })
  @MaxLength(9)
  both: string[]

  @Matches(/^a/, { each: true })
  patterns: string[]

  @IsUUID('4', { each: true })
  ids: string[]

  @IsUrl({}, { each: true })
  links: string[]

  @IsDateString({}, { each: true })
  dates: string[]

  // Not in every element, so it stays where it was
  @Min(1)
  withoutEach: number[]

  @MinLength(2, { each: false })
  disabled: string[]
}

export class TextFormats {
  @Matches(/^\d+$/)
  literal: string

  @Matches(CODE)
  constant: string

  @Matches('^[a-z]+$')
  text: string

  @Matches(/^a/)
  @Matches(/z$/)
  two: string

  @Matches(/^\w+$/g)
  harmlessFlag: string

  @IsUrl()
  url: string

  @IsUUID()
  uuid: string

  @IsDateString()
  date: string

  @IsUUID('4')
  nullable: string | null

  @IsPositive()
  positive: number
}

export class SizedItems {
  @IsIn(['small', 'large'], { each: true })
  sizes: ShapeSize[]

  @IsArray()
  untouched: ShapeSize[]
}

export class RuleBase {
  @MinLength(5)
  @IsOptional()
  name: string

  @Min(1)
  amount: number
}

/** Each class replaces the rules of the parent, or its condition. */
export class RuleOverride extends RuleBase {
  @MaxLength(9)
  declare name: string

  @IsOptional()
  declare amount: number
}

/** `@IsArray()` does not say which of the arrays it is. */
export class UnionsOfArrays {
  @IsArray()
  lists: string[] | number[]

  @IsArray()
  nullable: string[] | [number, number] | null

  @IsArray()
  onlyList: string[] | string

  @IsArray()
  @ArrayMinSize(1)
  @MinLength(2, { each: true })
  limited: string[] | [string]

  @IsArray()
  @IsString({ each: true })
  texts: string[] | number[]

  @IsArray()
  @IsNumber({}, { each: true })
  numbers: string[] | number[] | null

  @IsString()
  text: Date | 'now' | number
}
