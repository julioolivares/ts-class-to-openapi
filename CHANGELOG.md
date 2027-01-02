## [2.2.0](https://github.com/julioolivares/ts-class-to-openapi/compare/v2.1.0...v2.2.0) (2027-01-02)

### Features

* **cli:** generate the schemas as JSON files from the command line ([e1a9bc1](https://github.com/julioolivares/ts-class-to-openapi/commit/e1a9bc1eeba4a838239720eed37f76a04b221c34))

### Code Refactoring

* remove the code that could never run ([9670428](https://github.com/julioolivares/ts-class-to-openapi/commit/96704284c4fbfba7d4ba761e4fa0014e6832a605))

### Documentation

* add the guide to publish a release ([4fbf379](https://github.com/julioolivares/ts-class-to-openapi/commit/4fbf3796d01a7dba48e9c2148a22f3ad98a48b0c))
* **README:** document the command line and reorganize the guides ([49c4118](https://github.com/julioolivares/ts-class-to-openapi/commit/49c41187900d2de4e65c1fdc4b245777e6d982ac))

### Tests

* **cli:** cover the command line, the file patterns and sourceOptions ([4017038](https://github.com/julioolivares/ts-class-to-openapi/commit/4017038adb176024360aee88e28c01e3dfadaaba))
* cover the branches of every module above 95% ([e7a5a3f](https://github.com/julioolivares/ts-class-to-openapi/commit/e7a5a3fbffbd54c3271811cfff4ba50e85c5db95))

### Build System

* measure the coverage on the built code and remove its comments ([3bbdaab](https://github.com/julioolivares/ts-class-to-openapi/commit/3bbdaab61d0000a65e7e85259510e6afbc13b61e))
* optimize test concurrency and adjust coverage thresholds ([de25e79](https://github.com/julioolivares/ts-class-to-openapi/commit/de25e796f7431aebc56e5eef0c0b3e38f26901b3))
* require 95% of the branches and functions in the coverage ([41ec73c](https://github.com/julioolivares/ts-class-to-openapi/commit/41ec73c5662a4228c953d31f7b4c60b5f6d02435))
* write the changelog when the version is created and check the releases ([a02db63](https://github.com/julioolivares/ts-class-to-openapi/commit/a02db63e9ff86e66c231b820cf36f1f7e51a500e))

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
