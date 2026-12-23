import * as ts from './compiler/index.js'
import { NO_TYPE_ARGUMENTS } from './type-arguments.js'
import type { TypeArgumentReader, TypeArguments } from './type-arguments.js'

interface TransformCallIndex {
  /** Type arguments of the `transform(Foo<Bar>)` calls, by class name. */
  readonly typeArguments: Map<string, TypeArguments>
  /** Names of the classes used in a non generic `transform(Foo)` call. */
  readonly nonGeneric: Set<string>
}

/**
 * Finds the type arguments of the classes given to `transform`. They do not
 * exist when the code runs, so they are read from the calls in the sources.
 */
class TransformCalls {
  /** Built on demand: only classes with type parameters use it. */
  private index: TransformCallIndex | undefined

  constructor(
    private readonly sources: ts.SourceIndex,
    private readonly typeArguments: TypeArgumentReader
  ) {}

  /**
   * Type arguments to use for a class, none if it has no type parameters.
   *
   * They are the ones of a call `transform(Foo<Bar>)` or, if there is none, the
   * defaults of the parameters: `class Foo<T = unknown>`. If there is also a call
   * `transform(Foo)`, nobody can tell which one is running: the defaults are used
   * as long as every parameter has one.
   */
  findTypeArguments(
    className: string,
    classNode: ts.ClassDeclaration
  ): TypeArguments {
    const { typeParameters } = classNode
    if (!typeParameters) return NO_TYPE_ARGUMENTS

    this.index ??= this.buildIndex()
    const written = this.index.typeArguments.get(className)
    const isAmbiguous =
      this.index.nonGeneric.has(className) &&
      typeParameters.every(({ defaultType }) => defaultType)
    return written && !isAmbiguous
      ? written
      : this.typeArguments.read(
          classNode,
          typeParameters.map(({ defaultType }) => defaultType)
        )
  }

  /** Records every call to `transform` in the files that mention it. */
  private buildIndex(): TransformCallIndex {
    const index: TransformCallIndex = {
      typeArguments: new Map(),
      nonGeneric: new Set(),
    }
    for (const file of this.sources.filesMentioningTransform()) {
      const visit = (node: ts.Node): void => {
        const argument = getTransformedClass(node)
        if (argument) this.addCall(index, argument, file.fileIndex)
        node.forEachChild(visit)
      }
      visit(file.sourceFile)
    }
    return index
  }

  /** @param argument The class of the call, as it is written. */
  private addCall(
    index: TransformCallIndex,
    argument: ts.Node,
    fileIndex: number
  ): void {
    if (
      !ts.isExpressionWithTypeArguments(argument) ||
      !argument.typeArguments?.length
    ) {
      const className = getLastName(argument)
      if (className) index.nonGeneric.add(className)
      return
    }

    const className = getLastName(argument.expression)
    const match = className && this.sources.findClasses(className)[0]
    // Only classes from files loaded up to the call site count
    if (!match || match.fileIndex > fileIndex) return
    const typeArguments = this.typeArguments.read(
      match.node,
      argument.typeArguments
    )
    if (typeArguments.size > 0) {
      index.typeArguments.set(className, typeArguments)
    }
  }
}

/** The first argument of a call to `transform` or `library.transform`. */
function getTransformedClass(node: ts.Node): ts.Node | undefined {
  return ts.isCallExpression(node) &&
    getLastName(node.expression) === 'transform'
    ? node.arguments[0]
    : undefined
}

/** `Foo` for `Foo` and `modules.Foo`. */
function getLastName(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node)) return node.text
  return ts.isPropertyAccessExpression(node) ? node.name.text : undefined
}

export { TransformCalls }
