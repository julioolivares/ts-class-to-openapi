import type { InstanceKeys } from './instance-keys.js'
import type { InstanceNames } from './instance-names.js'
import type { DeclaredInstance } from './type-arguments.js'

/** A class that other schemas refer to by its name. */
interface ReferencedClass {
  readonly name: string
  /** The class itself, after the ones that contain it. */
  readonly classes: readonly DeclaredInstance[]
}

/**
 * The names of the classes that the references of one schema use. Each class has
 * a different one, and the same class always has the same.
 */
class SchemaReferences {
  private readonly byName = new Map<string, ReferencedClass>()

  /** @param main The class that the schema is for, which keeps its own name. */
  constructor(
    main: DeclaredInstance,
    private readonly keys: InstanceKeys,
    private readonly names: InstanceNames
  ) {
    const name = main.declaration.name?.text ?? ''
    this.byName.set(name, { name, classes: [main] })
  }

  get(name: string): ReferencedClass | undefined {
    return this.byName.get(name)
  }

  /** The name of a class that something already refers to. */
  findName(instance: DeclaredInstance): string | undefined {
    return [...this.byName.values()].find(({ classes }) => {
      const other = classes.at(-1)!
      return (
        other.declaration === instance.declaration &&
        this.keys.getKey(other) === this.keys.getKey(instance)
      )
    })?.name
  }

  /**
   * The name to refer to a class, which is a new one the first time.
   * @param classes The class itself, after the ones that contain it.
   */
  getName(classes: readonly DeclaredInstance[]): string {
    const instance = classes.at(-1)!
    const known = this.findName(instance)
    if (known) return known

    const base = this.names.getName(instance)
    let name = base
    for (let next = 2; this.byName.has(name); next++) name = `${base}_${next}`
    this.byName.set(name, { name, classes })
    return name
  }
}

export { SchemaReferences }
