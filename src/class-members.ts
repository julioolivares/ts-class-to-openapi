import * as ts from './compiler/index.js'
import { findArgumentsWithType } from './decorator-reader.js'
import { transformerDecorators } from './decorators.js'
import type { TypeArgumentReader, TypeArguments } from './type-arguments.js'
import { prefetchTypes } from './type-prefetch.js'
import type { DecoratorInfo, PropertyInfo } from './types.js'

/** The names that are calculated, private or a number are not described. */
type Named<T> = T & { readonly name: ts.Identifier | ts.StringLiteral }

type DeclaredProperty = Named<ts.PropertyDeclaration | ts.ParameterDeclaration>

type DeclaredMember = DeclaredProperty | Named<ts.GetAccessorDeclaration>

/**
 * Reads what a class and its parents declare: the properties that may be part of
 * a schema, with their decorators.
 */
class ClassMembers {
  /** Files whose classes have all been prefetched. */
  private readonly prefetchedFiles = new Set<ts.SourceFile>()

  /** The own members of each class, without type arguments. */
  private readonly ownMembers = new Map<
    ts.ClassDeclaration,
    readonly PropertyInfo[]
  >()

  constructor(
    private readonly checker: ts.CachedChecker,
    private readonly sources: ts.SourceIndex,
    private readonly typeArguments: TypeArgumentReader
  ) {}

  /**
   * Everything that a class and its parents declare, from the farthest one, also
   * what is not part of the schema on its own but has decorators that count.
   * There are no members, not even its own ones, if the parent is an expression
   * without a symbol, like the call in `extends mixin(Base)`.
   * @param visited The subclasses, because the code may have a circle.
   */
  getMembers(
    classNode: ts.ClassDeclaration,
    typeArguments: TypeArguments,
    visited: ReadonlySet<ts.ClassDeclaration> = new Set()
  ): readonly PropertyInfo[] {
    if (visited.has(classNode)) return []

    const heritage = classNode.heritageClauses?.[0]
    if (heritage?.token !== ts.SyntaxKind.ExtendsKeyword) {
      return this.getOwnMembers(classNode, typeArguments)
    }
    const [parentType] = heritage.types
    if (!parentType || !ts.isExpressionWithTypeArguments(parentType)) return []
    const symbol = this.checker.getSymbolAtLocation(parentType.expression)
    if (!symbol) return []

    const parent = this.findParent(symbol)
    const inherited = parent
      ? this.getMembers(
          parent,
          this.typeArguments.read(
            parent,
            parentType.typeArguments,
            typeArguments
          ),
          new Set([...visited, classNode])
        )
      : []
    return [...inherited, ...this.getOwnMembers(classNode, typeArguments)]
  }

  /** The class that the name after `extends` refers to. */
  private findParent(symbol: ts.Symbol): ts.ClassDeclaration | undefined {
    const target = this.checker.resolveAlias(symbol)
    // `modules.Page`, where `modules` has a type with a property of that name
    if (target.declarations[0]?.kind === ts.SyntaxKind.PropertySignature) {
      const [match] = this.sources.findClasses(target.name)
      if (match) return match.node
    }
    return ts.findClassDeclaration(target)
  }

  /**
   * The members that a class declares itself. Classes are usually reachable from
   * many others, so the ones that do not depend on type arguments are described
   * only once.
   */
  private getOwnMembers(
    classNode: ts.ClassDeclaration,
    typeArguments: TypeArguments
  ): readonly PropertyInfo[] {
    if (typeArguments.size > 0) {
      return this.describeOwnMembers(classNode, typeArguments)
    }

    let members = this.ownMembers.get(classNode)
    if (!members) {
      members = this.describeOwnMembers(classNode, typeArguments)
      this.ownMembers.set(classNode, members)
    }
    return members
  }

  private describeOwnMembers(
    classNode: ts.ClassDeclaration,
    typeArguments: TypeArguments
  ): PropertyInfo[] {
    this.prefetchTypes(classNode)

    const { members } = classNode
    return members.flatMap(getDeclaredMembers).map(declaration => ({
      name: declaration.name.text,
      declaration,
      typeArguments,
      owner: classNode,
      decorators: readMemberDecorators(declaration, members),
      isOptional: ts.isParameterDeclaration(declaration)
        ? !!declaration.questionToken
        : declaration.postfixToken?.kind === ts.SyntaxKind.QuestionToken,
      isHidden: ts.isHidden(declaration.modifiers),
      description: ts.getJsDocText(declaration),
    }))
  }

  /**
   * Asks for every type the class needs at once instead of one by one. The other
   * classes of the same file are included, as they tend to be used together.
   */
  private prefetchTypes(classNode: ts.ClassDeclaration): void {
    const sourceFile = classNode.getSourceFile()
    const classes = new Set([classNode])
    if (
      !sourceFile.isDeclarationFile &&
      !this.prefetchedFiles.has(sourceFile)
    ) {
      this.prefetchedFiles.add(sourceFile)
      sourceFile.statements
        .filter(ts.isClassDeclaration)
        .forEach(node => classes.add(node))
    }

    const declarations = [...classes].flatMap(({ members }) =>
      members.flatMap(getDeclaredMembers).flatMap(node => {
        const decorators = readMemberDecorators(node, members)
        const isDescribed =
          !ts.isGetAccessorDeclaration(node) ||
          decorators.some(({ name }) => name === transformerDecorators.Expose)
        return isDescribed && !ts.isHidden(node.modifiers)
          ? { node, decorators }
          : []
      })
    )
    prefetchTypes(
      this.checker,
      declarations.map(({ node }) => ({ node, type: node.type })),
      declarations
        .flatMap(({ decorators }) => decorators)
        .flatMap(findArgumentsWithType)
    )
  }
}

const hasTextName = (name: ts.Node): name is ts.Identifier | ts.StringLiteral =>
  ts.isIdentifier(name) || ts.isStringLiteral(name)

const isStatic = (modifiers: ts.NodeArray<ts.Node> | undefined): boolean =>
  !!modifiers?.some(({ kind }) => kind === ts.SyntaxKind.StaticKeyword)

const PARAMETER_PROPERTY_MODIFIERS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.PublicKeyword,
  ts.SyntaxKind.PrivateKeyword,
  ts.SyntaxKind.ProtectedKeyword,
  ts.SyntaxKind.ReadonlyKeyword,
  ts.SyntaxKind.OverrideKeyword,
])

/**
 * The properties that a member of a class declares. A constructor declares the
 * ones of its parameters with a modifier: `constructor(public id: number)`.
 */
function getDeclaredProperties(member: ts.ClassElement): DeclaredProperty[] {
  const declarations: readonly (
    ts.PropertyDeclaration | ts.ParameterDeclaration
  )[] = ts.isConstructorDeclaration(member)
    ? member.parameters.filter(({ modifiers }) =>
        modifiers?.some(({ kind }) => PARAMETER_PROPERTY_MODIFIERS.has(kind))
      )
    : ts.isPropertyDeclaration(member)
      ? [member]
      : []
  return declarations.filter((declaration): declaration is DeclaredProperty =>
    hasTextName(declaration.name)
  )
}

/** The same with the getters, which only count with `@Expose()`. */
const getDeclaredMembers = (member: ts.ClassElement): DeclaredMember[] =>
  ts.isGetAccessorDeclaration(member) &&
  hasTextName(member.name) &&
  !isStatic(member.modifiers)
    ? [member as DeclaredMember]
    : getDeclaredProperties(member)

/** The decorators that are written in a class or in one of its members. */
function readDecorators({
  modifiers,
}: Pick<ts.PropertyDeclaration, 'modifiers'>): DecoratorInfo[] {
  return (modifiers ?? []).flatMap(modifier => {
    if (!ts.isDecorator(modifier)) return []
    const { expression } = modifier
    if (ts.isCallExpression(expression)) {
      return {
        name: getDecoratorName(expression),
        node: modifier,
        arguments: expression.arguments,
      }
    }
    return ts.isIdentifier(expression)
      ? { name: expression.text, node: modifier, arguments: [] }
      : []
  })
}

function getDecoratorName({ expression }: ts.CallExpression): string {
  if (ts.isIdentifier(expression)) return expression.text
  // Support namespaced decorators like @validators.IsString()
  return ts.isPropertyAccessExpression(expression)
    ? expression.name.text
    : 'unknown'
}

/** The decorators of an accessor may be written in the other one. */
function readMemberDecorators(
  declaration: DeclaredMember,
  members: ts.NodeArray<ts.ClassElement>
): DecoratorInfo[] {
  const decorators = readDecorators(declaration)
  if (!ts.isGetAccessorDeclaration(declaration)) return decorators

  const setter = members
    .filter(ts.isSetAccessorDeclaration)
    .find(
      ({ name, modifiers }) =>
        hasTextName(name) &&
        name.text === declaration.name.text &&
        !isStatic(modifiers)
    )
  return setter ? [...decorators, ...readDecorators(setter)] : decorators
}

export { ClassMembers, getDeclaredProperties, readDecorators }
