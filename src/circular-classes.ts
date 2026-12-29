import type * as ts from './compiler/index.js'
import type { InstanceKeys } from './instance-keys.js'
import type { DeclaredInstance } from './type-arguments.js'
import type { Direction } from './types.js'

/** A class, and the ones that its properties mention. */
interface ClassLinks {
  readonly instance: DeclaredInstance
  /** The names of the classes, in the same list. */
  readonly mentioned: readonly string[]
}

/** A class, and the ones that can be reached from it. */
interface ReachedClasses<T extends ClassLinks = ClassLinks> {
  /** By their names. */
  readonly classes: ReadonlyMap<string, T>
  /** Whether no generic class that grows had to stop at some level. */
  readonly isComplete: boolean
}

/**
 * Reads the links of a class and the ones of every class that can be reached
 * from it.
 * @param isFollowed Whether the links of a class are needed as well.
 */
type LinkReader = (
  instance: DeclaredInstance,
  direction: Direction | undefined,
  isFollowed: (instance: DeclaredInstance) => boolean
) => ReachedClasses

/**
 * Knows which classes contain themselves, directly or through others.
 *
 * It does not depend on where a class is, so each one is only looked at the
 * first time, however many classes have it.
 */
class CircularClasses {
  private readonly known = new Map<
    Direction | undefined,
    Map<ts.ClassDeclaration, Map<string, boolean>>
  >()

  constructor(
    private readonly keys: InstanceKeys,
    private readonly readLinks: LinkReader
  ) {}

  isCircular(
    instance: DeclaredInstance,
    direction: Direction | undefined
  ): boolean {
    const known = this.find(instance, direction)
    if (known !== undefined) return known

    // A class that does not contain itself is not part of any circle
    const { classes, isComplete } = this.readLinks(
      instance,
      direction,
      other => this.find(other, direction) !== false
    )
    const circular = findCircularNames(classes)
    for (const [name, { instance: other }] of classes) {
      // A class that grows stops at another level if it is the first one, so its
      // instances have to be looked at one by one. The rest have the same links.
      const isGeneric = !!other.declaration.typeParameters
      if (isComplete || !isGeneric || other === instance) {
        this.remember(other, direction, circular.has(name))
      }
    }
    return this.find(instance, direction) ?? false
  }

  private remember(
    instance: DeclaredInstance,
    direction: Direction | undefined,
    isCircular: boolean
  ): void {
    const { declaration } = instance
    const byClass = this.known.get(direction) ?? new Map()
    const byKey = byClass.get(declaration) ?? new Map()
    byKey.set(this.keys.getKey(instance), isCircular)
    byClass.set(declaration, byKey)
    this.known.set(direction, byClass)
  }

  private find(
    instance: DeclaredInstance,
    direction: Direction | undefined
  ): boolean | undefined {
    return this.known
      .get(direction)
      ?.get(instance.declaration)
      ?.get(this.keys.getKey(instance))
  }
}

/** The names that lead back to themselves. */
function findCircularNames(
  links: ReadonlyMap<string, ClassLinks>
): Set<string> {
  const isCircular = (name: string): boolean => {
    // It grows while there are more names to follow. Not recursive, because a
    // chain may have thousands of them.
    const reached = new Set(links.get(name)?.mentioned)
    for (const other of reached) {
      if (other === name) return true
      for (const next of links.get(other)?.mentioned ?? []) reached.add(next)
    }
    return false
  }
  return new Set([...links.keys()].filter(isCircular))
}

export { CircularClasses, type ClassLinks, type ReachedClasses }
