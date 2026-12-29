/** Classes whose parent is the result of a call. */
const MaxLength =
  (_max: number): any =>
  () => {}

type Constructor<T = object> = new (...args: any[]) => T

export class MixinBase {
  @MaxLength(5)
  base: string
  shared: string
}

function withDates<T extends Constructor>(Parent: T) {
  return class extends Parent {
    createdAt: Date
  }
}
export class WithDates extends withDates(MixinBase) {
  own: string
  shared: any = 1
}
export class ChildOfMixin extends WithDates {
  last: boolean
}
