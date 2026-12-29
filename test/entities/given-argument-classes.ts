/** Generic classes that the tests transform with the option `typeArguments`. */
const Exclude =
  (_options?: { toPlainOnly?: boolean }): any =>
  () => {}

export class GivenUser {
  id: number

  @Exclude({ toPlainOnly: true })
  password: string
}

export abstract class GivenOrder {
  total: number
}

export class GivenPage<T> {
  rows: T[]
  first: T | null
  last?: T
}

export class GivenPair<A, B = A[]> {
  a: A
  b: B
}

export class GivenBox<T = GivenOrder> {
  content: T
}

export class GivenPageChild<T> extends GivenPage<GivenBox<T>> {
  own: T
}
