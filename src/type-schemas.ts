import * as ts from './compiler/index.js'
import type { EnumReader } from './enum-reader.js'
import { isPrimitiveName, isUploadFileOrDtoName } from './primitives.js'
import {
  combine,
  createArray,
  createDictionary,
  createEnum,
  createEnumOfType,
  createGenericObject,
  createPrimitive,
  createReference,
  createTuple,
} from './schemas.js'
import type { Schema, TupleElement } from './schemas.js'
import { NO_TYPE_ARGUMENTS } from './type-arguments.js'
import type { TypeArgument, TypeArguments } from './type-arguments.js'
import {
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
} from './type-nodes.js'
import type { TypeSource } from './type-nodes.js'
import { prefetchTypes } from './type-prefetch.js'
import type { Direction } from './types.js'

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
interface TypeScope {
  /** What the type parameters of the class mean. */
  readonly typeArguments: TypeArguments
  /** The class that declares the property. */
  readonly owner: ts.ClassDeclaration
  /** The class whose schema has the property, which may be a subclass. */
  readonly building: ts.ClassDeclaration
  /**
   * The classes that contain this type, except for the one that the whole schema
   * is for. That one is described again the first time that it is inside another.
   */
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

/** Builds the schema of a class, or a reference if it contains itself. */
type ClassDescriber = (
  declaration: ts.ClassDeclaration,
  scope: TypeScope,
  typeArguments?: TypeArguments
) => Schema

const removeArraySuffix = (name: string): string =>
  name.replace(/\[\]$/, '').trim()

const includesNull = (type: ts.Type): boolean =>
  type.isUnionType() &&
  type.getTypes().some(({ flags }) => flags & ts.TypeFlags.Null)

const hasNull = (alternatives: readonly Schema[]): boolean =>
  alternatives.some(({ type }) => type === 'null')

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

/** Properties made by a mapped type may have no declaration. */
interface ObjectMember {
  readonly symbol: ts.Symbol
  readonly node: ts.Node | undefined
}

/** The ones that are part of the JSON of an object, with their declaration. */
const findVisibleMembers = (properties: readonly ts.Symbol[]): ObjectMember[] =>
  properties.flatMap(symbol => {
    const node = symbol.valueDeclaration?.resolve()
    return isVisible(symbol, node) ? { symbol, node } : []
  })

/** How the type of a property of an interface is written. */
const getPropertyCode = (node: ts.Node | undefined): ts.TypeNode | undefined =>
  node && ts.isPropertySignatureDeclaration(node) ? node.type : undefined

const warnTooManyObjects = (classNode: ts.ClassDeclaration): void =>
  console.warn(
    `[ts-class-to-openapi] ${classNode.name?.text ?? 'default'}: it has ` +
      `more than ${MAX_EXPANDED_OBJECTS} nested objects that are not a ` +
      'class, so the rest have no properties'
  )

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
class TypeSchemas {
  /** Types that `fromGenericProperty` does not describe, which are most. */
  private readonly ordinaryTypes = new Set<ts.TypeNode>()

  constructor(
    private readonly checker: ts.CachedChecker,
    private readonly sources: ts.SourceIndex,
    private readonly enums: EnumReader,
    private readonly describeClass: ClassDescriber
  ) {}

  /** Describes the type of a property of a class. */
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

  /** Describes what the code of a type says. */
  private fromNode(node: ts.TypeNode, scope: TypeScope): Schema[] {
    const keyword = KEYWORD_TYPE_NAMES.get(node.kind)
    if (keyword) return [createPrimitive(keyword)]
    if (hasNoValue(node)) return []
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
            this.createTypeArguments(type, declaration, scope)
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

  /** Describes the array of such a type, by the type of its elements. */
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

  /** Describes such a type, or nothing if it is any other one. */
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
      [...this.createTypeArguments(type, declaration, scope, inner)].map(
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
      isUploadFile(argument) ||
      isUploadFileOrDtoName(getReferenceName(node)) ||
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

  /** Describes a union by its code, which has the order of its types. */
  private fromUnionNode(node: ts.UnionTypeNode, scope: TypeScope): Schema[] {
    // Any other type is already part of it
    const types = node.types.some(isAnyOrUnknown)
      ? node.types.filter(type => isAnyOrUnknown(type) || isNullish(type))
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

  /** The same for a type, whose code is not known. */
  private findPrimitivePart(type: ts.Type): ts.Type | undefined {
    return type.isIntersectionType()
      ? type.getTypes().find(part => part.flags & ts.TypeFlags.Primitive)
      : undefined
  }

  private arrayOf(element: ts.TypeNode, scope: TypeScope): Schema {
    return createArray(this.fromNode(element, scope))
  }

  /** Describes a tuple by its code, if it says all its elements. */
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

  /** Describes a name: an array, or anything that may have a `null`. */
  private fromReference(
    node: ts.TypeReferenceNode,
    scope: TypeScope
  ): Schema[] {
    const element = getArrayElement(node)
    return element
      ? [this.arrayOf(element, scope)]
      : this.keepNull(this.fromName(node, scope), node)
  }

  /** Describes what a name refers to, without the `null` of its code. */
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
    if (enumSymbol) return this.fromEnum(type, enumSymbol, scope)
    if (isUploadFileOrDtoName(name)) {
      return [createPrimitive(this.checker.typeToString(type))]
    }
    if (
      typeArguments ? isUploadFile(typeArguments[0]) : isPrimitiveName(name)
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
            this.createTypeArguments(type, declaration, scope, node)
          ),
        ]
      : this.fromDeclaration(node, type, scope)
  }

  /** Describes an enum, or one of its members. */
  private fromEnum(
    type: ts.Type,
    symbol: ts.Symbol,
    scope: TypeScope
  ): Schema[] {
    const values = this.enums.getEnumValues(symbol)
    if (values.length > 0) return [createEnumOfType(values)]
    // One member is a literal, and the rest have unknown values
    return type.isLiteralType()
      ? this.fromType(type, scope)
      : [createPrimitive('string')]
  }

  /** The symbol that a name means, wherever it is imported from. */
  private resolveName(node: ts.TypeReferenceNode): ts.Symbol | undefined {
    const symbol = this.checker.getSymbolAtLocation(node.typeName)
    return symbol && this.checker.resolveAlias(symbol)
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
    if (isNullish(node)) return { isNullable: !hasNoValue(node) }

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
    prefetchTypes(this.checker, [{ node: alias, type: alias.type }])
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
        isAnyOrUnknown(value) ||
        (!!parameter && !scope.typeArguments.has(parameter))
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

  /** The first class with the name that the text of a type argument says. */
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

  /** Describes an instance of a class, or refers to the one that contains it. */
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

  /**
   * Describes what the checker knows about a type.
   * @param code The code that the type comes from, if there is any.
   */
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

  /** The same, without the `null` that only the code has. */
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
      const values = symbol ? this.enums.getEnumValues(symbol) : []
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

  /** Describes any type that is not a primitive, a literal or a union. */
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
      isUploadFileOrDtoName(symbol.name) ||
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
            this.createTypeArguments(type, declaration, scope, code)
          )
        : createGenericObject()
    }

    return isExternal && !this.checker.isRecord(type)
      ? createGenericObject()
      : this.fromMembers(type, symbol, scope, code)
  }

  /**
   * What the type parameters of a class mean in one of its instances.
   * @param code The code of the type, which may have the type arguments.
   */
  private createTypeArguments(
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

  /** Describes a tuple whose elements only the checker knows. */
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

    const properties = members.properties.filter(
      ({ flags }) => flags & PROPERTY_FLAGS
    )
    const known = properties.filter(property => !ts.isExternal(property))
    const visible = findVisibleMembers(known)

    // `[key: string]: T`. The keys of a JSON object are always strings.
    const index = indexInfos.find(({ keyType }) => keyType.flags & INDEX_KEYS)
    if (visible.length === 0 && !index) return createGenericObject()

    if (++expanded.count > MAX_EXPANDED_OBJECTS) {
      warnTooManyObjects(scope.building)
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

  /**
   * @param hasOthers Whether it has more properties than these ones.
   * @param valueCode The code of the type of every value, in a `Record`.
   */
  private describeMembers(
    members: readonly ObjectMember[],
    index: ts.IndexInfo | undefined,
    hasOthers: boolean,
    scope: TypeScope,
    valueCode: ts.TypeNode | undefined
  ): Schema {
    const schemas = this.describeMemberTypes(members, scope, valueCode)
    const properties: Record<string, Schema> = {}
    const required: string[] = []
    members.forEach(({ symbol, node }, position) => {
      const property = schemas[position]!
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

  /** Describes the type of each member, after asking for all of them at once. */
  private describeMemberTypes(
    members: readonly ObjectMember[],
    scope: TypeScope,
    valueCode: ts.TypeNode | undefined
  ): Schema[] {
    // The code of a property does not say what its type parameters mean, so it
    // is only useful if the object has no type arguments
    const written = members.map(({ symbol, node }) =>
      symbol.checkFlags === 0 ? getPropertyCode(node) : undefined
    )
    prefetchTypes(
      this.checker,
      written.flatMap(type => (type ? { node: type, type } : []))
    )
    const types = this.checker.getTypesOfProperties(
      members.flatMap(({ symbol }, position) =>
        written[position] ? [] : symbol
      )
    )
    let nextType = 0

    return members.map(({ symbol, node }, position) => {
      const typeNode = written[position]
      if (typeNode) return combine(this.fromNode(typeNode, scope))
      // The code of a mapped property is the one of another object
      const code =
        symbol.checkFlags & ts.CheckFlags.Mapped
          ? valueCode
          : getPropertyCode(node)
      return combine(this.fromType(types[nextType++]!, scope, code))
    })
  }

  /** Describes the values of an index signature, or `true` if they are any. */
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

export { TypeSchemas, type TypeScope }
