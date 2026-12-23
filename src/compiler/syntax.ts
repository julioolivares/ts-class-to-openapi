/** The subset of the TypeScript API that describes code: nodes, types, symbols. */
import type { NodeHandle, Symbol } from 'typescript/sync'
import {
  getTextOfJSDocComment as getText,
  isClassDeclaration,
  SyntaxKind,
} from 'typescript/ast'
import type {
  ClassDeclaration,
  Declaration,
  JSDoc,
  NodeArray,
} from 'typescript/ast'

export { ObjectFlags, SymbolFlags, TypeFlags } from 'typescript/sync'
export type { ObjectType, Symbol, Type, TypeReference } from 'typescript/sync'
export {
  getJSDocCommentsAndTags,
  isArrayLiteralExpression,
  isArrayTypeNode,
  isCallExpression,
  isClassDeclaration,
  isConditionalTypeNode,
  isDecorator,
  isEnumMember,
  isExpressionWithTypeArguments,
  isIdentifier,
  isIndexedAccessTypeNode,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isJSDoc,
  isMappedTypeNode,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isSpreadAssignment,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeOperatorNode,
  isTypeReferenceNode,
  isUnionTypeNode,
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
  Node,
  NodeArray,
  PropertyDeclaration,
  SourceFile,
  TypeNode,
  TypeReferenceNode,
  UnionTypeNode,
} from 'typescript/ast'

/**
 * Text of a JSDoc comment. The function of TypeScript 7 with the same name
 * turns `{@link User#email}` into `{@link User.email}`.
 */
export function getTextOfJSDocComment(
  comment: JSDoc['comment']
): string | undefined {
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
