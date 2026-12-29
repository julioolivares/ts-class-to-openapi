import * as ts from './compiler/index.js'
import { getArrayElement, getWrappedType } from './type-nodes.js'

/** What a type parameter of a generic class means. */
interface TypeArgument {
  /** The code that says it or, if there is none, its type. */
  readonly meaning: { readonly node: ts.TypeNode } | { readonly type: ts.Type }
  /** What the type parameters that it mentions mean. */
  readonly typeArguments: TypeArguments
  /**
   * Set if it is a generic class that the project does not declare. Clients
   * depend on what the properties that are only this parameter return: any
   * object, inside this many arrays.
   */
  readonly unknownLevels?: number | undefined
}

/** Type arguments of a generic class, by the name of the parameter. */
type TypeArguments = ReadonlyMap<string, TypeArgument>

const NO_TYPE_ARGUMENTS: TypeArguments = new Map()

/** What may have type parameters. */
type GenericDeclaration = Pick<
  ts.ClassLikeDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration,
  'typeParameters'
>

/** A class with what its type parameters mean. */
interface ClassInstance {
  readonly declaration: ts.ClassLikeDeclaration
  readonly typeArguments: TypeArguments
}

/** The same for a class that a schema may describe, unlike an expression. */
interface DeclaredInstance extends ClassInstance {
  readonly declaration: ts.ClassDeclaration
}

/**
 * The same class, but its properties that are only a type parameter say what it
 * means, although it is one of a package. The schema that several references
 * share cannot depend on which of them is the first one.
 */
function forgetUnknownLevels(instance: DeclaredInstance): DeclaredInstance {
  const { declaration, typeArguments } = instance
  const isUnknown = ({ unknownLevels }: TypeArgument): boolean =>
    unknownLevels !== undefined
  if (![...typeArguments.values()].some(isUnknown)) return instance
  return {
    declaration,
    typeArguments: new Map(
      [...typeArguments].map(([name, { meaning, typeArguments }]) => [
        name,
        { meaning, typeArguments },
      ])
    ),
  }
}

/** Finds what the type parameters of a class mean, from the code that says it. */
class TypeArgumentReader {
  constructor(private readonly checker: ts.CachedChecker) {}

  /**
   * What the parameters mean, according to the code that gives them.
   * @param nodes The type arguments, as they are written.
   * @param scope What the type parameters inside them mean.
   */
  read(
    declaration: GenericDeclaration,
    nodes: readonly ts.TypeNode[] = [],
    scope: TypeArguments = NO_TYPE_ARGUMENTS
  ): TypeArguments {
    return this.complete(
      declaration,
      nodes.map(node => ({
        meaning: { node },
        typeArguments: scope,
        unknownLevels: this.countUnknownLevels(node, scope),
      }))
    )
  }

  /** Adds the defaults of the parameters after the ones that are given. */
  complete(
    { typeParameters }: GenericDeclaration,
    given: readonly TypeArgument[]
  ): TypeArguments {
    const typeArguments = new Map<string, TypeArgument>()
    typeParameters?.forEach(({ name, defaultType }, index) => {
      // A default may mention the parameters before it: `<A, B = A[]>`
      const argument =
        given[index] ??
        (defaultType && { meaning: { node: defaultType }, typeArguments })
      if (argument) typeArguments.set(name.text, argument)
    })
    return typeArguments
  }

  /**
   * What the parameters mean in an instance of a generic type.
   * @param names The ones of the parameters.
   * @param nodes The type arguments, if the code of the type has them.
   * @param scope What the type parameters inside them mean.
   */
  readInstance(
    names: readonly string[],
    type: ts.Type,
    nodes: readonly ts.TypeNode[] = [],
    scope: TypeArguments = NO_TYPE_ARGUMENTS
  ): TypeArguments {
    if (names.length === 0 || !type.isTypeReference()) {
      return NO_TYPE_ARGUMENTS
    }
    const types = this.checker.getTypeArguments(type)
    return new Map(
      names.flatMap((name, index) => {
        const argument = types[index]
        if (!argument) return []
        // The arguments of an alias are not the ones of the class
        const node = nodes[index]
        const isSame = node && this.checker.getTypeAtLocation(node) === argument
        const meaning = isSame ? { node } : { type: argument }
        return [[name, { meaning, typeArguments: scope }] as const]
      })
    )
  }

  /** The `unknownLevels` of a type argument. */
  private countUnknownLevels(
    node: ts.TypeNode,
    scope: TypeArguments
  ): number | undefined {
    const wrapped = getWrappedType(node)
    if (wrapped) return this.countUnknownLevels(wrapped, scope)
    const element = getArrayElement(node)
    if (element) {
      const levels = this.countUnknownLevels(element, scope)
      return levels === undefined ? undefined : levels + 1
    }
    if (!ts.isTypeReferenceNode(node)) return undefined
    const { typeName } = node
    if (!node.typeArguments) {
      return ts.isIdentifier(typeName)
        ? scope.get(typeName.text)?.unknownLevels
        : undefined
    }
    const declaration = ts.findClassDeclaration(
      this.checker.getTypeAtLocation(node).getSymbol()
    )
    return declaration?.typeParameters && !ts.isProjectClass(declaration)
      ? 0
      : undefined
  }
}

export {
  forgetUnknownLevels,
  NO_TYPE_ARGUMENTS,
  TypeArgumentReader,
  type ClassInstance,
  type DeclaredInstance,
  type TypeArgument,
  type TypeArguments,
}
