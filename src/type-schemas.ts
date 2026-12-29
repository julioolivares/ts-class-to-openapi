import * as ts from './compiler/index.js'
import type { AliasedCode, AliasReader, ScopedCode } from './alias-reader.js'
import type { EnumReader } from './enum-reader.js'
import { findVisibleMembers } from './object-members.js'
import type { ObjectMember } from './object-members.js'
import {
  isBinaryName,
  isPrimitiveName,
  isUploadFileOrDtoName,
} from './primitives.js'
import {
  combine,
  createArray,
  createDictionary,
  createEnum,
  createEnumOfType,
  createGenericObject,
  createPrimitive,
  createTuple,
} from './schemas.js'
import type { Schema, TupleElement } from './schemas.js'
import type { SchemaReferences } from './schema-references.js'
import { NO_TYPE_ARGUMENTS } from './type-arguments.js'
import type {
  ClassInstance,
  DeclaredInstance,
  TypeArgument,
  TypeArgumentReader,
  TypeArguments,
} from './type-arguments.js'
import type { ScopedType, TypeComparer } from './type-comparer.js'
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

/** How many times a generic type may contain itself with bigger arguments. */
const MAX_NESTED_INSTANCES = 3

/**
 * The same for a class of a package, which may have many others that grow too,
 * and nobody needs them. It is not 1 because a class may give another one bigger
 * arguments that are always the same, and that ends by itself.
 */
const MAX_NESTED_OF_PACKAGE = 2

const INDEX_KEYS = ts.TypeFlags.String | ts.TypeFlags.Number

/** The place of a type inside the schema that is being built. */
interface TypeScope {
  /** What the type parameters of the class mean. */
  readonly typeArguments: TypeArguments
  /** The class that declares the property. */
  readonly owner: ClassInstance
  /** The class whose schema has the property, which may be a subclass. */
  readonly building: ts.ClassDeclaration
  /** The classes that contain this type, from the one the schema is for. */
  readonly classes: readonly DeclaredInstance[]
  /**
   * How many of `classes` are outside this schema. They are only there to know
   * when a class that grows has to stop.
   */
  readonly outside: number
  /** The interfaces and other objects that contain this type. */
  readonly objects: readonly ScopedType[]
  /** The type aliases that contain this type. */
  readonly aliases: ts.Symbol[]
  /**
   * The unions, arrays and tuples that contain this type, unless there is an
   * object or a class between them, which already have their own limits.
   */
  readonly instances: readonly ScopedType[]
  /** The same one for every class inside the schema. */
  readonly direction: Direction | undefined
  /** The same ones for every class inside the schema. */
  readonly references: SchemaReferences
  /** Whether a class is a reference, although it is not inside itself. */
  readonly isReferred: (instance: DeclaredInstance) => boolean
  /** Tells the user about a schema that is not complete. */
  readonly warn: (message: string) => void
  /** Called if a generic class that grows stops here, which depends on the place. */
  readonly onStop: () => void
  /** Shared by the whole schema. */
  readonly expanded: { count: number }
}

/** Builds the schema of a class, or a reference if it contains itself. */
type ClassDescriber = (
  declaration: ts.ClassDeclaration,
  typeArguments: TypeArguments,
  scope: TypeScope
) => Schema

/** Any object, inside this many arrays. */
const createUnknown = (levels: number): Schema =>
  levels > 0 ? createArray([createUnknown(levels - 1)]) : createGenericObject()

const includesNull = (type: ts.Type): boolean =>
  type.isUnionType() &&
  type.getTypes().some(({ flags }) => flags & ts.TypeFlags.Null)

const hasNull = (alternatives: readonly Schema[]): boolean =>
  alternatives.some(({ type }) => type === 'null')

/** The code of a type at the place that a scope describes. */
const scopeCode = (
  node: ts.TypeNode,
  { typeArguments }: TypeScope
): ScopedCode => ({ node, typeArguments })

/** The code of a part of a type. */
const getPart = (
  code: ScopedCode | undefined,
  node: ts.TypeNode | undefined
): ScopedCode | undefined => code && node && { ...code, node }

/** The code of an object and, if it is a `Record`, the one of its values. */
interface ObjectCode {
  readonly object: ScopedCode | undefined
  readonly values: ScopedCode | undefined
}

/** How the type of a member of an interface or an inline object is written. */
const getMemberType = (node: ts.Node | undefined): ts.TypeNode | undefined =>
  node &&
  (ts.isPropertySignatureDeclaration(node) ||
    ts.isIndexSignatureDeclaration(node))
    ? node.type
    : undefined

/**
 * What the types made by the same generic type have in common: the alias or, if
 * the type does not have it, being an array or a tuple.
 */
const getGenericType = (type: ts.Type): ts.Symbol | ts.Type | undefined =>
  type.getAliasSymbol() ??
  (type.isTypeReference() ? type.getTarget() : undefined)

/**
 * The classes of packages at the end of a list. The ones before a class of the
 * project do not make them grow: it is the project that writes their arguments.
 */
const getLastOfPackage = (
  classes: readonly ClassInstance[]
): readonly ClassInstance[] =>
  classes.slice(
    classes.findLastIndex(({ declaration }) => ts.isProjectClass(declaration)) +
      1
  )

/**
 * Counts one more object of a schema, and returns whether it still fits.
 * @param kind What there are too many of, for the warning.
 */
function countObject(
  { building, expanded, warn }: TypeScope,
  kind: string
): boolean {
  if (expanded.count > MAX_EXPANDED_OBJECTS) return false
  expanded.count++
  if (expanded.count <= MAX_EXPANDED_OBJECTS) return true
  warn(
    `[ts-class-to-openapi] ${building.name?.text ?? 'default'}: it has ` +
      `more than ${MAX_EXPANDED_OBJECTS} nested ${kind}, so the rest have no ` +
      'properties'
  )
  return false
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
class TypeSchemas {
  /** Types that `fromGenericProperty` does not describe, which are most. */
  private readonly ordinaryTypes = new Set<ts.TypeNode>()

  constructor(
    private readonly checker: ts.CachedChecker,
    private readonly enums: EnumReader,
    private readonly aliases: AliasReader,
    private readonly typeArguments: TypeArgumentReader,
    private readonly comparer: TypeComparer,
    private readonly describeClass: ClassDescriber
  ) {}

  /** Describes the type of a property of a class. */
  describe({ node, type, checkedType }: TypeSource, scope: TypeScope): Schema {
    if (!type) {
      return combine(
        this.fromType(
          checkedType ?? this.checker.getTypeAtLocation(node),
          scope
        )
      )
    }
    if (!this.ordinaryTypes.has(type)) {
      const schemas = this.fromGenericProperty(type, scope)
      if (schemas) return combine(schemas)
      // In a generic class it depends on what its type parameters mean
      if (!scope.owner.declaration.typeParameters) this.ordinaryTypes.add(type)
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
      ? [this.fromInstance(type, declaration, scope)]
      : this.fromType(type, scope)
  }

  /**
   * Describes the properties that are only a generic type that the project does
   * not declare, a type parameter that means one, or an array of them:
   * `Promise<User>`, `Partial<User>[]`.
   *
   * Clients depend on what they return, although it is not what the type says,
   * like the schema of `User` for `Promise<User>`. It only applies to these exact
   * types. The same ones next to `null`, or inside any other type, mean what they
   * say.
   */
  private fromGenericProperty(
    node: ts.TypeNode,
    scope: TypeScope
  ): Schema[] | undefined {
    if (ts.isArrayTypeNode(node)) {
      return this.fromGenericItems(node.elementType, scope)
    }
    const element = getArrayElement(node)
    if (!element) return this.fromGenericType(node, scope)
    if (!ts.isTypeReferenceNode(node) || getReferenceName(node) !== 'Array') {
      return undefined
    }
    // `Array<Loaded<User>>` has never been the same as `Loaded<User>[]`. It looks
    // at the class `Loaded`, and `Array<Partial<User>>`, without one, is any
    // object.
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
    scope: TypeScope
  ): Schema[] | undefined {
    const items = this.fromGenericType(element, scope)
    return items && [createArray(items)]
  }

  /** Describes such a type, or nothing if it is any other one. */
  private fromGenericType(
    node: ts.TypeNode,
    scope: TypeScope
  ): Schema[] | undefined {
    const parameter = this.findParameter(node)
    if (parameter) {
      const argument = scope.typeArguments.get(parameter)
      return argument?.unknownLevels === undefined
        ? this.fromLibraryPrimitive(argument)
        : [createUnknown(argument.unknownLevels)]
    }

    const argument = this.findClassArgument(node)
    if (!argument) return this.fromGenericClass(node, scope)
    const schemas = this.fromGenericClass(argument.node, scope) ?? [
      this.fromInstance(
        this.checker.getTypeAtLocation(argument.node),
        argument.declaration,
        scope,
        scopeCode(argument.node, scope)
      ),
    ]
    return includesNull(this.checker.getTypeAtLocation(node))
      ? [...schemas, { type: 'null' }]
      : this.keepNull(schemas, scopeCode(node, scope))
  }

  /**
   * A type argument that is a primitive, although its code is a generic alias of
   * a library, which is any object at every other place: `Prop<User, 'id'>`.
   */
  private fromLibraryPrimitive(
    argument: TypeArgument | undefined
  ): Schema[] | undefined {
    if (!argument || !('node' in argument.meaning)) return undefined
    const { node } = argument.meaning
    const parameter = this.findParameter(node)
    if (parameter) {
      return this.fromLibraryPrimitive(argument.typeArguments.get(parameter))
    }
    if (!ts.isTypeReferenceNode(node) || !node.typeArguments) return undefined
    const name = this.checker.typeToString(this.checker.getTypeAtLocation(node))
    if (!isPrimitiveName(name)) return undefined
    const symbol = this.aliases.resolveName(node)
    return symbol && ts.isExternal(symbol) ? [createPrimitive(name)] : undefined
  }

  /**
   * A generic class that the project does not declare. Its properties that are
   * only `T` are any object.
   */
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
      return schemas
        ? this.keepNull(schemas, scopeCode(inner, scope))
        : undefined
    }
    // The names of the primitives do not need the checker
    const mayBeClass = ts.isTypeReferenceNode(inner)
      ? !isPrimitiveName(getReferenceName(inner))
      : inner.kind === ts.SyntaxKind.ImportType ||
        inner.kind === ts.SyntaxKind.IntersectionType
    if (!mayBeClass) return undefined

    const type = this.checker.getTypeAtLocation(inner)
    const declaration = ts.findClassDeclaration(type.getSymbol())
    if (!declaration?.typeParameters || ts.isProjectClass(declaration)) {
      return undefined
    }
    const code = scopeCode(inner, scope)
    const typeArguments = new Map(
      [...this.readTypeArguments(type, declaration, scope, code)].map(
        ([name, argument]) => [name, { ...argument, unknownLevels: 0 }]
      )
    )
    return this.keepNull(
      [this.fromClass(declaration, typeArguments, scope)],
      code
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

  /** Whether a type is `any` or `unknown`, or a parameter that means it. */
  private isUnknown(
    node: ts.TypeNode,
    { typeArguments }: Pick<TypeScope, 'typeArguments'>
  ): boolean {
    if (isAnyOrUnknown(node)) return true
    const parameter =
      typeArguments.size > 0 ? this.findParameter(node) : undefined
    const argument = parameter && typeArguments.get(parameter)
    if (!argument) return false
    const { meaning } = argument
    return 'node' in meaning
      ? this.isUnknown(meaning.node, argument)
      : !!(meaning.type.flags & ts.TypeFlags.AnyOrUnknown)
  }

  /** The class of the first type argument: `User` in `Promise<User>`. */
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
        (ts.TypeFlags.Any | ts.TypeFlags.EnumLike) ||
      this.aliases.isProjectGeneric(node)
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
      : this.keepNull(this.fromName(node, scope), scopeCode(node, scope))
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
    const symbol = isBinaryName(name) && type.getSymbol()
    if (symbol && ts.isExternal(symbol)) return [createPrimitive(name)]
    if (
      typeArguments
        ? isUploadFile(typeArguments[0]) && !this.aliases.isProjectGeneric(node)
        : isPrimitiveName(name)
    ) {
      return includesNull(type)
        ? this.fromType(type, scope)
        : [createPrimitive(this.checker.typeToString(type))]
    }
    if (type.flags & ts.TypeFlags.Any) return [createGenericObject()]

    const declaration = ts.findClassDeclaration(type.getSymbol())
    return declaration
      ? [this.fromInstance(type, declaration, scope, scopeCode(node, scope))]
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

  /** Adds the `null` of the code if the checker does not have it. */
  private keepNull(schemas: Schema[], code: ScopedCode): Schema[] {
    return this.checker.strictNullChecks ||
      hasNull(schemas) ||
      !this.aliases.readCode(code).isNullable
      ? schemas
      : [...schemas, { type: 'null' }]
  }

  /** Types that are not a class depend on who declares their name. */
  private fromDeclaration(
    node: ts.TypeReferenceNode,
    type: ts.Type,
    scope: TypeScope
  ): Schema[] {
    const symbol = this.aliases.resolveName(node)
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
      return this.fromType(type, scope, scopeCode(node, scope))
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
        this.isUnknown(value, scope) ||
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

  /** Describes what a type parameter means, or any object if nobody says it. */
  private fromParameter(name: string | undefined, scope: TypeScope): Schema[] {
    const argument = name && scope.typeArguments.get(name)
    if (!argument) return [createGenericObject()]
    const { meaning, typeArguments } = argument
    return 'node' in meaning
      ? this.fromNode(meaning.node, { ...scope, typeArguments })
      : this.fromType(meaning.type, { ...scope, typeArguments })
  }

  /** Describes a type that is an instance of a class. */
  private fromInstance(
    type: ts.Type,
    declaration: ts.ClassDeclaration,
    scope: TypeScope,
    code?: ScopedCode
  ): Schema {
    const typeArguments = this.readTypeArguments(type, declaration, scope, code)
    return this.fromClass(declaration, typeArguments, scope)
  }

  /** Describes an instance of a class, or refers to the one that contains it. */
  private fromClass(
    declaration: ts.ClassDeclaration,
    typeArguments: TypeArguments,
    scope: TypeScope
  ): Schema {
    return this.isTooDeep({ declaration, typeArguments }, scope)
      ? createGenericObject()
      : this.describeClass(declaration, typeArguments, scope)
  }

  /**
   * Whether a class is inside itself with other type arguments, and it is not
   * worth describing it again.
   */
  private isTooDeep(instance: DeclaredInstance, scope: TypeScope): boolean {
    const { classes, outside, owner, isReferred, onStop } = scope
    // The class that has the property is not one of them if it is a parent
    const isOwnerThere = classes.at(-1)?.declaration === owner.declaration
    const containers = isOwnerThere ? classes : [...classes, owner]
    const isSameClass = ({ declaration }: ClassInstance): boolean =>
      declaration === instance.declaration
    if (!containers.some(isSameClass)) return false

    const isProject = ts.isProjectClass(instance.declaration)
    const growing = isProject ? containers : getLastOfPackage(containers)
    const growth =
      this.comparer.findRepeated(instance, classes) === -1
        ? this.comparer.countGrowth(instance, growing.filter(isSameClass))
        : 0
    if (
      growth >= (isProject ? MAX_NESTED_INSTANCES : MAX_NESTED_OF_PACKAGE) ||
      // Several classes inside each other grow without a practical limit
      (growth > 0 && !countObject(scope, 'generic classes'))
    ) {
      onStop()
      return true
    }
    // A class of a package is only described inside itself as a reference
    return (
      !isProject &&
      containers.slice(outside).some(isSameClass) &&
      !isReferred(instance)
    )
  }

  /**
   * Describes what the checker knows about a type.
   * @param code The code that the type comes from, if there is any.
   */
  private fromType(
    type: ts.Type,
    scope: TypeScope,
    code?: ScopedCode
  ): Schema[] {
    const isSimple = !type.isUnionType() && !type.isObjectType()
    if (!code || (this.checker.strictNullChecks && isSimple)) {
      return this.fromCheckedType(type, scope)
    }
    const written = this.aliases.readCode(code)
    return this.keepNull(this.fromCheckedType(type, scope, written), code)
  }

  /** The same, without the `null` that only the code has. */
  private fromCheckedType(
    type: ts.Type,
    scope: TypeScope,
    written?: AliasedCode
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
      const inside = this.enterInstance(type, scope)
      if (!inside) return [createGenericObject()]
      const parts = type.getTypes()
      // The order only counts if any of them is an object
      const code = parts.every(({ flags }) => flags & TypeFlags.Primitive)
        ? undefined
        : (written?.code ?? written?.first)
      const first = code && this.findPart(parts, scope, code)
      // `boolean` is not one of the parts, but `true` and `false`
      const keyword = code && KEYWORD_TYPE_NAMES.get(code.node.kind)
      return [
        ...(keyword ? [createPrimitive(keyword)] : []),
        ...(first ? this.fromType(first, inside, code) : []),
        ...parts
          .filter(part => part !== first)
          .flatMap(part =>
            this.fromType(this.findPrimitivePart(part) ?? part, inside)
          ),
      ]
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
      ? [this.fromObject(type, scope, written?.code)]
      : [createGenericObject()]
  }

  /**
   * The part of a union that some code means. The checker does not keep the
   * order, so this is how to know which one is written first.
   */
  private findPart(
    parts: readonly ts.Type[],
    { typeArguments }: TypeScope,
    code: ScopedCode
  ): ts.Type | undefined {
    const written: ScopedType = {
      type: this.checker.getTypeAtLocation(code.node),
      typeArguments: code.typeArguments ?? typeArguments,
    }
    return parts.find(type =>
      this.comparer.isSame({ type, typeArguments }, written)
    )
  }

  /**
   * The scope of the parts of a union, an array or a tuple. There is none if an
   * alias has made it inside itself, like `type Deep<T> = T | Deep<T>[]`, or if
   * it grows without an end, like `type Grow<T> = T | Grow<T[]>[]`.
   */
  private enterInstance(
    type: ts.Type,
    scope: TypeScope
  ): TypeScope | undefined {
    const { instances, typeArguments } = scope
    const instance: ScopedType = { type, typeArguments }
    const inside = { ...scope, instances: [...instances, instance] }
    if (instances.length === 0) return inside

    // A union directly inside another may be the same one, like `Maybe<T>` if `T`
    // is `string | null`. It is not inside itself, and it always ends.
    const last = instances.findLastIndex(({ type }) => !type.isUnionType())
    const containing = instances.slice(0, last + 1)
    if (containing.some(other => this.comparer.isSame(other, instance))) {
      return undefined
    }

    const generic = getGenericType(type)
    const containers = instances.filter(
      other => generic && getGenericType(other.type) === generic
    )
    const growth = this.comparer.countGrowth(instance, containers)
    return growth < MAX_NESTED_INSTANCES &&
      (growth === 0 || countObject(scope, 'generic types'))
      ? inside
      : undefined
  }

  /** Describes any type that is not a primitive, a literal or a union. */
  private fromObject(
    type: ts.ObjectType,
    scope: TypeScope,
    code?: ScopedCode
  ): Schema {
    if (type.isTupleType()) {
      const inside = this.enterInstance(type, scope)
      return inside ? this.fromTuple(type, inside, code) : createGenericObject()
    }

    const symbol = type.getSymbol()
    if (!symbol) return createGenericObject()
    const isExternal = ts.isExternal(symbol)

    if (
      isExternal &&
      type.isTypeReference() &&
      (symbol.name === 'Array' || symbol.name === 'ReadonlyArray')
    ) {
      const inside = this.enterInstance(type, scope)
      if (!inside) return createGenericObject()
      const [element] = this.checker.getTypeArguments(type)
      return createArray(
        element
          ? this.fromType(
              element,
              inside,
              getPart(code, code && getArrayElement(code.node))
            )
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
        ? this.fromInstance(type, declaration, scope, code)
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
  private readTypeArguments(
    type: ts.Type,
    declaration: ts.ClassDeclaration,
    { typeArguments }: TypeScope,
    code?: ScopedCode
  ): TypeArguments {
    const { typeParameters } = declaration
    if (!typeParameters) return NO_TYPE_ARGUMENTS
    // The type has neither the `null` that is written in them nor the order of
    // their unions
    const isIncomplete =
      !this.checker.strictNullChecks ||
      (type.isTypeReference() &&
        this.checker.getTypeArguments(type).some(part => part.isUnionType()))
    const written =
      code && isIncomplete
        ? this.readWrittenArguments(code, declaration)
        : undefined
    return (
      written ??
      this.typeArguments.readInstance(
        typeParameters.map(({ name }) => name.text),
        type,
        code && ts.isTypeReferenceNode(code.node)
          ? code.node.typeArguments
          : undefined,
        typeArguments
      )
    )
  }

  /**
   * The type arguments that the code gives to a class or an interface, below the
   * aliases of the project: `User | null` for `type MaybePage<T> = Page<T | null>`.
   */
  private readWrittenArguments(
    code: ScopedCode,
    declaration: ts.ClassDeclaration | ts.InterfaceDeclaration
  ): TypeArguments | undefined {
    const { node, typeArguments } = this.aliases.readCode(code).code ?? {}
    if (!node || !typeArguments || !ts.isTypeReferenceNode(node)) {
      return undefined
    }
    const symbol = this.aliases.resolveName(node)
    return symbol?.declarations.some(other => other.resolve() === declaration)
      ? this.typeArguments.complete(
          declaration,
          (node.typeArguments ?? []).map(node => ({
            meaning: { node },
            typeArguments,
          }))
        )
      : undefined
  }

  /** Describes a tuple whose elements only the checker knows. */
  private fromTuple(
    type: ts.TupleTypeReference,
    scope: TypeScope,
    code?: ScopedCode
  ): Schema {
    const { elementFlags } = type.getTarget()
    const types = this.checker.getTypeArguments(type)
    const nodes =
      code && ts.isTupleTypeNode(code.node) ? code.node.elements : undefined
    return createTuple(
      elementFlags.map((flags, index) => {
        const isRest = !!(flags & ts.ElementFlags.Variable)
        const node = nodes?.[index]
        return {
          alternatives: this.fromType(
            types[index]!,
            scope,
            getPart(
              code,
              node && isRest
                ? getArrayElement(getWrappedType(node) ?? node)
                : node
            )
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
    code?: ScopedCode
  ): Schema {
    const { objects, expanded, typeArguments } = scope
    const object: ScopedType = { type, typeArguments }
    const instances = objects.filter(other => other.type.getSymbol() === symbol)
    if (
      expanded.count > MAX_EXPANDED_OBJECTS ||
      instances.some(other => this.comparer.isSame(other, object)) ||
      (instances.length >= MAX_NESTED_INSTANCES &&
        this.comparer.countGrowth(object, instances) >= MAX_NESTED_INSTANCES)
    ) {
      return createGenericObject()
    }

    const { properties, indexInfos, isCallable } = this.checker.getMembers(type)
    if (isCallable) return createGenericObject()

    const { members, hasExternal } = findVisibleMembers(properties)

    // `[key: string]: T`. The keys of a JSON object are always strings.
    const index = indexInfos.find(({ keyType }) => keyType.flags & INDEX_KEYS)
    if (members.length === 0 && !index) return createGenericObject()

    if (!countObject(scope, 'objects that are not a class')) {
      return createGenericObject()
    }
    return this.describeMembers(
      members,
      index,
      // Private properties and the ones of a package are not described
      hasExternal || (!index && indexInfos.length > 0),
      { ...scope, objects: [...objects, object], instances: [] },
      {
        object: code,
        // `Record<string, T>` has no properties with their own code
        values:
          code &&
          ts.isTypeReferenceNode(code.node) &&
          this.checker.isRecord(type)
            ? getPart(code, code.node.typeArguments?.[1])
            : undefined,
      }
    )
  }

  /** @param hasOthers Whether it has more properties than these ones. */
  private describeMembers(
    members: readonly ObjectMember[],
    index: ts.IndexInfo | undefined,
    hasOthers: boolean,
    scope: TypeScope,
    code: ObjectCode
  ): Schema {
    const schemas = this.describeMemberTypes(members, scope, code)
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
      schema.additionalProperties = this.fromIndex(index, scope, code)
    } else if (hasOthers) {
      schema.additionalProperties = true
    }
    return schema
  }

  /** Describes the type of each member, after asking for all of them at once. */
  private describeMemberTypes(
    members: readonly ObjectMember[],
    scope: TypeScope,
    { object, values }: ObjectCode
  ): Schema[] {
    // The code of a property does not say what its type parameters mean, so it
    // is only useful if the object has no type arguments
    const written = members.map(({ symbol, node }) =>
      symbol.checkFlags === 0 ? getMemberType(node) : undefined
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
          ? values
          : this.readMemberCode(node, object)
      return combine(this.fromType(types[nextType++]!, scope, code))
    })
  }

  /** Describes the values of an index signature, or `true` if they are any. */
  private fromIndex(
    index: ts.IndexInfo,
    scope: TypeScope,
    { object, values }: ObjectCode
  ): Schema | true {
    const { valueType } = index
    if (valueType.flags & ts.TypeFlags.AnyOrUnknown) return true

    const declaration = index.declaration?.resolve()
    const type = getMemberType(declaration)
    // It is another type if the object has type arguments
    return combine(
      type && this.checker.getTypeAtLocation(type) === valueType
        ? this.fromNode(type, scope)
        : this.fromType(
            valueType,
            scope,
            values ?? this.readMemberCode(declaration, object)
          )
    )
  }

  /**
   * The code of the type of a member, with the type arguments that the code of
   * the object gives. Nobody knows the ones of a member of another interface,
   * which this one extends.
   */
  private readMemberCode(
    member: ts.Node | undefined,
    object: ScopedCode | undefined
  ): ScopedCode | undefined {
    const node = getMemberType(member)
    if (!member || !node) return undefined
    const { parent } = member
    if (object?.node === parent) return { ...object, node }
    return {
      node,
      typeArguments:
        object && ts.isInterfaceDeclaration(parent)
          ? this.readWrittenArguments(object, parent)
          : undefined,
    }
  }
}

export { TypeSchemas, type TypeScope }
