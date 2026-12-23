/** The subset of the TypeScript API that describes code: nodes, types, symbols. */
import type { NodeHandle, Symbol } from 'typescript/sync'
import {
  getJSDocCommentsAndTags,
  getTextOfJSDocComment as getText,
  isClassDeclaration,
  isJSDoc,
  isTypeAliasDeclaration,
  SyntaxKind,
} from 'typescript/ast'
import type {
  ClassDeclaration,
  Declaration,
  JSDoc,
  Node,
  NodeArray,
  TypeAliasDeclaration,
} from 'typescript/ast'

export {
  CheckFlags,
  ElementFlags,
  ObjectFlags,
  SymbolFlags,
  TypeFlags,
} from 'typescript/sync'
export type {
  IndexInfo,
  IntersectionType,
  ObjectType,
  Symbol,
  TupleTypeReference,
  Type,
  TypeReference,
  UnionType,
} from 'typescript/sync'
export {
  isArrayLiteralExpression,
  isArrayTypeNode,
  isAsExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isConstructorDeclaration,
  isDecorator,
  isElementAccessExpression,
  isEnumMember,
  isExpressionWithTypeArguments,
  isGetAccessorDeclaration,
  isIdentifier,
  isIndexSignatureDeclaration,
  isLiteralTypeNode,
  isNamedTupleMember,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isOptionalTypeNode,
  isParameterDeclaration,
  isParenthesizedExpression,
  isParenthesizedTypeNode,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isPropertySignatureDeclaration,
  isRegularExpressionLiteral,
  isRestTypeNode,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTupleTypeNode,
  isTypeAssertion,
  isTypeLiteralNode,
  isTypeOperatorNode,
  isTypeReferenceNode,
  isUnionTypeNode,
  isVariableDeclaration,
  NodeFlags,
  SyntaxKind,
} from 'typescript/ast'
export type {
  ArrayLiteralExpression,
  ArrayTypeNode,
  CallExpression,
  ClassDeclaration,
  ClassElement,
  Declaration,
  EnumMember,
  Expression,
  GetAccessorDeclaration,
  Identifier,
  LiteralTypeNode,
  Node,
  NodeArray,
  ObjectLiteralExpression,
  ParameterDeclaration,
  PropertyDeclaration,
  SourceFile,
  StringLiteral,
  TupleTypeNode,
  TypeNode,
  TypeReferenceNode,
  UnionTypeNode,
} from 'typescript/ast'

/**
 * Text of a JSDoc comment. The function of TypeScript 7 with the same name
 * turns `{@link User#email}` into `{@link User.email}`.
 */
function getTextOfJSDocComment(comment: JSDoc['comment']): string | undefined {
  if (!comment || typeof comment === 'string') return comment
  return comment
    .map(part => {
      const text = getText([part] as unknown as NodeArray<typeof part>) ?? ''
      const name = 'name' in part ? part.name?.getText() : undefined
      return name?.includes('#')
        ? text.replace(name.replaceAll('#', '.'), () => name)
        : text
    })
    .join('')
}

/** All the text of the JSDoc comments of a declaration. */
export function getJsDocText(node: Node): string | undefined {
  const texts = getJSDocCommentsAndTags(node)
    .filter(isJSDoc)
    .map(({ comment }) => getTextOfJSDocComment(comment)?.trim())
    .filter(text => !!text)
  return texts.length > 0 ? texts.join('\n') : undefined
}

/** Whether a declaration is private or protected. */
export function isHidden(modifiers: NodeArray<Node> | undefined): boolean {
  return !!modifiers?.some(
    ({ kind }) =>
      kind === SyntaxKind.PrivateKeyword || kind === SyntaxKind.ProtectedKeyword
  )
}

const isClassHandle = (handle: NodeHandle<Declaration>): boolean =>
  handle.kind === SyntaxKind.ClassDeclaration

/** Whether a symbol is declared as a class, without fetching the declaration. */
export function hasClassDeclaration(symbol: Symbol): boolean {
  return symbol.declarations.some(isClassHandle)
}

/** Returns the class declaration of a symbol, if it has one. */
export function findClassDeclaration(
  symbol: Symbol | undefined
): ClassDeclaration | undefined {
  const declaration = symbol?.declarations.find(isClassHandle)?.resolve()
  return declaration && isClassDeclaration(declaration)
    ? declaration
    : undefined
}

/** Returns the type alias of a symbol, if it is one. */
export function findTypeAlias(
  symbol: Symbol
): TypeAliasDeclaration | undefined {
  const declaration = symbol.declarations
    .find(({ kind }) => kind === SyntaxKind.TypeAliasDeclaration)
    ?.resolve()
  return declaration && isTypeAliasDeclaration(declaration)
    ? declaration
    : undefined
}

/** The files of the default libraries, which come with the compiler. */
const DEFAULT_LIBRARY =
  /\/typescript(?:-[^/]+)?\/lib\/lib\.(?:[^/]+\.)?d\.[cm]?ts$/

/** Whether some declaration is in a package or in the default libraries. */
export function isExternal(symbol: Symbol): boolean {
  return symbol.declarations.some(
    ({ path }) => path.includes('/node_modules/') || DEFAULT_LIBRARY.test(path)
  )
}

/** Whether some declaration is in the default libraries of TypeScript. */
export function isFromDefaultLibrary(symbol: Symbol): boolean {
  return symbol.declarations.some(({ path }) => DEFAULT_LIBRARY.test(path))
}
