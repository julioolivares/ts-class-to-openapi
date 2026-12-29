import * as ts from './compiler/index.js'
import type { AliasReader } from './alias-reader.js'
import { isNothing } from './constant-reader.js'
import type { ConstantReader } from './constant-reader.js'
import { NO_TYPE_ARGUMENTS } from './type-arguments.js'
import type {
  TypeArgument,
  TypeArgumentReader,
  TypeArguments,
} from './type-arguments.js'
import type { TypeComparer } from './type-comparer.js'

/** A call to `transform` in the sources. */
interface TransformCall {
  /** The class, without its type arguments: `Foo` or `modules.Foo`. */
  readonly expression: ts.Node
  /** The ones of `transform(Foo<Bar>)`. */
  readonly typeNodes: readonly ts.TypeNode[]
  readonly options: ts.Node | undefined
  readonly fileIndex: number
}

/**
 * Finds the type arguments of the classes given to `transform`. They do not
 * exist when the code runs, so they are read from the calls in the sources.
 */
class TransformCalls {
  /** By class name. Built on demand: only generic classes use it. */
  private index: ReadonlyMap<string, readonly TransformCall[]> | undefined

  constructor(
    private readonly checker: ts.CachedChecker,
    private readonly sources: ts.SourceIndex,
    private readonly constants: ConstantReader,
    private readonly typeArguments: TypeArgumentReader,
    private readonly comparer: TypeComparer,
    private readonly aliases: AliasReader,
    /** The file and the name of the ones that there was a warning for. */
    private readonly warned: Set<string>
  ) {}

  /**
   * Type arguments to use for a class, none if it has no type parameters.
   *
   * They are the ones of a call `transform(Foo<Bar>)` or, if there is none, the
   * defaults of the parameters: `class Foo<T = unknown>`. If there is also a call
   * `transform(Foo)`, nobody can tell which one is running: the defaults are used
   * as long as every parameter has one. If the calls do not mean the same, the
   * last one decides, with a warning.
   */
  findTypeArguments(classNode: ts.ClassDeclaration): TypeArguments {
    const { typeParameters } = classNode
    if (!typeParameters) return NO_TYPE_ARGUMENTS

    const calls = this.findCalls(classNode)
    const generic = calls.filter(({ typeNodes }) => typeNodes.length > 0)
    const last = generic.at(-1)
    const hasPlain = generic.length < calls.length
    if (
      !last ||
      (hasPlain && typeParameters.every(({ defaultType }) => defaultType))
    ) {
      return this.typeArguments.read(classNode)
    }

    if (
      hasPlain ||
      !generic.every(call => this.isSameCall(classNode, call, last))
    ) {
      this.warnAmbiguous(classNode, calls, last)
    }
    return this.typeArguments.read(classNode, last.typeNodes)
  }

  /** The calls for a class, except for the ones that say it in their options. */
  private findCalls(classNode: ts.ClassDeclaration): readonly TransformCall[] {
    const name = classNode.name?.text ?? ''
    this.index ??= this.buildIndex()
    const calls = this.index.get(name) ?? []
    if (calls.length === 0) return calls

    const matches = this.sources.findClasses(name)
    const match = matches.find(({ node }) => node === classNode)
    return calls.filter(
      call =>
        // Only classes from files loaded up to the call site count
        (call.typeNodes.length === 0 ||
          (match && match.fileIndex <= call.fileIndex)) &&
        (matches.length === 1 || this.mayBeCallOf(call, classNode)) &&
        !this.hasTypeArgumentsOption(call)
    )
  }

  /** False if the class of a call is known to be another one with that name. */
  private mayBeCallOf(
    { expression }: TransformCall,
    classNode: ts.ClassDeclaration
  ): boolean {
    const declaration = ts.findClassDeclaration(
      this.checker.getTypeAtLocation(expression).getSymbol()
    )
    return !declaration || declaration === classNode
  }

  private hasTypeArgumentsOption({ options }: TransformCall): boolean {
    if (!options) return false
    const option = 'typeArguments'
    const value = this.constants.findPropertyValue(options, option)
    if (value !== undefined) return value !== null && !isNothing(value)
    // The value of the options is not known, but their type may say it
    const property = this.checker.getTypeAtLocation(options).getProperty(option)
    return !!property && !(property.flags & ts.SymbolFlags.Optional)
  }

  /** Whether two calls give the same meaning to every type parameter. */
  private isSameCall(
    classNode: ts.ClassDeclaration,
    one: TransformCall,
    other: TransformCall
  ): boolean {
    if (one === other) return true
    const others = this.typeArguments.read(classNode, other.typeNodes)
    return [...this.typeArguments.read(classNode, one.typeNodes)].every(
      ([name, argument]) => this.isSameArgument(argument, others.get(name)!)
    )
  }

  private isSameArgument(one: TypeArgument, other: TypeArgument): boolean {
    return (
      this.comparer.getKey(one) === this.comparer.getKey(other) ||
      // The checker gives another type to an inline object in each place
      ('node' in one.meaning &&
        'node' in other.meaning &&
        this.isSameCode(one.meaning.node, other.meaning.node))
    )
  }

  /** Whether two types are written equally, with names that mean the same. */
  private isSameCode(one: ts.Node, other: ts.Node): boolean {
    if (one.kind !== other.kind) return false
    if (ts.isTypeReferenceNode(one) && ts.isTypeReferenceNode(other)) {
      return (
        this.isSameName(one, other) &&
        this.areSameCodes(one.typeArguments ?? [], other.typeArguments ?? [])
      )
    }
    // `typeof a` and `import('./a').A` depend on the place where they are
    if (
      one.kind === ts.SyntaxKind.TypeQuery ||
      one.kind === ts.SyntaxKind.ImportType
    ) {
      return (
        this.checker.getTypeAtLocation(one) ===
        this.checker.getTypeAtLocation(other)
      )
    }
    // `keyof` and `readonly` are not one of the children
    if (
      ts.isTypeOperatorNode(one) &&
      ts.isTypeOperatorNode(other) &&
      one.operator !== other.operator
    ) {
      return false
    }
    const parts = getChildren(one)
    return parts.length > 0
      ? this.areSameCodes(parts, getChildren(other))
      : one.getText() === other.getText()
  }

  private areSameCodes(
    codes: readonly ts.Node[],
    others: readonly ts.Node[]
  ): boolean {
    return (
      codes.length === others.length &&
      codes.every((code, index) => this.isSameCode(code, others[index]!))
    )
  }

  private isSameName(
    one: ts.TypeReferenceNode,
    other: ts.TypeReferenceNode
  ): boolean {
    const [symbol, otherSymbol] = [one, other].map(node =>
      this.aliases.resolveName(node)
    )
    return (
      symbol === otherSymbol ||
      // One that the code itself declares: `{ [K in Keys]: K }`
      (symbol?.name === otherSymbol?.name &&
        [symbol, otherSymbol].every(
          item => item && item.flags & ts.SymbolFlags.TypeParameter
        ))
    )
  }

  /** Says it only once for each class. */
  private warnAmbiguous(
    classNode: ts.ClassDeclaration,
    calls: readonly TransformCall[],
    chosen: TransformCall
  ): void {
    const name = classNode.name?.text
    const key = `${classNode.getSourceFile().fileName}#${name}`
    if (this.warned.has(key)) return
    this.warned.add(key)
    const found = [...new Set(calls.map(getArgumentsText))].join(', ')
    const example = getArgumentsText(chosen)
    console.warn(
      `[ts-class-to-openapi] ${name}: the calls to transform have different ` +
        `type arguments (${found}), which do not exist when the code runs, so ` +
        `all of them return the schema of ${name}${example}. Use the option ` +
        `typeArguments, or a subclass like "class My${name} extends ` +
        `${name}${example} {}"`
    )
  }

  /** Records every call to `transform` in the files that mention it. */
  private buildIndex(): ReadonlyMap<string, readonly TransformCall[]> {
    const index = new Map<string, TransformCall[]>()
    for (const {
      sourceFile,
      fileIndex,
    } of this.sources.filesMentioningTransform()) {
      const visit = (node: ts.Node): void => {
        const call = readCall(node, fileIndex)
        const name = call && getLastName(call.expression)
        if (name) {
          const calls = index.get(name)
          if (calls) calls.push(call)
          else index.set(name, [call])
        }
        node.forEachChild(visit)
      }
      visit(sourceFile)
    }
    return index
  }
}

/** Reads a call to `transform` or `library.transform`, if the node is one. */
function readCall(node: ts.Node, fileIndex: number): TransformCall | undefined {
  if (
    !ts.isCallExpression(node) ||
    getLastName(node.expression) !== 'transform'
  ) {
    return undefined
  }
  const [argument, options] = node.arguments
  if (!argument) return undefined
  return ts.isExpressionWithTypeArguments(argument)
    ? {
        expression: argument.expression,
        typeNodes: argument.typeArguments ?? [],
        options,
        fileIndex,
      }
    : { expression: argument, typeNodes: [], options, fileIndex }
}

/** `Foo` for `Foo` and `modules.Foo`. */
function getLastName(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node)) return node.text
  return ts.isPropertyAccessExpression(node) ? node.name.text : undefined
}

function getChildren(node: ts.Node): ts.Node[] {
  const children: ts.Node[] = []
  node.forEachChild(child => {
    children.push(child)
  })
  return children
}

/** `<Bar>` for `transform(Foo<Bar>)`. */
const getArgumentsText = ({ typeNodes }: TransformCall): string =>
  typeNodes.length > 0
    ? `<${typeNodes.map(node => node.getText()).join(', ')}>`
    : 'none'

export { TransformCalls }
