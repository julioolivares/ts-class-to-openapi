import type * as ts from './compiler/index.js'
import type { TypeArguments } from './type-arguments.js'

// Support for both regular schemas and $ref schemas (OpenAPI 3.1)
type SchemaType =
  | ({ [key: string]: any } & {
      properties: { [key: string]: any } & { additionalProperties?: boolean }
    } & { required?: string[] } & { type: string })
  | ({ [key: string]: any } & {
      $ref: string
    })
  | ({ [key: string]: any } & { type: 'array' } & { items: SchemaType })

/**
 * Information about a decorator found on a property or a class.
 * @interface DecoratorInfo
 */
interface DecoratorInfo {
  /** The name of the decorator (e.g., "IsString", "Expose") */
  name: string
  /** The decorator in the source */
  node: ts.Node
  /** Arguments passed to the decorator, as they are written */
  arguments: readonly ts.Node[]
}

/** What has some decorators: a property, or a class if there is no name. */
type Decorated = Pick<PropertyInfo, 'owner' | 'decorators'> & {
  readonly name?: string
}

/** What `plainToInstance` accepts, or what `instanceToPlain` returns. */
type Direction = 'input' | 'output'

/**
 * Information about a class property including its type and decorators.
 * @interface PropertyInfo
 */
interface PropertyInfo {
  /** The name of the property */
  name: string
  /**
   * What declares it: a property, a parameter of the constructor or a getter. Or
   * what the class extends, if it has no class with a name to look at
   */
  declaration:
    | ts.PropertyDeclaration
    | ts.ParameterDeclaration
    | ts.GetAccessorDeclaration
    | ts.ExpressionWithTypeArguments
  /** How its type is written, unless it is inferred */
  typeNode?: ts.TypeNode | undefined
  /** Its type, if the declaration does not say it */
  checkedType?: ts.Type
  /** The class that declares it, which may be a parent of the one described */
  owner: ts.ClassLikeDeclaration
  /** Meaning of the type parameters of that class, by name */
  typeArguments: TypeArguments
  /** Array of decorators applied to this property */
  decorators: DecoratorInfo[]
  /** Whether the property is optional (has ? operator) */
  isOptional: boolean
  /** Whether it is private or protected, so only its decorators count */
  isHidden: boolean
  /** The text of its JSDoc comments */
  description: string | undefined
}

/**
 * A property that is part of a schema, with the decorators that apply to it.
 * @interface SchemaProperty
 */
interface SchemaProperty extends PropertyInfo {
  /** Its name in the schema, which `@Expose()` may change */
  key: string
  /** Whether it is always there, unless it is optional */
  canBeRequired: boolean
}

/**
 * Configuration options of `transform`. `direction`, `typeArguments` and
 * `sourceOptions` belong to each call. Of the rest, only the ones given in the
 * first call are used.
 * @interface TransformerOptions
 */
interface TransformerOptions {
  /**
   * Has no effect, and never had one. It is kept so that code that sets it still
   * compiles. The schema of a class is cached for as long as the class exists.
   */
  maxCacheSize?: number
  /**
   * Whether to end the TypeScript compiler, a separate process, the first time
   * that it is not needed for 60 seconds (default: true). It starts again on
   * demand and then keeps running. The schemas already created are kept.
   */
  autoCleanup?: boolean

  /**
   * Which side of class-transformer the schema describes, in this class and in
   * the ones inside it: what `plainToInstance` accepts (`'input'`) or what
   * `instanceToPlain` returns (`'output'`). Without it, only the `@Expose()` and
   * `@Exclude()` without `toClassOnly` or `toPlainOnly` apply.
   */
  direction?: 'input' | 'output'

  /**
   * What the type parameters of a generic class mean in this call: classes, or
   * `String`, `Number`, `Boolean` and `Date` for those types. The ones that are
   * missing use their default. Without it, the calls in the sources decide.
   */
  typeArguments?: readonly (abstract new (...args: any[]) => unknown)[]

  /** Options related to the source of the class being transformed */
  sourceOptions?:
    | {
        /** Whether the class is from an external module */
        isExternal: true
        /** The package name (required when isExternal is true) */
        packageName: string
        /** The file path of the class being transformed */
        filePath?: string
      }
    | {
        /** Whether the class is from an external module */
        isExternal: false
        /** The package name (optional when isExternal is false) */
        packageName: never
        /** The file path of the class being transformed */
        filePath?: string
      }
}

export {
  type SchemaType,
  type Decorated,
  type DecoratorInfo,
  type Direction,
  type PropertyInfo,
  type SchemaProperty,
  type TransformerOptions,
}
