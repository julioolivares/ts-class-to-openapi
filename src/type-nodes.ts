/** Answers questions about the code of a type, without asking the checker. */
import * as ts from './compiler/index.js'
import { jsPrimitives } from './primitives.js'

/** What declares a type and, unless it is inferred, how it is written. */
interface TypeSource {
  readonly node: ts.Node
  readonly type?: ts.TypeNode | undefined
  /** Its type, if what declares it does not say it. */
  readonly checkedType?: ts.Type | undefined
}

/** Types whose name and meaning are fixed, so the checker is not needed. */
const KEYWORD_TYPE_NAMES: ReadonlyMap<ts.SyntaxKind, string> = new Map([
  [ts.SyntaxKind.StringKeyword, 'string'],
  [ts.SyntaxKind.NumberKeyword, 'number'],
  [ts.SyntaxKind.BooleanKeyword, 'boolean'],
  [ts.SyntaxKind.AnyKeyword, 'any'],
  [ts.SyntaxKind.UnknownKeyword, 'unknown'],
  [ts.SyntaxKind.BigIntKeyword, 'bigint'],
  [ts.SyntaxKind.SymbolKeyword, 'symbol'],
  [ts.SyntaxKind.ObjectKeyword, 'object'],
])

const getReferenceName = ({ typeName }: ts.TypeReferenceNode): string =>
  // `mod.ClassName` is known by its rightmost identifier
  ts.isIdentifier(typeName) ? typeName.text : typeName.right.text

const isReadonlyOperator = (node: ts.TypeNode): boolean =>
  ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.ReadonlyKeyword

/** The type that a node wraps without changing what it is. */
function getWrappedType(node: ts.TypeNode): ts.TypeNode | undefined {
  return ts.isParenthesizedTypeNode(node) ||
    ts.isNamedTupleMember(node) ||
    ts.isOptionalTypeNode(node) ||
    ts.isRestTypeNode(node) ||
    (ts.isTypeOperatorNode(node) && isReadonlyOperator(node))
    ? node.type
    : undefined
}

const removeParentheses = (node: ts.TypeNode): ts.TypeNode =>
  ts.isParenthesizedTypeNode(node) ? removeParentheses(node.type) : node

/** `T` for `T[]`, `Array<T>`, `readonly T[]` and `ReadonlyArray<T>`. */
function getArrayElement(node: ts.TypeNode): ts.TypeNode | undefined {
  if (ts.isArrayTypeNode(node)) return node.elementType
  if (ts.isTypeOperatorNode(node) && isReadonlyOperator(node)) {
    return getArrayElement(node.type)
  }
  return ts.isTypeReferenceNode(node) &&
    ['Array', 'ReadonlyArray'].includes(getReferenceName(node))
    ? node.typeArguments?.[0]
    : undefined
}

/**
 * Whether it is the type `UploadFile`, whoever declares it. As the argument of
 * another type, which is what this is for, `UploadFileDto` is like any class.
 */
const isUploadFile = (node: ts.TypeNode | undefined): boolean =>
  !!node &&
  ts.isTypeReferenceNode(node) &&
  getReferenceName(node).toLowerCase() ===
    jsPrimitives.UploadFile.type.toLowerCase()

/** Types without a value that JSON can have: `undefined`, `void` and `never`. */
const hasNoValue = ({ kind }: ts.TypeNode): boolean =>
  kind === ts.SyntaxKind.UndefinedKeyword ||
  kind === ts.SyntaxKind.VoidKeyword ||
  kind === ts.SyntaxKind.NeverKeyword

/** The same types, and `null`. */
const isNullish = (node: ts.TypeNode): boolean =>
  hasNoValue(node) ||
  (ts.isLiteralTypeNode(node) &&
    node.literal.kind === ts.SyntaxKind.NullKeyword)

const isAnyOrUnknown = ({ kind }: ts.TypeNode): boolean =>
  kind === ts.SyntaxKind.AnyKeyword || kind === ts.SyntaxKind.UnknownKeyword

/** The names of other types that a type mentions, however deep they are. */
function findMentionedNames(node: ts.Node): string[] {
  const names: string[] = []
  const visit = (child: ts.Node): void => {
    if (ts.isTypeReferenceNode(child)) names.push(getReferenceName(child))
    child.forEachChild(visit)
  }
  visit(node)
  return names
}

/** The value of a literal type, if the code is enough to know it. */
function getLiteralValue({
  literal,
}: ts.LiteralTypeNode): string | number | boolean | undefined {
  if (literal.kind === ts.SyntaxKind.TrueKeyword) return true
  if (literal.kind === ts.SyntaxKind.FalseKeyword) return false
  if (ts.isStringLiteral(literal)) return literal.text
  return ts.isNumericLiteral(literal) ? Number(literal.text) : undefined
}

export {
  findMentionedNames,
  getArrayElement,
  getLiteralValue,
  getReferenceName,
  getWrappedType,
  hasNoValue,
  isAnyOrUnknown,
  isNullish,
  isUploadFile,
  KEYWORD_TYPE_NAMES,
  removeParentheses,
  type TypeSource,
}
