import * as ts from './compiler/index.js'
import {
  combine,
  combineItems,
  createArray,
  createEnum,
  createGenericObject,
  createPrimitive,
  createReference,
} from './schemas.js'
import type { Schema } from './schemas.js'
import { constants } from './transformer.fixtures.js'
import type { Direction } from './types.js'

/** Types whose name and meaning are fixed, so the checker is not needed. */
export const KEYWORD_TYPE_NAMES: ReadonlyMap<ts.SyntaxKind, string> = new Map([
  [ts.SyntaxKind.StringKeyword, 'string'],
  [ts.SyntaxKind.NumberKeyword, 'number'],
  [ts.SyntaxKind.BooleanKeyword, 'boolean'],
  [ts.SyntaxKind.AnyKeyword, 'any'],
  [ts.SyntaxKind.UnknownKeyword, 'unknown'],
  [ts.SyntaxKind.BigIntKeyword, 'bigint'],
  [ts.SyntaxKind.SymbolKeyword, 'symbol'],
  [ts.SyntaxKind.ObjectKeyword, 'object'],
])

const { jsPrimitives } = constants

const PRIMITIVE_TYPE_NAMES: ReadonlySet<string> = new Set(
  [
    jsPrimitives.String.type,
    jsPrimitives.Number.type,
    jsPrimitives.Boolean.type,
    jsPrimitives.Date.type,
    jsPrimitives.Buffer.type,
    jsPrimitives.Uint8Array.type,
    jsPrimitives.File.type,
    jsPrimitives.UploadFile.type,
    jsPrimitives.UploadFileDto.type,
    jsPrimitives.BigInt.type,
    jsPrimitives.Symbol.type,
    jsPrimitives.null.type,
    jsPrimitives.Object.type,
    jsPrimitives.Array.type,
    jsPrimitives.Any.type,
    jsPrimitives.Unknown.type,
  ].map(type => type.toLowerCase())
)

const UPLOADED_FILE_NAMES: ReadonlySet<string> = new Set(
  [jsPrimitives.UploadFile.type, jsPrimitives.UploadFileDto.type].map(type =>
    type.toLowerCase()
  )
)

const isPrimitiveName = (name: string): boolean =>
  PRIMITIVE_TYPE_NAMES.has(name.toLowerCase())

const removeArraySuffix = (name: string): string =>
  name.replace(/\[\]$/, '').trim()

/** What a type parameter of a generic class means. */
export interface TypeArgument {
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
export type TypeArguments = ReadonlyMap<string, TypeArgument>

export const NO_TYPE_ARGUMENTS: TypeArguments = new Map()

/**
 * How many objects that are not classes one schema may expand. Interfaces that
 * refer to each other grow without a practical limit, although they always end.
 */
const MAX_EXPANDED_OBJECTS = 2000

/** How many times a generic type may contain itself with other arguments. */
const MAX_NESTED_INSTANCES = 3

const INDEX_KEYS = ts.TypeFlags.String | ts.TypeFlags.Number

const PROPERTY_FLAGS =
  ts.SymbolFlags.Property |
  ts.SymbolFlags.GetAccessor |
  ts.SymbolFlags.SetAccessor

/** The place of a type inside the schema that is being built. */
export interface TypeScope {
  /** What the type parameters of the class mean. */
  readonly typeArguments: TypeArguments
  /** The class that declares the property. */
  readonly owner: ts.ClassDeclaration
  /** The class whose schema has the property, which may be a subclass. */
  readonly building: ts.ClassDeclaration
  /** The classes that contain this type. */
  readonly classes: Set<ts.ClassDeclaration>
  /** The interfaces and other objects that contain this type. */
  readonly objects: ts.ObjectType[]
  /** The type aliases that contain this type. */
  readonly aliases: ts.Symbol[]
  /** The same one for every class inside the schema. */
  readonly direction: Direction | undefined
  /** Shared by the whole schema. */
  readonly expanded: { count: number }
}

/** What declares a type and, unless it is inferred, how it is written. */
export interface TypeSource {
  readonly node: ts.Node
  readonly type?: ts.TypeNode | undefined
  readonly isOptional?: boolean
}

/** Builds the schema of a class, or a reference if it contains itself. */
export type ClassDescriber = (
  declaration: ts.ClassDeclaration,
  scope: TypeScope,
  typeArguments?: TypeArguments
) => Schema

interface TupleElement {
  readonly alternatives: Schema[]
  readonly isOptional: boolean
  readonly isRest: boolean
}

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

const isUploadedFile = (node: ts.TypeNode | undefined): boolean =>
  !!node &&
  ts.isTypeReferenceNode(node) &&
  getReferenceName(node).toLowerCase() ===
    jsPrimitives.UploadFile.type.toLowerCase()

const isUndefined = ({ kind }: ts.TypeNode): boolean =>
  kind === ts.SyntaxKind.UndefinedKeyword ||
  kind === ts.SyntaxKind.VoidKeyword ||
  kind === ts.SyntaxKind.NeverKeyword

const isNullish = (node: ts.TypeNode): boolean =>
  isUndefined(node) ||
  (ts.isLiteralTypeNode(node) &&
    node.literal.kind === ts.SyntaxKind.NullKeyword)

const isAny = ({ kind }: ts.TypeNode): boolean =>
  kind === ts.SyntaxKind.AnyKeyword || kind === ts.SyntaxKind.UnknownKeyword

const includesNull = (type: ts.Type): boolean =>
  type.isUnionType() &&
  type.getTypes().some(({ flags }) => flags & ts.TypeFlags.Null)

const hasNull = (alternatives: readonly Schema[]): boolean =>
  alternatives.some(({ type }) => type === 'null')

/** The value of a literal type, if the code is enough to know it. */
function getLiteralValue({
  literal,
}: ts.LiteralTypeNode): string | number | boolean | undefined {
  if (literal.kind === ts.SyntaxKind.TrueKeyword) return true
  if (literal.kind === ts.SyntaxKind.FalseKeyword) return false
  if (ts.isStringLiteral(literal)) return literal.text
  return ts.isNumericLiteral(literal) ? Number(literal.text) : undefined
}

/** Whether a property is part of the JSON of an object. */
function isVisible(symbol: ts.Symbol, node: ts.Node | undefined): boolean {
  // Names that are a symbol, like `[Symbol.iterator]`, or private, like `#id`
  if (/^__[@#]/.test(symbol.escapedName)) return false
  if (!node) return true
  const { kind, modifiers } = node as ts.PropertyDeclaration
  return (
    (kind as ts.SyntaxKind) !== ts.SyntaxKind.MethodSignature &&
    (kind as ts.SyntaxKind) !== ts.SyntaxKind.MethodDeclaration &&
    !ts.isHidden(modifiers)
  )
}

/** How the type of a property of an interface is written. */
const getPropertyCode = (node: ts.Node | undefined): ts.TypeNode | undefined =>
  node && ts.isPropertySignatureDeclaration(node) ? node.type : undefined

/** An enum with texts and numbers has always had the type of the texts. */
const createEnumOfType = (values: (string | number)[]): Schema => ({
  type: values.every(value => typeof value === 'number') ? 'number' : 'string',
  enum: values,
})

/** @param values Schema of every value, or `true` if they can be anything. */
const createDictionary = (values: Schema | true): Schema => ({
  type: 'object',
  properties: {},
  additionalProperties: values,
})

function createTuple(elements: readonly TupleElement[]): Schema {
  const rest = elements.findIndex(({ isRest }) => isRest)
  const fixed = rest === -1 ? elements : elements.slice(0, rest)
  const schema: Schema = { type: 'array' }
  if (fixed.length > 0) {
    schema.prefixItems = fixed.map(({ alternatives }) => combine(alternatives))
  }
  if (rest !== -1) {
    // The elements after the rest have no fixed position
    schema.items = combineItems(
      elements.slice(rest).flatMap(({ alternatives }) => alternatives)
    )
  }
  schema.minItems = elements.filter(
    ({ isOptional, isRest }) => !isOptional && !isRest
  ).length
  if (rest === -1) schema.maxItems = elements.length
  return schema
}

/**
 * Turns types into schemas.
 *
 * A type is described from the code that declares it as long as there is any,
 * because the code keeps what the checker loses: the order of the values, `null`
 * without `strictNullChecks`, and the names of the type aliases. The checker
 * describes the rest: inferred types and the ones that depend on arguments.
 *
 * Every step returns the alternatives of a union, or a single one, so that a
 * type means the same alone, with `null`, in an array or in any other place.
 */
export class TypeSchemas {
  private readonly enumValues = new Map<ts.Symbol, (string | number)[]>()

  /** Types that `fromGenericProperty` does not describe, which are most. */
  private readonly ordinaryTypes = new Set<ts.TypeNode>()

  constructor(
    private readonly checker: ts.CachedChecker,
    private readonly sources: ts.SourceIndex,
    private readonly describeClass: ClassDescriber
  ) {}

  describe({ node, type, isOptional }: TypeSource, scope: TypeScope): Schema {
    if (!type) {
      return combine(this.fromType(this.checker.getTypeAtLocation(node), scope))
    }
    if (!this.ordinaryTypes.has(type)) {
      // With `strictNullChecks`, an optional property is a union with `undefined`
      const isUnion = !!isOptional && this.checker.strictNullChecks
      const schemas = this.fromGenericProperty(type, scope, isUnion)
      if (schemas) return combine(schemas)
      // In a generic class it depends on what its type parameters mean
      if (!scope.owner.typeParameters) this.ordinaryTypes.add(type)
    }
    return combine(this.fromNode(type, scope))
  }

  /**
   * Asks for everything that these types need at once instead of one by one.
   * @param others Expressions whose type is needed as well.
   */
  prefetch(
    declarations: readonly TypeSource[],
    others: readonly ts.Node[] = []
  ): void {
    const nodes: ts.Node[] = [...others]
    const references: ts.TypeReferenceNode[] = []

    const add = (node: ts.TypeNode): void => {
      if (KEYWORD_TYPE_NAMES.has(node.kind) || isNullish(node)) return
      if (ts.isLiteralTypeNode(node) && getLiteralValue(node) !== undefined) {
        return
      }
      const wrapped = getWrappedType(node)
      if (wrapped) {
        add(wrapped)
      } else if (ts.isUnionTypeNode(node)) {
        node.types.forEach(add)
      } else if (ts.isTupleTypeNode(node)) {
        node.elements.forEach(add)
      } else if (ts.isArrayTypeNode(node)) {
        add(node.elementType)
      } else {
        nodes.push(node)
        if (ts.isTypeReferenceNode(node)) {
          references.push(node)
          node.typeArguments?.forEach(add)
        } else if (ts.isTypeLiteralNode(node)) {
          node.members.forEach(member => {
            if (ts.isPropertySignatureDeclaration(member) && member.type) {
              add(member.type)
            }
          })
        }
      }
    }

    for (const { node, type } of declarations) {
      if (type) add(type)
      else nodes.push(node)
    }
    this.checker.prefetchTypes(nodes)
    this.checker.prefetchSymbols(
      references
        .filter(node => this.dependsOnDeclaration(node))
        .map(node => node.typeName)
    )
  }

  /** Whether the type is an enum, or an enum and `null`. */
  isEnum(node: ts.TypeNode): boolean {
    if (ts.isParenthesizedTypeNode(node)) return this.isEnum(node.type)
    if (ts.isUnionTypeNode(node)) {
      const types = node.types.filter(type => !isNullish(type))
      return types.length === 1 && this.isEnum(types[0]!)
    }
    return (
      ts.isTypeReferenceNode(node) &&
      !!(this.checker.getTypeAtLocation(node).flags & ts.TypeFlags.EnumLike)
    )
  }

  /** Returns the constant values of an enum symbol, in declaration order. */
  getEnumValues(enumSymbol: ts.Symbol): (string | number)[] {
    let values = this.enumValues.get(enumSymbol)

    if (!values) {
      const members: ts.EnumMember[] = []
      for (const member of enumSymbol.getExports().values()) {
        const declaration = member.valueDeclaration?.resolve()
        if (declaration && ts.isEnumMember(declaration)) {
          members.push(declaration)
        }
      }
      values = this.checker
        .getConstantValues(members)
        .filter(value => value !== undefined)
      this.enumValues.set(enumSymbol, values)
    }

    // The array ends up in the schema handed to the caller, so never share it
    return [...values]
  }

  /**
   * Whether the name of a type matters: it may be an alias, or belong to a
   * package. Classes and enums are described in the same way wherever they are.
   */
  private dependsOnDeclaration(node: ts.TypeReferenceNode): boolean {
    if (isPrimitiveName(getReferenceName(node))) return false
    // The alias of any type may add a `null` that only its code has
    if (!this.checker.strictNullChecks) return true
    const type = this.checker.getTypeAtLocation(node)
    const { Any, EnumLike, TypeParameter } = ts.TypeFlags
    if (type.flags & (Any | EnumLike | TypeParameter)) return false
    const symbol = type.getSymbol()
    return !symbol || !ts.hasClassDeclaration(symbol)
  }

  private fromNode(node: ts.TypeNode, scope: TypeScope): Schema[] {
    const keyword = KEYWORD_TYPE_NAMES.get(node.kind)
    if (keyword) return [createPrimitive(keyword)]
    if (isUndefined(node)) return []
    if (isNullish(node)) return [{ type: 'null' }]

    const wrapped = getWrappedType(node)
    if (wrapped) return this.fromNode(wrapped, scope)
    if (ts.isUnionTypeNode(node)) return this.fromUnionNode(node, scope)
    if (ts.isArrayTypeNode(node)) {
      return [this.arrayOf(node.elementType, scope)]
    }
    if (ts.isTupleTypeNode(node)) return this.fromTupleNode(node, scope)
    if (ts.isTypeReferenceNode(node)) return this.fromReference(node, scope)
    if (ts.isLiteralTypeNode(node)) {
      const value = getLiteralValue(node)
      if (value !== undefined) return [createEnum([value])]
    }

    const type = this.checker.getTypeAtLocation(node)
    const declaration = ts.findClassDeclaration(type.getSymbol())
    return declaration
      ? [
          this.fromClass(
            declaration,
            scope,
            this.getTypeArguments(type, declaration, scope)
          ),
        ]
      : this.fromType(type, scope)
  }

  /**
   * Describes the properties that are only a type parameter, a generic type, or
   * an array of one of them: `T`, `Page<User>`, `Partial<User>[]`.
   *
   * Clients depend on what they return, although it is not what the type says:
   * the schema of `User` for `Page<User>`, or the one of the items for a `T`
   * that is an array. It only applies to these exact types. The same ones next
   * to `null`, or inside any other type, mean what they say. So does the class
   * that is the `T` of an optional property, which was any object.
   */
  private fromGenericProperty(
    node: ts.TypeNode,
    scope: TypeScope,
    isUnion: boolean
  ): Schema[] | undefined {
    if (ts.isArrayTypeNode(node)) {
      return this.fromGenericItems(node.elementType, scope, isUnion)
    }
    const element = getArrayElement(node)
    if (!element) return this.fromGenericType(node, scope, isUnion)
    if (!ts.isTypeReferenceNode(node) || getReferenceName(node) !== 'Array') {
      return undefined
    }
    // `Array<Page<User>>` has never been the same as `Page<User>[]`. It looks at
    // the class `Page`, and `Array<Partial<User>>`, without one, is any object.
    if (this.findClassArgument(element)) {
      const items = this.fromGenericClass(element, scope)
      if (items) return [createArray(items)]
      const type = this.checker.getTypeAtLocation(element)
      return type.isUnionType() || ts.findClassDeclaration(type.getSymbol())
        ? undefined
        : [{ type: 'object' }]
    }
    return this.fromGenericItems(element, scope)
  }

  private fromGenericItems(
    element: ts.TypeNode,
    scope: TypeScope,
    isUnion = false
  ): Schema[] | undefined {
    const parameter = this.findParameter(element)
    if (parameter && scope.typeArguments.get(parameter)?.text?.endsWith('[]')) {
      // Nobody reads an array inside another one
      return [createArray([createGenericObject()])]
    }
    const items = this.fromGenericType(element, scope, isUnion)
    return items && [createArray(items)]
  }

  private fromGenericType(
    node: ts.TypeNode,
    scope: TypeScope,
    isUnion: boolean
  ): Schema[] | undefined {
    const parameter = this.findParameter(node)
    if (parameter) {
      const argument = scope.typeArguments.get(parameter)
      const text = argument ? argument.text : parameter
      if (text === undefined || (isUnion && this.findClassNamed(text))) {
        return undefined
      }
      // `Maybe<T>`, without `strictNullChecks`
      const isNullable =
        !this.checker.strictNullChecks && this.readCode(node).isNullable
      return isNullable ? undefined : [this.fromText(text, scope)]
    }

    const argument = this.findClassArgument(node)
    if (!argument) return this.fromGenericClass(node, scope)
    const schemas = this.fromGenericClass(argument.node, scope) ?? [
      this.fromClass(argument.declaration, scope),
    ]
    return includesNull(this.checker.getTypeAtLocation(node))
      ? [...schemas, { type: 'null' }]
      : this.keepNull(schemas, node)
  }

  /** A generic class, whose properties that are only `T` are any object. */
  private fromGenericClass(
    node: ts.TypeNode,
    scope: TypeScope
  ): Schema[] | undefined {
    const inner = removeParentheses(node)
    if (ts.isUnionTypeNode(inner)) {
      // Without `strictNullChecks`, `null` does not make it another type
      const [type, ...others] = inner.types.filter(type => !isNullish(type))
      const schemas =
        !this.checker.strictNullChecks &&
        type &&
        others.length === 0 &&
        this.fromGenericClass(type, scope)
      return schemas ? this.keepNull(schemas, inner) : undefined
    }
    // The names of the primitives do not need the checker
    const mayBeClass = ts.isTypeReferenceNode(inner)
      ? !isPrimitiveName(getReferenceName(inner))
      : inner.kind === ts.SyntaxKind.ImportType ||
        inner.kind === ts.SyntaxKind.IntersectionType
    if (!mayBeClass) return undefined

    const type = this.checker.getTypeAtLocation(inner)
    const declaration = ts.findClassDeclaration(type.getSymbol())
    if (!declaration?.typeParameters) return undefined
    const typeArguments = new Map(
      [...this.getTypeArguments(type, declaration, scope, inner)].map(
        ([name, argument]) => [name, { ...argument, text: name }]
      )
    )
    return this.keepNull(
      [this.fromClass(declaration, scope, typeArguments)],
      inner
    )
  }

  /** The name of the type parameter that a type is, if it is one. */
  private findParameter(node: ts.TypeNode): string | undefined {
    const inner = removeParentheses(node)
    return ts.isTypeReferenceNode(inner) &&
      !getArrayElement(inner) &&
      this.checker.getTypeAtLocation(inner).flags & ts.TypeFlags.TypeParameter
      ? getReferenceName(inner)
      : undefined
  }

  /** The class of the first type argument: `User` in `Page<User>`. */
  private findClassArgument(
    node: ts.TypeNode
  ): { node: ts.TypeNode; declaration: ts.ClassDeclaration } | undefined {
    if (!ts.isTypeReferenceNode(node) || getArrayElement(node)) return undefined
    const argument = node.typeArguments?.[0]
    if (
      !argument ||
      KEYWORD_TYPE_NAMES.has(argument.kind) ||
      isUploadedFile(argument) ||
      UPLOADED_FILE_NAMES.has(getReferenceName(node).toLowerCase()) ||
      this.checker.getTypeAtLocation(node).flags &
        (ts.TypeFlags.Any | ts.TypeFlags.EnumLike)
    ) {
      return undefined
    }
    const declaration = ts.findClassDeclaration(
      this.checker.getTypeAtLocation(argument).getSymbol()
    )
    return declaration && { node: argument, declaration }
  }

  private fromUnionNode(node: ts.UnionTypeNode, scope: TypeScope): Schema[] {
    // Any other type is already part of it
    const types = node.types.some(isAny)
      ? node.types.filter(type => isAny(type) || isNullish(type))
      : node.types

    const isAlone = types.filter(type => !isNullish(type)).length === 1
    return types.flatMap(type => {
      const primitive = !isAlone && this.findBrandedPrimitive(type)
      return primitive
        ? this.fromType(primitive, scope)
        : this.fromNode(type, scope)
    })
  }

  /**
   * `string` for `string & {}`, which is used to accept any string next to a
   * list of known ones.
   */
  private findBrandedPrimitive(node: ts.TypeNode): ts.Type | undefined {
    if (ts.isParenthesizedTypeNode(node)) {
      return this.findBrandedPrimitive(node.type)
    }
    return node.kind === ts.SyntaxKind.IntersectionType
      ? this.findPrimitivePart(this.checker.getTypeAtLocation(node))
      : undefined
  }

  private findPrimitivePart(type: ts.Type): ts.Type | undefined {
    return type.isIntersectionType()
      ? type.getTypes().find(part => part.flags & ts.TypeFlags.Primitive)
      : undefined
  }

  private arrayOf(element: ts.TypeNode, scope: TypeScope): Schema {
    return createArray(this.fromNode(element, scope))
  }

  private fromTupleNode(node: ts.TupleTypeNode, scope: TypeScope): Schema[] {
    const elements: TupleElement[] = []
    for (const element of node.elements) {
      const [isRest, isOptional] = ts.isNamedTupleMember(element)
        ? [!!element.dotDotDotToken, !!element.questionToken]
        : [ts.isRestTypeNode(element), ts.isOptionalTypeNode(element)]
      const type = isRest
        ? getArrayElement(getWrappedType(element) ?? element)
        : element
      // Another tuple may be spread here, and only the checker joins them
      if (!type) {
        return this.fromType(this.checker.getTypeAtLocation(node), scope)
      }
      elements.push({
        alternatives: this.fromNode(type, scope),
        isOptional,
        isRest,
      })
    }
    return [createTuple(elements)]
  }

  private fromReference(
    node: ts.TypeReferenceNode,
    scope: TypeScope
  ): Schema[] {
    const element = getArrayElement(node)
    return element
      ? [this.arrayOf(element, scope)]
      : this.keepNull(this.fromName(node, scope), node)
  }

  private fromName(node: ts.TypeReferenceNode, scope: TypeScope): Schema[] {
    const name = getReferenceName(node)
    const { typeArguments } = node
    const type = this.checker.getTypeAtLocation(node)
    if (type.flags & ts.TypeFlags.TypeParameter) {
      return this.fromType(type, scope)
    }
    // Before the names of the primitives, because an enum or one of its members
    // may have any of them: `Status.Unknown`
    const enumSymbol =
      type.flags & ts.TypeFlags.EnumLike ? type.getSymbol() : undefined
    if (enumSymbol) {
      const values = this.getEnumValues(enumSymbol)
      if (values.length > 0) return [createEnumOfType(values)]
      // One member of an enum is a literal, and the rest have unknown values
      return type.isLiteralType()
        ? this.fromType(type, scope)
        : [createPrimitive('string')]
    }
    if (UPLOADED_FILE_NAMES.has(name.toLowerCase())) {
      return [createPrimitive(this.checker.typeToString(type))]
    }
    if (
      typeArguments ? isUploadedFile(typeArguments[0]) : isPrimitiveName(name)
    ) {
      return includesNull(type)
        ? this.fromType(type, scope)
        : [createPrimitive(this.checker.typeToString(type))]
    }
    if (type.flags & ts.TypeFlags.Any) return [createGenericObject()]

    const declaration = ts.findClassDeclaration(type.getSymbol())
    return declaration
      ? [
          this.fromClass(
            declaration,
            scope,
            this.getTypeArguments(type, declaration, scope, node)
          ),
        ]
      : this.fromDeclaration(node, type, scope)
  }

  /** The symbol that a name means, wherever it is imported from. */
  private resolveName(node: ts.TypeReferenceNode): ts.Symbol | undefined {
    const symbol = this.checker.getSymbolAtLocation(node.typeName)
    return symbol && symbol.flags & ts.SymbolFlags.Alias
      ? this.checker.getAliasedSymbol(symbol)
      : symbol
  }

  /**
   * Finds what the code says below its type aliases and its `null`. There is no
   * node if it is a union of several types.
   */
  private readCode(
    node: ts.TypeNode,
    aliases: readonly ts.Symbol[] = []
  ): { readonly node?: ts.TypeNode; readonly isNullable: boolean } {
    const wrapped = getWrappedType(node)
    if (wrapped) return this.readCode(wrapped, aliases)
    if (isNullish(node)) return { isNullable: !isUndefined(node) }

    if (ts.isUnionTypeNode(node)) {
      const parts = node.types.map(type => this.readCode(type, aliases))
      const isNullable = parts.some(part => part.isNullable)
      const others = parts.filter((_, index) => !isNullish(node.types[index]!))
      return others.length === 1 ? { ...others[0], isNullable } : { isNullable }
    }

    const symbol = ts.isTypeReferenceNode(node) && this.resolveName(node)
    const alias =
      symbol && !ts.isExternal(symbol) && !aliases.includes(symbol)
        ? ts.findTypeAlias(symbol)
        : undefined
    return symbol && alias
      ? this.readCode(alias.type, [...aliases, symbol])
      : { node, isNullable: false }
  }

  /** Adds the `null` of the code if the checker does not have it. */
  private keepNull(schemas: Schema[], node: ts.TypeNode): Schema[] {
    return this.checker.strictNullChecks ||
      hasNull(schemas) ||
      !this.readCode(node).isNullable
      ? schemas
      : [...schemas, { type: 'null' }]
  }

  /** Types that are not a class depend on who declares their name. */
  private fromDeclaration(
    node: ts.TypeReferenceNode,
    type: ts.Type,
    scope: TypeScope
  ): Schema[] {
    const symbol = this.resolveName(node)
    if (!symbol) return this.fromType(type, scope)

    if (ts.isExternal(symbol)) {
      const [key, value] = node.typeArguments ?? []
      // `Exclude` and others only choose types that somebody else declares
      if (!key || !ts.isFromDefaultLibrary(symbol)) {
        return [createGenericObject()]
      }
      return value && this.checker.isRecord(type)
        ? [this.fromRecordNode(key, value, scope)]
        : this.fromType(type, scope)
    }

    const alias = ts.findTypeAlias(symbol)
    if (!alias || alias.typeParameters) {
      return this.fromType(type, scope, alias?.type)
    }

    // An alias that contains itself
    if (scope.aliases.includes(symbol)) return [createGenericObject()]
    this.prefetch([{ node: alias, type: alias.type }])
    return this.fromNode(alias.type, {
      ...scope,
      aliases: [...scope.aliases, symbol],
    })
  }

  /** `Record<'a' | 'b', T>` has known properties and `Record<string, T>` not. */
  private fromRecordNode(
    key: ts.TypeNode,
    value: ts.TypeNode,
    scope: TypeScope
  ): Schema {
    const keys = this.fromNode(key, scope)
    if (keys.length === 0 || !keys.every(({ enum: names }) => names)) {
      // Nobody says what the type parameter means
      const parameter = this.findParameter(value)
      const isUnknown =
        isAny(value) || (!!parameter && !scope.typeArguments.has(parameter))
      return createDictionary(isUnknown || combine(this.fromNode(value, scope)))
    }

    const names = [...new Set(keys.flatMap(({ enum: names }) => names))].map(
      String
    )
    return {
      type: 'object',
      properties: Object.fromEntries(
        names.map(name => [name, combine(this.fromNode(value, scope))])
      ),
      required: names,
    }
  }

  /**
   * Describes what the text of a type argument says. The brackets of an array
   * do not count: a property that is only `T` has the schema of the items.
   */
  private fromText(argument: string, scope: TypeScope): Schema {
    const name = removeArraySuffix(argument)
    if (isPrimitiveName(name)) return createPrimitive(name)
    const declaration = this.findClassNamed(name)
    return declaration
      ? this.describeClass(declaration, scope)
      : createGenericObject()
  }

  private findClassNamed(argument: string): ts.ClassDeclaration | undefined {
    const name = removeArraySuffix(argument)
    return isPrimitiveName(name)
      ? undefined
      : this.sources.findClasses(name)[0]?.node
  }

  /** Describes what a type parameter means, or any object if nobody says it. */
  private fromParameter(name: string | undefined, scope: TypeScope): Schema[] {
    const argument = name && scope.typeArguments.get(name)
    if (!argument) return [createGenericObject()]
    const { meaning, typeArguments } = argument
    return 'node' in meaning
      ? this.fromNode(meaning.node, { ...scope, typeArguments })
      : this.fromType(meaning.type, { ...scope, typeArguments })
  }

  private fromClass(
    declaration: ts.ClassDeclaration,
    scope: TypeScope,
    typeArguments: TypeArguments = NO_TYPE_ARGUMENTS
  ): Schema {
    // `Page<Page<User>>`: a reference to `Page` would not say which one it is
    if (
      (declaration === scope.owner || scope.classes.has(declaration)) &&
      [...typeArguments].some(entry => this.isOtherArgument(...entry))
    ) {
      return createGenericObject()
    }
    // Self-referencing property, handle as a reference to avoid infinite recursion
    return declaration === scope.owner && scope.building.name
      ? createReference(scope.building.name.text)
      : this.describeClass(declaration, scope, typeArguments)
  }

  /** Whether a class gives its own type parameter another meaning. */
  private isOtherArgument(
    name: string,
    { meaning, text }: TypeArgument
  ): boolean {
    if (text !== undefined) return false
    const type =
      'node' in meaning
        ? this.checker.getTypeAtLocation(meaning.node)
        : meaning.type
    return !(
      type.flags & ts.TypeFlags.TypeParameter && type.getSymbol()?.name === name
    )
  }

  /** @param code The code of the type, if there is any that it comes from. */
  private fromType(
    type: ts.Type,
    scope: TypeScope,
    code?: ts.TypeNode
  ): Schema[] {
    if (!code || this.checker.strictNullChecks) {
      return this.fromCheckedType(type, scope)
    }
    const { node } = this.readCode(code)
    return this.keepNull(this.fromCheckedType(type, scope, node), code)
  }

  private fromCheckedType(
    type: ts.Type,
    scope: TypeScope,
    code?: ts.TypeNode
  ): Schema[] {
    const { flags } = type
    const { TypeFlags } = ts

    if (flags & TypeFlags.AnyOrUnknown) return [createPrimitive('any')]
    if (flags & TypeFlags.Null) return [{ type: 'null' }]
    if (flags & (TypeFlags.VoidLike | TypeFlags.Never)) return []

    if (flags & TypeFlags.EnumLike) {
      const symbol = type.getSymbol()
      const values = symbol ? this.getEnumValues(symbol) : []
      if (values.length > 0) return [createEnumOfType(values)]
    }
    if (type.isUnionType()) {
      return type
        .getTypes()
        .flatMap(part =>
          this.fromType(this.findPrimitivePart(part) ?? part, scope)
        )
    }
    if (
      type.isStringLiteralType() ||
      type.isNumberLiteralType() ||
      type.isBooleanLiteralType()
    ) {
      return [createEnum([type.value])]
    }

    if (flags & (TypeFlags.StringLike | TypeFlags.ESSymbol)) {
      return [createPrimitive('string')]
    }
    if (flags & TypeFlags.NumberLike) return [createPrimitive('number')]
    if (flags & TypeFlags.BigIntLike) return [createPrimitive('bigint')]
    if (flags & TypeFlags.BooleanLike) return [createPrimitive('boolean')]
    if (flags & TypeFlags.NonPrimitive) return [createPrimitive('object')]
    if (flags & TypeFlags.TypeParameter) {
      return this.fromParameter(type.getSymbol()?.name, scope)
    }
    return type.isObjectType()
      ? [this.fromObject(type, scope, code)]
      : [createGenericObject()]
  }

  private fromObject(
    type: ts.ObjectType,
    scope: TypeScope,
    code?: ts.TypeNode
  ): Schema {
    if (type.isTupleType()) return this.fromTuple(type, scope, code)

    const symbol = type.getSymbol()
    if (!symbol) return createGenericObject()
    const isExternal = ts.isExternal(symbol)

    if (
      isExternal &&
      type.isTypeReference() &&
      (symbol.name === 'Array' || symbol.name === 'ReadonlyArray')
    ) {
      const [element] = this.checker.getTypeArguments(type)
      return createArray(
        element
          ? this.fromType(element, scope, code && getArrayElement(code))
          : []
      )
    }
    if (
      UPLOADED_FILE_NAMES.has(symbol.name.toLowerCase()) ||
      (isExternal && isPrimitiveName(symbol.name))
    ) {
      return createPrimitive(symbol.name)
    }

    if (ts.hasClassDeclaration(symbol)) {
      // The class itself, `typeof User`, is not one of its instances
      const { Class, Reference } = ts.ObjectFlags
      const declaration = ts.findClassDeclaration(symbol)
      return declaration && type.objectFlags & (Class | Reference)
        ? this.fromClass(
            declaration,
            scope,
            this.getTypeArguments(type, declaration, scope, code)
          )
        : createGenericObject()
    }

    return isExternal && !this.checker.isRecord(type)
      ? createGenericObject()
      : this.fromMembers(type, symbol, scope, code)
  }

  /** @param code The code of the type, which may have the type arguments. */
  private getTypeArguments(
    type: ts.Type,
    declaration: ts.ClassDeclaration,
    { typeArguments }: TypeScope,
    code?: ts.TypeNode
  ): TypeArguments {
    if (!declaration.typeParameters || !type.isTypeReference()) {
      return NO_TYPE_ARGUMENTS
    }
    const types = this.checker.getTypeArguments(type)
    const nodes =
      code && ts.isTypeReferenceNode(code) ? code.typeArguments : undefined
    return new Map(
      declaration.typeParameters.flatMap(({ name }, index) => {
        const argument = types[index]
        if (!argument) return []
        // The arguments of an alias are not the ones of the class
        const node = nodes?.[index]
        const isSame = node && this.checker.getTypeAtLocation(node) === argument
        const meaning = isSame ? { node } : { type: argument }
        return [[name.text, { meaning, typeArguments }] as const]
      })
    )
  }

  private fromTuple(
    type: ts.TupleTypeReference,
    scope: TypeScope,
    code?: ts.TypeNode
  ): Schema {
    const { elementFlags } = type.getTarget()
    const types = this.checker.getTypeArguments(type)
    const nodes = code && ts.isTupleTypeNode(code) ? code.elements : undefined
    return createTuple(
      elementFlags.map((flags, index) => {
        const isRest = !!(flags & ts.ElementFlags.Variable)
        const node = nodes?.[index]
        return {
          alternatives: this.fromType(
            types[index]!,
            scope,
            node && isRest
              ? getArrayElement(getWrappedType(node) ?? node)
              : node
          ),
          isOptional: !!(flags & ts.ElementFlags.Optional),
          isRest,
        }
      })
    )
  }

  /** Describes an interface, or any other object that is not a class. */
  private fromMembers(
    type: ts.ObjectType,
    symbol: ts.Symbol,
    scope: TypeScope,
    code?: ts.TypeNode
  ): Schema {
    const { objects, expanded } = scope
    const instances = objects.filter(other => other.getSymbol() === symbol)
    if (
      instances.includes(type) ||
      instances.length >= MAX_NESTED_INSTANCES ||
      expanded.count > MAX_EXPANDED_OBJECTS
    ) {
      return createGenericObject()
    }

    const { indexInfos, isCallable, ...members } = this.checker.getMembers(type)
    if (isCallable) return createGenericObject()

    const properties = members.properties
      .filter(({ flags }) => flags & PROPERTY_FLAGS)
      .map(property => ({
        symbol: property,
        declaration: property.valueDeclaration,
      }))
    const known = properties.filter(({ symbol }) => !ts.isExternal(symbol))
    const visible = known.flatMap(({ symbol, declaration }) => {
      // Properties made by a mapped type may have no declaration
      const node = declaration?.resolve()
      return isVisible(symbol, node) ? { symbol, node } : []
    })

    // `[key: string]: T`. The keys of a JSON object are always strings.
    const index = indexInfos.find(({ keyType }) => keyType.flags & INDEX_KEYS)
    if (visible.length === 0 && !index) return createGenericObject()

    if (++expanded.count > MAX_EXPANDED_OBJECTS) {
      console.warn(
        `[ts-class-to-openapi] ${scope.building.name?.text ?? 'default'}: it has ` +
          `more than ${MAX_EXPANDED_OBJECTS} nested objects that are not a ` +
          'class, so the rest have no properties'
      )
      return createGenericObject()
    }
    return this.describeMembers(
      visible,
      index,
      // Private properties and the ones of a package are not described
      known.length < properties.length || (!index && indexInfos.length > 0),
      { ...scope, objects: [...objects, type] },
      // `Record<string, T>` has no properties with their own code
      code && ts.isTypeReferenceNode(code) && this.checker.isRecord(type)
        ? code.typeArguments?.[1]
        : undefined
    )
  }

  private describeMembers(
    members: readonly { symbol: ts.Symbol; node: ts.Node | undefined }[],
    index: ts.IndexInfo | undefined,
    hasOthers: boolean,
    scope: TypeScope,
    valueCode: ts.TypeNode | undefined
  ): Schema {
    // The code of a property does not say what its type parameters mean, so it
    // is only useful if the object has no type arguments
    const written = members.map(({ symbol, node }) =>
      symbol.checkFlags === 0 ? getPropertyCode(node) : undefined
    )
    this.prefetch(written.flatMap(type => (type ? { node: type, type } : [])))
    const types = this.checker.getTypesOfProperties(
      members.flatMap(({ symbol }, position) =>
        written[position] ? [] : symbol
      )
    )
    let nextType = 0

    const properties: Record<string, Schema> = {}
    const required: string[] = []
    members.forEach(({ symbol, node }, position) => {
      const typeNode = written[position]
      const property = combine(
        typeNode
          ? this.fromNode(typeNode, scope)
          : this.fromType(
              types[nextType++]!,
              scope,
              // The code of a mapped property is the one of another object
              symbol.checkFlags & ts.CheckFlags.Mapped
                ? valueCode
                : getPropertyCode(node)
            )
      )
      const description = node && ts.getJsDocText(node)
      if (description) property.description = description
      properties[symbol.name] = property
      if (!(symbol.flags & ts.SymbolFlags.Optional)) required.push(symbol.name)
    })

    const schema: Schema = { type: 'object', properties }
    if (required.length > 0) schema.required = required
    if (index) {
      schema.additionalProperties = this.fromIndex(index, scope, valueCode)
    } else if (hasOthers) {
      schema.additionalProperties = true
    }
    return schema
  }

  private fromIndex(
    index: ts.IndexInfo,
    scope: TypeScope,
    valueCode: ts.TypeNode | undefined
  ): Schema | true {
    const { valueType } = index
    if (valueType.flags & ts.TypeFlags.AnyOrUnknown) return true

    const declaration = index.declaration?.resolve()
    const type =
      declaration && ts.isIndexSignatureDeclaration(declaration)
        ? declaration.type
        : undefined
    // It is another type if the object has type arguments
    return combine(
      type && this.checker.getTypeAtLocation(type) === valueType
        ? this.fromNode(type, scope)
        : this.fromType(valueType, scope, valueCode ?? type)
    )
  }
}
