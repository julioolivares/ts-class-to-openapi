import * as ts from './compiler/index.js'
import type {
  ClassInstance,
  TypeArgument,
  TypeArguments,
} from './type-arguments.js'
import { findMentionedNames } from './type-nodes.js'

/** A type, and what the type parameters that it mentions mean. */
interface ScopedType {
  readonly type: ts.Type
  readonly typeArguments: TypeArguments
}

interface Shape {
  /** Equal for the types that mean the same. */
  readonly key: string
  /** How many types are inside each other, down to the `unknown` ones. */
  readonly depth: number
  /** The keys of the parts that may have any depth inside. */
  readonly unknown: readonly string[]
  /** Of a union or an intersection, which have no order and no repeated parts. */
  readonly combined?: {
    readonly operator: 'or' | 'and'
    readonly parts: readonly Shape[]
  }
}

/**
 * How many types a shape looks at. The ones of an alias that contains itself with
 * other type arguments never end.
 */
const MAX_SHAPE_TYPES = 200

/** What is known while the shape of a type is being built. */
interface ShapeProgress {
  /** The types that contain the current one: an alias may have itself. */
  readonly containers: readonly ScopedType[]
  /** Shared by the whole shape. */
  readonly visited: { count: number }
}

const startShape = (): ShapeProgress => ({
  containers: [],
  visited: { count: 0 },
})

/** Types that never have a type parameter inside. */
const SIMPLE_TYPES =
  ts.TypeFlags.AnyOrUnknown |
  ts.TypeFlags.Primitive |
  ts.TypeFlags.EnumLike |
  ts.TypeFlags.NonPrimitive |
  ts.TypeFlags.Never

const joinKeys = (shapes: readonly Shape[]): string =>
  shapes.map(({ key }) => key).join()

/** @param levels How many ones a type adds to the parts that it has. */
const measureDepth = (
  parts: readonly Shape[],
  levels: number
): Pick<Shape, 'depth' | 'unknown'> => ({
  depth: Math.max(0, ...parts.map(({ depth }) => depth + levels)),
  unknown: [...new Set(parts.flatMap(({ unknown }) => unknown))].sort(),
})

/** `A | (B | A)` is the same as `B | A`, and `A | A` as `A`. */
function combineShapes(
  operator: 'or' | 'and',
  shapes: readonly Shape[]
): Shape {
  const flat = shapes.flatMap(shape =>
    shape.combined?.operator === operator ? shape.combined.parts : shape
  )
  const byKey = new Map(flat.map(shape => [shape.key, shape]))
  const parts = [...byKey.keys()].sort().map(key => byKey.get(key)!)
  if (parts.length === 1) return parts[0]!
  // The ones of the other operator inside may grow as any other type
  const depths = parts.map(({ depth, combined }) => depth + (combined ? 1 : 0))
  return {
    ...measureDepth(parts, 0),
    key: `${operator}(${joinKeys(parts)})`,
    depth: Math.max(0, ...depths),
    combined: { operator, parts },
  }
}

/**
 * Compares types that mention type parameters, which the checker describes
 * without knowing what they mean: `T[]` is `User[]` only if `T` is `User`.
 */
class TypeComparer {
  /** The ones of the types that contain others, which are compared many times. */
  private readonly shapes = new WeakMap<ScopedType | ClassInstance, Shape>()

  /** A number for each scope, for the types that are not looked at. */
  private readonly scopeIds = new WeakMap<TypeArguments, number>()

  private nextScopeId = 0

  constructor(private readonly checker: ts.CachedChecker) {}

  /**
   * Whether two types mean the same, like `Pair<A, B>` and `Pair<B, A>` if both
   * parameters are `User`.
   */
  isSame(one: ScopedType, other: ScopedType): boolean {
    return (
      (one.type === other.type && one.typeArguments === other.typeArguments) ||
      this.getShape(one).key === this.getShape(other).key
    )
  }

  /**
   * The position of the class that an instance would describe again, or -1. A
   * class without type arguments does not have the schema of its instances.
   * @param classes The ones that contain it.
   */
  findRepeated(
    instance: ClassInstance,
    classes: readonly ClassInstance[]
  ): number {
    return classes.findIndex(
      other =>
        other.declaration === instance.declaration &&
        // The ones of a package are only told apart by their name
        (!ts.isProjectClass(other.declaration) ||
          this.getInstanceKey(other) === this.getInstanceKey(instance))
    )
  }

  /**
   * How many times a generic type has grown, like the `Grow<T[]>` that is inside
   * a `Grow<T>`. The ones that do not grow always end by themselves.
   * @param containers The ones of the same generic type that contain it.
   */
  countGrowth(
    type: ScopedType | ClassInstance,
    containers: readonly (ScopedType | ClassInstance)[]
  ): number {
    const { depth, unknown } = this.getShape(type)
    const shapes = containers.map(container => this.getShape(container))
    // The depths only say something about the types with the same unknown parts
    const comparable = shapes.filter(
      other => other.unknown.join() === unknown.join()
    )
    const smaller = comparable.filter(other => other.depth < depth)
    return (
      new Set(smaller.map(other => other.depth)).size +
      (shapes.length - comparable.length)
    )
  }

  /** A text that is equal for the same type arguments of a class. */
  getInstanceKey(instance: ClassInstance): string {
    return this.getShape(instance).key
  }

  /** A text that is equal for the type arguments that mean the same. */
  getKey(argument: TypeArgument): string {
    return this.getArgumentShape(argument, startShape()).key
  }

  private getShape(type: ScopedType | ClassInstance): Shape {
    let shape = this.shapes.get(type)
    if (!shape) {
      shape =
        'type' in type
          ? this.getTypeShape(type.type, type.typeArguments, startShape())
          : this.getInstanceShape(type)
      this.shapes.set(type, shape)
    }
    return shape
  }

  private getScopeId(typeArguments: TypeArguments): number {
    const id = this.scopeIds.get(typeArguments) ?? this.nextScopeId++
    this.scopeIds.set(typeArguments, id)
    return id
  }

  private getInstanceShape({
    declaration,
    typeArguments,
  }: ClassInstance): Shape {
    const parts = (declaration.typeParameters ?? []).map(({ name }) =>
      this.getParameterShape(name.text, typeArguments, startShape())
    )
    return { key: joinKeys(parts), ...measureDepth(parts, 0) }
  }

  private getParameterShape(
    name: string,
    typeArguments: TypeArguments,
    progress: ShapeProgress
  ): Shape {
    const argument = typeArguments.get(name)
    return argument
      ? this.getArgumentShape(argument, progress)
      : { key: name, depth: 0, unknown: [] }
  }

  private getArgumentShape(
    { meaning, typeArguments }: TypeArgument,
    progress: ShapeProgress
  ): Shape {
    const type =
      'node' in meaning
        ? this.checker.getTypeAtLocation(meaning.node)
        : meaning.type
    return this.getTypeShape(type, typeArguments, progress)
  }

  private getTypeShape(
    type: ts.Type,
    typeArguments: TypeArguments,
    progress: ShapeProgress
  ): Shape {
    const { containers, visited } = progress
    const { flags, id } = type
    const simple: Shape = { key: `${id}`, depth: 0, unknown: [] }
    if (flags & SIMPLE_TYPES) return simple
    if (flags & ts.TypeFlags.TypeParameter) {
      const name = type.getSymbol()?.name
      return name
        ? this.getParameterShape(name, typeArguments, progress)
        : simple
    }
    if (
      containers.some(
        other => other.type === type && other.typeArguments === typeArguments
      )
    ) {
      return simple
    }
    if (visited.count >= MAX_SHAPE_TYPES) {
      const key = `${id}@${this.getScopeId(typeArguments)}`
      return { key, depth: 0, unknown: [key] }
    }
    visited.count++

    const inside: ShapeProgress = {
      containers: [...containers, { type, typeArguments }],
      visited,
    }
    const getParts = (types: readonly ts.Type[]): Shape[] =>
      types.map(part => this.getTypeShape(part, typeArguments, inside))
    if (type.isUnionType() || type.isIntersectionType()) {
      return combineShapes(
        type.isUnionType() ? 'or' : 'and',
        getParts(type.getTypes())
      )
    }
    if (type.isTypeReference()) {
      const parts = getParts(this.checker.getTypeArguments(type))
      return parts.length === 0
        ? simple
        : {
            key: `${type.getTarget().id}<${joinKeys(parts)}>`,
            ...measureDepth(parts, 1),
          }
    }
    if (type.isClassOrInterface()) return simple

    const parts = getParts(type.getAliasTypeArguments())
    if (parts.length > 0) {
      return { key: `${id}<${joinKeys(parts)}>`, ...measureDepth(parts, 1) }
    }
    const names = findParametersInside(type, [...typeArguments.keys()])
    const scope = (names ?? [...typeArguments.keys()]).map(name =>
      this.getParameterShape(name, typeArguments, inside)
    )
    const key = `${id}{${joinKeys(scope)}}`
    return names
      ? { key, ...measureDepth(scope, 1) }
      : { key, depth: 0, unknown: [key] }
  }
}

/**
 * The type parameters that an inline object mentions, or nothing if it is not
 * possible to know: the ones of other types are replaced by the checker.
 */
function findParametersInside(
  type: ts.Type,
  names: readonly string[]
): string[] | undefined {
  if (!type.isObjectType() || type.objectFlags & ts.ObjectFlags.Instantiated) {
    return undefined
  }
  const code = type.getSymbol()?.declarations[0]?.resolve()
  if (!code) return undefined
  const mentioned = new Set(findMentionedNames(code))
  return names.filter(name => mentioned.has(name))
}

export { TypeComparer, type ScopedType }
