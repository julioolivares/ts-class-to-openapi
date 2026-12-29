import * as ts from './compiler/index.js'
import type { AliasReader, ScopedCode } from './alias-reader.js'
import type { ClassInstance } from './type-arguments.js'
import type { TypeComparer } from './type-comparer.js'
import { getArrayElement } from './type-nodes.js'

/** How many types inside each other may change a schema by how they are written. */
const MAX_CODE_LEVELS = 6

/** Tells which instances of a generic class have the same schema. */
class InstanceKeys {
  private readonly keys = new WeakMap<ClassInstance, string>()

  constructor(
    private readonly checker: ts.CachedChecker,
    private readonly comparer: TypeComparer,
    private readonly aliases: AliasReader
  ) {}

  /** A text that is equal for the instances of a class with the same schema. */
  getKey(instance: ClassInstance): string {
    if (instance.typeArguments.size === 0) {
      return this.comparer.getInstanceKey(instance)
    }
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
    const key = this.comparer.getInstanceKey(instance)
    // The same one as a class whose type arguments nobody says
    return written.some(text => text !== '')
      ? JSON.stringify([key, ...written])
      : key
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

export { InstanceKeys }
