## [2.1.0](https://github.com/julioolivares/ts-class-to-openapi/compare/v2.0.0...v2.1.0) (2026-12-28)

The schemas are more exact, so some are different from the ones of 2.0.0. If you save them or generate code from them, review the changes when you update.

### Features

* Support `@Expose()` and `@Exclude()` of class-transformer. The new `direction` option chooses what the schema describes: the data that you receive (`'input'`) or the data that you return (`'output'`).
* Describe generic classes with their type arguments. The new `typeArguments` option says what they are in each call, and there is a warning when the calls in the code do not agree.
* Return in `schemas` the other classes that the references of the schema need, so every `$ref` is valid.
* Describe interfaces, inline objects, `Record`, tuples, literals, nested arrays and `readonly` arrays. They were any object.
* Describe all the types of a union of primitives, and `null`: `string | null` is `["string", "null"]`. Only the first type was described.
* Support `@Matches()`, `@IsUrl()`, `@IsUUID()` and `@IsDateString()`.
* Include the public properties that the constructor declares.

### Bug Fixes

* `@IsNumber()` gives `number` with the format `double`, because it accepts decimals. It was `integer`.
* `@IsPositive()` gives `exclusiveMinimum: 0`, because zero is not positive. It was `minimum: 0`.
* The rules with `each: true` apply to the items of the array. They applied to the array.
* `Buffer` and `Uint8Array` have the format `binary`.
* Do not repeat in `required` the properties that a subclass declares again.
* A property with a generic class, such as `Page<User>`, has the schema of that class. It had the one of `User`.
* Warn when the values of a decorator cannot be read from the code. They were omitted without saying it.

## [2.0.0](https://github.com/julioolivares/ts-class-to-openapi/compare/v1.6.0...v2.0.0) (2026-12-22)

The schemas and the signature of `transform` are the same as in 1.6.0.

### ⚠ BREAKING CHANGES

* **Node.js 20.19 or 22.12, or later, is required.** On older versions, use `ts-class-to-openapi@1.6.0`.
* **The TypeScript compiler is a native program.** npm installs it as an optional dependency of `typescript`, so do not install with `--omit=optional`, and do not copy `node_modules` from another platform.
* **If you bundle your application, keep `typescript` in `node_modules`.** The simplest way is to leave this library out of the bundle.

### Performance Improvements

* Transform the classes 4 to 6 times faster, with the compiler of TypeScript 7. It runs in its own process, which ends after 60 seconds without use. To keep it running, set `autoCleanup` to `false`.

### Dependencies

* Update `typescript` to 7.1.2.
