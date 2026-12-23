import * as ts from './compiler/index.js'
import { isUploadFileOrDtoName, jsPrimitives } from './primitives.js'
import { getReferenceName, KEYWORD_TYPE_NAMES } from './type-nodes.js'

/** What a type parameter of a generic class means. */
interface TypeArgument {
  /** The code that says it or, if there is none, its type. */
  readonly meaning: { readonly node: ts.TypeNode } | { readonly type: ts.Type }
  /** What the type parameters that it mentions mean. */
  readonly typeArguments: TypeArguments
  /**
   * The same as text, which is what describes the properties that are only `T`
   * or `T[]`. Without it they are described like the rest.
   */
  readonly text?: string | undefined
}

/** Type arguments of a generic class, by the name of the parameter. */
type TypeArguments = ReadonlyMap<string, TypeArgument>

const NO_TYPE_ARGUMENTS: TypeArguments = new Map()

/** Finds what the type parameters of a class mean, from the code that says it. */
class TypeArgumentReader {
  constructor(private readonly checker: ts.CachedChecker) {}

  /**
   * @param nodes The type arguments, as they are written.
   * @param scope What the type parameters inside them mean.
   */
  read(
    { typeParameters }: ts.ClassDeclaration,
    nodes: readonly (ts.TypeNode | undefined)[] = [],
    scope: TypeArguments = NO_TYPE_ARGUMENTS
  ): TypeArguments {
    // Without the text of a type there is no text of what mentions it
    const hasText = [...scope.values()].every(({ text }) => text !== undefined)
    return new Map(
      (typeParameters ?? []).flatMap(({ name }, index) => {
        const node = nodes[index]
        if (!node) return []
        const argument: TypeArgument = {
          meaning: { node },
          typeArguments: scope,
          text: hasText ? this.toText(node, scope) : undefined,
        }
        return [[name.text, argument] as const]
      })
    )
  }

  /**
   * The name of the class or the primitive that a type is, with `[]` if it is an
   * array of them. Of a union, only its first type that is not `null`.
   */
  private toText(node: ts.TypeNode, scope: TypeArguments): string {
    if (ts.isTypeReferenceNode(node)) return this.referenceToText(node, scope)
    if (ts.isArrayTypeNode(node)) {
      return `${this.toText(node.elementType, scope)}[]`
    }
    if (ts.isUnionTypeNode(node)) {
      const texts = node.types.map(type => this.toText(type, scope))
      const isValue = (text: string): boolean =>
        text !== 'null' && text !== 'undefined'
      return texts.find(isValue) || texts[0] || 'object'
    }

    switch (node.kind) {
      case ts.SyntaxKind.StringKeyword:
        return jsPrimitives.String.type
      case ts.SyntaxKind.NumberKeyword:
        return jsPrimitives.Number.type
      case ts.SyntaxKind.BooleanKeyword:
        return jsPrimitives.Boolean.type
    }
    // The checker resolves the rest, like `User['name']`, but it does not know
    // what the type parameters mean
    const text =
      KEYWORD_TYPE_NAMES.get(node.kind) ??
      this.checker.typeToString(this.checker.getTypeAtLocation(node))
    return scope.get(text)?.text ?? text
  }

  private referenceToText(
    node: ts.TypeReferenceNode,
    scope: TypeArguments
  ): string {
    const name = getReferenceName(node)
    const argument = scope.get(name)?.text
    if (argument !== undefined) return argument
    if (isUploadFileOrDtoName(name)) return name

    const [first] = node.typeArguments ?? []
    if (!first) return name
    // The checker cannot see what a type parameter inside it means
    if (name === 'Array') return `${this.toText(first, scope)}[]`
    if (
      ts.isTypeReferenceNode(first) &&
      ts.isIdentifier(first.typeName) &&
      first.typeName.text.toLowerCase() === 'uploadfile'
    ) {
      return jsPrimitives.UploadFile.type
    }

    // By its flags, because the name of a type may contain `any`, like `Company`
    const type = this.checker.getTypeAtLocation(node)
    return type.flags & ts.TypeFlags.Any
      ? name
      : this.checker.typeToString(type) || name
  }
}

export {
  NO_TYPE_ARGUMENTS,
  TypeArgumentReader,
  type TypeArgument,
  type TypeArguments,
}
