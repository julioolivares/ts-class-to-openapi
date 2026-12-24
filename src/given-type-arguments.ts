import type * as ts from './compiler/index.js'
import { findClass } from './class-finder.js'
import type {
  TypeArgument,
  TypeArgumentReader,
  TypeArguments,
} from './type-arguments.js'
import { NO_TYPE_ARGUMENTS } from './type-arguments.js'

interface GivenTypeArguments {
  readonly typeArguments: TypeArguments
  /** Names of the classes that nobody declares, which are any object. */
  readonly notFound: readonly string[]
}

/** Turns the option `typeArguments` into what the type parameters mean. */
class GivenTypeArgumentReader {
  constructor(
    private readonly checker: ts.CachedChecker,
    private readonly sources: ts.SourceIndex,
    private readonly typeArguments: TypeArgumentReader
  ) {}

  /** @throws If they are not the ones that the class needs. */
  read(
    classNode: ts.ClassDeclaration,
    classes: readonly Function[]
  ): GivenTypeArguments {
    checkCount(classNode, classes.length)
    const notFound: string[] = []
    const typeArguments = this.typeArguments.complete(
      classNode,
      classes.map(cls => {
        const argument = this.findArgument(cls)
        if (argument) return argument
        notFound.push(cls.name)
        return createArgument(this.checker.getAnyType())
      })
    )
    return { typeArguments, notFound }
  }

  /** What a runtime class means, unless nobody declares it. */
  private findArgument(cls: Function): TypeArgument | undefined {
    if (cls === String) return createArgument(this.checker.getStringType())
    if (cls === Number) return createArgument(this.checker.getNumberType())
    if (cls === Boolean) return createArgument(this.checker.getBooleanType())
    if (cls === Date) return createArgument(this.checker.getDateType())

    const classNode = findClass(this.sources, cls, '')
    return (
      classNode &&
      createArgument(
        this.checker.getTypeAtLocation(classNode),
        // Its own ones, if it is generic too
        this.typeArguments.read(classNode)
      )
    )
  }
}

const createArgument = (
  type: ts.Type,
  typeArguments: TypeArguments = NO_TYPE_ARGUMENTS
): TypeArgument => ({ meaning: { type }, typeArguments })

function checkCount(classNode: ts.ClassDeclaration, count: number): void {
  const { name, typeParameters } = classNode
  const className = name?.text ?? 'default'
  if (!typeParameters) {
    throw new TypeError(
      `Invalid typeArguments: ${className} has no type parameters`
    )
  }
  if (count > typeParameters.length) {
    throw new TypeError(
      `Invalid typeArguments: ${className} has ${typeParameters.length} type ` +
        `parameter(s), and the option has ${count} classes`
    )
  }
  const missing = typeParameters
    .slice(count)
    .find(({ defaultType }) => !defaultType)
  if (missing) {
    throw new TypeError(
      `Invalid typeArguments: there is no class for the type parameter ` +
        `${missing.name.text} of ${className}, which has no default`
    )
  }
}

export { GivenTypeArgumentReader, type GivenTypeArguments }
