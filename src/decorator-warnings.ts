import type * as ts from './compiler/index.js'
import type { Decorated, DecoratorInfo } from './types.js'

/**
 * Says in the console what a decorator has that cannot be part of a schema, only
 * once for each decorator.
 */
class DecoratorWarnings {
  private readonly warned = new Set<ts.Node>()

  /** @param keywords The ones of the schema that depend on the value. */
  warnUnreadableValue(
    place: Decorated,
    decorator: DecoratorInfo,
    keywords: readonly string[]
  ): void {
    const names = keywords.map(keyword => `"${keyword}"`).join(' and ')
    this.warnOnce(
      place,
      decorator,
      'has a value that is not a constant that can be read from the source, ' +
        `so ${names} is omitted`
    )
  }

  warnUnreadableOptions(
    place: Decorated,
    decorator: DecoratorInfo,
    options: readonly string[]
  ): void {
    const names = options.map(option => `"${option}"`).join(', ')
    this.warnOnce(
      place,
      decorator,
      'has options that are not constants that can be read from the source, ' +
        `so these are ignored: ${names}`
    )
  }

  /** @param flags Without them, they are there but nobody knows which ones. */
  warnUnsupportedFlags(
    place: Decorated,
    decorator: DecoratorInfo,
    flags: string | undefined
  ): void {
    this.warnOnce(
      place,
      decorator,
      flags === undefined
        ? 'has flags that cannot be read from the source, so "pattern" is ' +
            'omitted'
        : `has the flag "${flags}", which JSON Schema does not support, so ` +
            '"pattern" is omitted'
    )
  }

  private warnOnce(
    { owner, name }: Decorated,
    decorator: DecoratorInfo,
    problem: string
  ): void {
    if (this.warned.has(decorator.node)) return
    this.warned.add(decorator.node)
    const className = owner.name?.text ?? 'default'
    const place = name === undefined ? className : `${className}.${name}`
    console.warn(
      `[ts-class-to-openapi] ${place}: @${decorator.name}() ` + problem
    )
  }
}

export { DecoratorWarnings }
