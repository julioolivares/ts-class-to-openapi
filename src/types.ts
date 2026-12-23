import type * as ts from './compiler/index.js'
import type { TypeArguments } from './type-schemas.js'

type Property =
  | ({ [key: string]: any } & { type: string } & {
      description?: string | undefined
    })
  | SchemaType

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
 * Information about a class-validator decorator found on a property.
 * @interface DecoratorInfo
 */
interface DecoratorInfo {
  /** The name of the decorator (e.g., "IsString", "MinLength") */
  name: string
  /** The decorator in the source */
  node: ts.Node
  /** Arguments passed to the decorator, as they are written */
  arguments: readonly ts.Node[]
}

/**
 * Information about a class property including its type and decorators.
 * @interface PropertyInfo
 */
interface PropertyInfo {
  /** The name of the property */
  name: string
  /** What declares it: a property, or a parameter of the constructor */
  declaration: ts.PropertyDeclaration | ts.ParameterDeclaration
  /** The class that declares it, which may be a parent of the one described */
  owner: ts.ClassDeclaration
  /** Meaning of the type parameters of that class, by name */
  typeArguments: TypeArguments
  /** Array of decorators applied to this property */
  decorators: DecoratorInfo[]
  /** Whether the property is optional (has ? operator) */
  isOptional: boolean
  jsComment?: string | undefined
}

/**
 * Configuration options of `transform`. Except for `sourceOptions`, only the
 * ones given in the first call are used.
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
  type Property,
  type DecoratorInfo,
  type PropertyInfo,
  type TransformerOptions,
}
