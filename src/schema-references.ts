import * as ts from './compiler/index.js'
import type { AliasReader, ScopedCode } from './alias-reader.js'
import type { InstanceNames } from './instance-names.js'
import type { ClassInstance, DeclaredInstance } from './type-arguments.js'
import type { TypeComparer } from './type-comparer.js'
import { getArrayElement } from './type-nodes.js'

/** A class that other schemas refer to by its name. */
interface ReferencedClass {
  readonly name: string
  /** The class itself, after the ones that contain it. */
  readonly classes: readonly DeclaredInstance[]
}

/** How many types inside each other may change a schema by how they are written. */
const MAX_CODE_LEVELS = 6

/**
 * The names of the classes that the references of one schema use. Each class has
 * a different one, and the same class always has the same.
 */
class SchemaReferences {
  private readonly byName = new Map<string, ReferencedClass>()

  private readonly keys = new WeakMap<ClassInstance, string>()

  /** @param main The class that the schema is for, which keeps its own name. */
  constructor(
    main: DeclaredInstance,
    private readonly checker: ts.CachedChecker,
    private readonly comparer: TypeComparer,
    private readonly aliases: AliasReader,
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
        this.getKey(other) === this.getKey(instance)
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

  /** A text that is equal for the same class if it also has the same schema. */
  private getKey(instance: ClassInstance): string {
    let key = this.keys.get(instance)
    if (key === undefined) {
      key = this.createKey(instance)
      this.keys.set(instance, key)
    }
    return key
  }

  private createKey(instance: ClassInstance): string {
    const written = [...instance.typeArguments.values()].map(
      ({ meaning, typeArguments }) =>
        'node' in meaning
          ? this.readUnions({ node: meaning.node, typeArguments }, 0)
          : ''
    )
    return JSON.stringify([this.comparer.getInstanceKey(instance), ...written])
  }

  /**
   * What the schema takes from the code of a type and the checker does not tell:
   * which type of a union is the first one, and `null` without
   * `strictNullChecks`.
   */
  private readUnions(code: ScopedCode, level: number): string {
    if (level >= MAX_CODE_LEVELS) return ''
    const { code: single, first, isNullable } = this.aliases.readCode(code)
    const { node, typeArguments } = single ?? first ?? {}
    const prefix = isNullable ? 'null' : ''
    if (!node) return prefix

    const element = getArrayElement(node)
    const parts = element
      ? [element]
      : ts.isTypeReferenceNode(node)
        ? (node.typeArguments ?? [])
        : []
    const inside = parts.map(part =>
      this.readUnions({ node: part, typeArguments }, level + 1)
    )
    const start = single ? '' : `${this.checker.getTypeAtLocation(node).id}:`
    const text = inside.some(part => part !== '') ? `<${inside.join()}>` : ''
    return `${prefix}${start}${text}`
  }
}

export { SchemaReferences }
