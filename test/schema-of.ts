import { transform } from '../src/index.js'

/** The schema of a class as the clients receive it, which is JSON. */
export function schemaOf(
  cls: new (...args: any[]) => object
): Record<string, any> {
  return JSON.parse(JSON.stringify(transform(cls).schema))
}
