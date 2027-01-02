# ts-class-to-openapi

[![npm version](https://img.shields.io/npm/v/ts-class-to-openapi?logo=npm&logoColor=white)](https://www.npmjs.com/package/ts-class-to-openapi)
[![npm downloads](https://img.shields.io/npm/dm/ts-class-to-openapi?logo=npm&logoColor=white)](https://www.npmjs.com/package/ts-class-to-openapi)
[![CI](https://img.shields.io/github/actions/workflow/status/julioolivares/ts-class-to-openapi/ci.yml?branch=main&label=CI&logo=githubactions&logoColor=white)](https://github.com/julioolivares/ts-class-to-openapi/actions/workflows/ci.yml)
[![Test coverage: 100%](https://img.shields.io/badge/coverage-100%25-brightgreen)](https://github.com/julioolivares/ts-class-to-openapi/tree/main/test)
[![Node.js](https://img.shields.io/node/v/ts-class-to-openapi?logo=nodedotjs&logoColor=white)](#requirements)
[![OpenAPI 3.1](https://img.shields.io/badge/OpenAPI-3.1-6BA539?logo=openapiinitiative&logoColor=white)](https://spec.openapis.org/oas/v3.1.0)
[![License](https://img.shields.io/npm/l/ts-class-to-openapi)](LICENSE)

**Transform TypeScript classes into OpenAPI 3.1.0 schemas**

A robust and efficient library that automatically transforms TypeScript classes into OpenAPI-compatible schemas. Compatible with **pure TypeScript classes** and **class-validator decorated classes**.

> **What is OpenAPI?** OpenAPI (formerly Swagger) is the industry standard for describing REST APIs. This library generates OpenAPI 3.1.0 compatible schemas that can be used for API documentation, client SDK generation, and validation.

## Key features

- **Direct transformation** - Convert any TypeScript class without additional configuration
- **Zero runtime dependencies** - No `reflect-metadata` or complex configurations required
- **class-validator integration** - Enrich schemas using validation decorators
- **class-transformer integration** - Describe what your API receives and what it returns with `@Expose()` and `@Exclude()`
- **Automatic documentation generation** - Generate Swagger documentation from existing classes
- **Native TypeScript support** - Full compatibility with enums, arrays, and nested objects
- **Nothing to install in production** - Generate the schemas as JSON files when you build, with the [command line](#command-line)

## Contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [Command line](#command-line)
- [Use the schemas in an API](#use-the-schemas-in-an-api)
- [API reference](#api-reference)
- [Guides](#guides): [Validation](#validation) · [Nested objects](#nested-objects-and-arrays) · [Circular classes](#classes-that-contain-themselves) · [Inheritance](#inheritance) · [Generics](#generic-classes) · [Enums](#enums) · [Interfaces and unions](#interfaces-unions-and-nullable-properties) · [Input and output](#input-and-output)
- [Reference](#reference): [Types](#supported-types) · [Required properties](#required-properties) · [Access modifiers](#access-modifiers) · [Decorators](#supported-decorators)
- [Configuration](#configuration)
- [Troubleshooting](#troubleshooting)

## Installation

```bash
npm install ts-class-to-openapi
```

```bash
yarn add ts-class-to-openapi
```

```bash
pnpm add ts-class-to-openapi
```

If you only use the [command line](#command-line), install it with `--save-dev`: your production environment does not need it.

To use validation decorators and generate more detailed schemas:

```bash
npm install ts-class-to-openapi class-validator
```

> **Note**: The `class-validator` dependency is optional and only required when using validation decorators.

### Requirements

- Node.js 20.19+ or 22.12+. The native compiler of TypeScript 7, which the library uses, does not run on older versions.
- A `tsconfig.json` that includes the files of your classes.
- To use decorators, `class-validator` or `class-transformer` in your project, and this option:

```json
{
  "compilerOptions": {
    "experimentalDecorators": true
  }
}
```

## Quick start

```typescript
import { transform } from 'ts-class-to-openapi'

class User {
  /**
   * User identifier, is a primary key
   */
  id: number
  name: string
  email: string
  age?: number
}

const result = transform(User)
```

**Generated output:**

```json
{
  "name": "User",
  "schema": {
    "type": "object",
    "properties": {
      "id": {
        "type": "number",
        "format": "integer",
        "description": "User identifier, is a primary key"
      },
      "name": { "type": "string" },
      "email": { "type": "string" },
      "age": { "type": "number", "format": "integer" }
    },
    "required": ["id", "name", "email"]
  }
}
```

Or from the terminal, for every class in `src`. It writes `openapi-schemas.json`:

```bash
npx ts-class-to-openapi
```

## Command line

Generates the schemas as JSON files. It only reads your code, and never runs it:

```bash
npx ts-class-to-openapi                 # everything in src
npx ts-class-to-openapi -p src/dto      # everything in another folder
npx ts-class-to-openapi "src/**/*.dto.ts" -o docs/schemas.json
npx ts-class-to-openapi src/dto src/entities -o docs/schemas
```

It describes every class that the files, folders or globs declare. Without any, it reads the whole folder of `--path`; with both, it reads all of them.

| Option            | Description                                                    | Default                |
| ----------------- | -------------------------------------------------------------- | ---------------------- |
| `-o, --output`    | A `.json` file, or a folder to write one file per class        | `openapi-schemas.json` |
| `-p, --path`      | Folder to read whole                                           | `src`                  |
| `-c, --config`    | Path of the `tsconfig.json`, which has to include the files    | `tsconfig.json`        |
| `-d, --direction` | `input` or `output`, see [Input and output](#input-and-output) | None                   |
| `-h, --help`      | Show the help                                                  |                        |
| `-v, --version`   | Show the version                                               |                        |

If `--output` is a `.json` file, it has all the schemas in `components.schemas`. If it is a folder, each file has the schema of one class.

- `-p src` is the folder of the project. So is `-p /src`, unless the disk has a folder with that path.
- Everything in the folder counts, also services and controllers. Choose the files if you only want some: `"src/**/*.dto.ts"`.
- The name of each class has to be unique. If two of them have the same one, it fails and says where they are.
- Generic classes without defaults, like `Page<T>`, are skipped. Use [a subclass with a name](#a-subclass-with-a-name).
- In a folder, the files of the classes that no longer exist are not deleted.
- If something is wrong, it ends with the exit code 1, so the build stops too.

## Use the schemas in an API

Generate the schemas when you build:

```json
{
  "scripts": {
    "build": "tsc && ts-class-to-openapi -p src/dto -o dist/schemas.json"
  }
}
```

It goes after the compiler because some builds empty `dist` first, like `nest build` with `deleteOutDir`. Deploy `dist` as always: the schemas are already there, and production needs neither your TypeScript code nor this library.

Then read the file where you create the document. This is an example with Express and Swagger UI:

```typescript
import { readFileSync } from 'node:fs'
import express from 'express'
import swaggerUi from 'swagger-ui-express'

const { components } = JSON.parse(readFileSync('dist/schemas.json', 'utf8'))

const document = {
  openapi: '3.1.0',
  info: { title: 'Users API', version: '1.0.0' },
  components,
  paths: {
    '/users': {
      post: {
        summary: 'Create a user',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateUserDto' },
            },
          },
        },
        responses: {
          '201': {
            description: 'The user that was created',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/User' },
              },
            },
          },
        },
      },
    },
  },
}

const app = express()
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(document))
app.listen(3000)
```

If your source code is there when the application runs, as in development, `transform` can create them instead:

```typescript
import { transform } from 'ts-class-to-openapi'
import { CreateUserDto } from './dto/create-user.dto.js'
import { User } from './dto/user.dto.js'

const components = {
  schemas: {
    User: transform(User).schema,
    CreateUserDto: transform(CreateUserDto).schema,
  },
}
```

> [!IMPORTANT]
> `transform` reads your TypeScript code each time that the application starts. A deployment with only the compiled JavaScript does not have it: use the command line there.

## API reference

### `transform(class, options?)`

Transforms a class constructor function into an OpenAPI schema object.

**Parameters:**

- `class: Function` - The class constructor function to transform
- `options.direction: 'input' | 'output'` - Which side of class-transformer to describe, see [Input and output](#input-and-output). It belongs to each call: the same class can be transformed in both directions, and without it
- `options.typeArguments: Class[]` - What the type parameters of a generic class mean, see [Generic classes](#generic-classes). It belongs to each call, and decides over the type arguments in the code
- `options.sourceOptions: { isExternal: false, filePath: string }` - Part of the path of the file that declares the class, for classes with the same name. It also belongs to each call
- `options.autoCleanup: boolean` - See [Compiler process](#compiler-process). Only the first call uses it

**Returns:**

```typescript
{
  name: string;        // Class name
  schema: {
    type: "object";
    properties: Record<string, any>;
    required: string[];
  };
  // Classes that the references need, see "Classes that contain themselves"
  schemas?: Record<string, object>;
}
```

## Guides

### Validation

For more detailed schemas, class-validator decorators can be incorporated. See [all the supported ones](#supported-decorators):

```typescript
import { transform } from 'ts-class-to-openapi'
import { IsString, IsEmail, IsNotEmpty, IsInt, Min, Max } from 'class-validator'

class User {
  @IsString()
  @IsNotEmpty()
  name: string

  @IsEmail()
  email: string

  @IsInt()
  @Min(18)
  @Max(100)
  age: number
}

const result = transform(User)
```

**Generated output:**

```json
{
  "name": "User",
  "schema": {
    "type": "object",
    "properties": {
      "name": { "type": "string" },
      "email": {
        "type": "string",
        "format": "email"
      },
      "age": {
        "type": "integer",
        "format": "int32",
        "minimum": 18,
        "maximum": 100
      }
    },
    "required": ["name", "email", "age"]
  }
}
```

### Nested objects and arrays

Automatic processing of complex relationships:

```typescript
import { transform } from 'ts-class-to-openapi'

class Address {
  street: string
  city: string
  zipCode: string
}

class Role {
  id: number
  name: string
  permissions: string[]
}

class User {
  id: number
  name: string
  email: string
  address: Address // Nested object
  roles: Role[] // Array of objects
  phone?: string // Optional property
}

const result = transform(User)
```

**Generated output:**

```json
{
  "name": "User",
  "schema": {
    "type": "object",
    "properties": {
      "id": { "type": "number", "format": "integer" },
      "name": { "type": "string" },
      "email": { "type": "string" },
      "address": {
        "type": "object",
        "properties": {
          "street": { "type": "string" },
          "city": { "type": "string" },
          "zipCode": { "type": "string" }
        },
        "required": ["street", "city", "zipCode"]
      },
      "roles": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "id": { "type": "number", "format": "integer" },
            "name": { "type": "string" },
            "permissions": {
              "type": "array",
              "items": { "type": "string" }
            }
          },
          "required": ["id", "name", "permissions"]
        }
      },
      "phone": { "type": "string" }
    },
    "required": ["id", "name", "email", "address", "roles"]
  }
}
```

### Classes that contain themselves

A class that is inside itself, directly or through others, is always a `$ref`. The rest of the classes are described in each place that has them:

```typescript
class Node {
  value: string
  next?: Node
}

class List {
  first: Node
}

transform(Node)
// "next": { "$ref": "#/components/schemas/Node" }, the schema that it returns
```

In `transform(List)`, `first` is a `$ref` to `Node` too. That is not the schema that it returns as its own, so it comes in `schemas`, which is only there if the references need it:

```typescript
const { name, schema, schemas } = transform(List)
// schema.properties.first: { "$ref": "#/components/schemas/Node" }
// schemas: { Node: { "type": "object", "properties": { ... } } }

const components = {
  schemas: { ...schemas, [name]: schema },
}
```

With all of them in `components.schemas`, every `$ref` of the schema is valid. Keep in mind that:

- A generic class inside the schema has its type arguments in the name: `Tree<User>` is `TreeOfUser`. The class given to `transform` keeps its own, `Tree`.
- If two classes of the same schema have the same name, one of them has a number: `Node_2`.
- A property has the type that declares it, also in a subclass: if `Employee` has `manager: Employee`, the `manager` of `class Director extends Employee` is an `Employee`.
- The names are only different inside each result. If you put together results where one name means different things, such as the two values of `direction` or a class with other `typeArguments`, you have to rename the schemas and their references. Do it in a copy, because repeated calls return the same object.
- The names of the classes are used as they are, and OpenAPI only accepts letters without accents, numbers, `.`, `-` and `_` in them.
- The schema refers to a class even if its type argument is the class itself: with `class User extends Page<User>`, the items of the page are a `$ref` to `User`.

### Inheritance

Full support for class inheritance via `extends`. Properties from parent classes are automatically included in the generated schema, and generic type parameters are resolved:

```typescript
import { transform } from 'ts-class-to-openapi'

class Base<T> {
  data: T
}

class ConcreteString extends Base<string> {
  other: number
}

const result = transform(ConcreteString)
```

**Generated output:**

```json
{
  "name": "ConcreteString",
  "schema": {
    "type": "object",
    "properties": {
      "data": { "type": "string" },
      "other": { "type": "number", "format": "integer" }
    },
    "required": ["data", "other"]
  }
}
```

A property that a subclass declares again has the type of the subclass, and its `?`. The decorators are the ones that class-validator applies:

- The rules of the subclass, if it has any, replace all the ones of the parent. Without any, the ones of the parent stay. If several parents have their own, all of them apply.
- `@IsOptional()` is not a rule. The one of the parent stays, unless the subclass has its own `@IsOptional()` or `@ValidateIf()`.

The decorators are recognized by their name, so your own validators do not replace the rules of the parent in the schema.

A class can also extend the result of a call, like `class Product extends withDates(Base)`, or a constant of your code that has that result. It has its own properties, and the ones of the parent if TypeScript knows what the call returns. If the parent is `any`, it only has its own ones. The ones that an interface or an inline type of a package adds, like `{ id: string }` in a `withId(Base)` of `node_modules`, are not described: declare them again in your class. A parent whose type is made from another one, like the ones of `OmitType(User, ['email'])` or `PartialType(User)` of NestJS, gives its properties without their decorators, `@Exclude()` and `@Expose()` included, because its type does not have them.

### Generic classes

Type arguments do not exist when the code runs, so there are two ways to say what the type parameters of a class mean.

#### The option `typeArguments`

It has the class of each type parameter, in the same order:

```typescript
import { transform } from 'ts-class-to-openapi'

class PaginatedResponse<Entity> {
  rows: Entity[]
  cursor?: string
  next: boolean
  prev: boolean
}

class User {
  id: number
  name: string
  email: string
}

const result = transform(PaginatedResponse, { typeArguments: [User] })
```

**Generated output:**

```json
{
  "name": "PaginatedResponse",
  "schema": {
    "type": "object",
    "properties": {
      "rows": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "id": { "type": "number", "format": "integer" },
            "name": { "type": "string" },
            "email": { "type": "string" }
          },
          "required": ["id", "name", "email"]
        }
      },
      "cursor": { "type": "string" },
      "next": { "type": "boolean" },
      "prev": { "type": "boolean" }
    },
    "required": ["rows", "next", "prev"]
  }
}
```

- `String`, `Number`, `Boolean` and `Date` stand for the types `string`, `number`, `boolean` and `Date`.
- The parameters that are missing use their default, as in `class Page<T = User>`. If one has none, or there are too many classes, it throws a `TypeError`.
- The name of the result is always the one of the class. `transform(Page, { typeArguments: [User] })` and `transform(Page, { typeArguments: [Order] })` both return `"Page"`, so register them under different names:

```typescript
const schemas = {
  UserPage: transform(Page, { typeArguments: [User] }).schema,
  OrderPage: transform(Page, { typeArguments: [Order] }).schema,
}
```

If the class contains itself, like `Tree<T>` with `children: Tree<T>[]`, both schemas have references to `Tree`. Use a subclass with a name for each one, and add its `schemas` too, see [Classes that contain themselves](#classes-that-contain-themselves).

#### A subclass with a name

```typescript
class UserPage extends PaginatedResponse<User> {}

const result = transform(UserPage) // { name: "UserPage", schema: { ... } }
```

It is right for any type argument, also the ones that are not a class: arrays, `null`, interfaces, enums, literals, inline objects and other generic classes, like `PaginatedResponse<Wrapper<User>>` or `Result<User[]>`. It also gives each schema its own name, so it is the best choice for all of them.

#### Without either of them

The library looks for calls like `transform(PaginatedResponse<User>)` in your code, and uses their type arguments. That is enough if all the calls for a class have the same ones. If they do not, nobody can tell which call is running: all of them return the same schema, with a warning in the console unless all the parameters have a default. Use one of the other two ways.

### Enums

Full compatibility with TypeScript enumerations (both decorated and pure), and literal object as enums:

```typescript
import { transform } from 'ts-class-to-openapi'
import { IsEnum } from 'class-validator'

enum UserType {
  ADMIN = 'admin',
  USER = 'user',
  MODERATOR = 'moderator',
}

enum Priority {
  LOW = 1,
  MEDIUM = 2,
  HIGH = 3,
}

class Task {
  @IsEnum(UserType)
  assignedTo: UserType

  // Without a decorator
  status: UserType

  @IsEnum(Priority)
  priority?: Priority

  title: string
  completed: boolean
  dueDate: Date
}

const result = transform(Task)
```

**Generated output:**

```json
{
  "name": "Task",
  "schema": {
    "type": "object",
    "properties": {
      "assignedTo": {
        "type": "string",
        "enum": ["admin", "user", "moderator"]
      },
      "status": {
        "type": "string",
        "enum": ["admin", "user", "moderator"]
      },
      "priority": {
        "type": "number",
        "enum": [1, 2, 3]
      },
      "title": { "type": "string" },
      "completed": { "type": "boolean" },
      "dueDate": {
        "type": "string",
        "format": "date-time"
      }
    },
    "required": ["assignedTo", "status", "title", "completed", "dueDate"]
  }
}
```

### Interfaces, unions and nullable properties

Interfaces, type aliases, inline objects, `Record`, tuples and unions of primitives are described as well, alone or inside each other. A property without a type annotation uses the type that TypeScript infers, and `null` is part of the schema:

```typescript
import { transform } from 'ts-class-to-openapi'

interface Address {
  street: string
  zipCode: string | null
}

class Customer {
  tags = ['new']
  size: 'small' | 'large' | null
  address: Address
  prices: Record<string, number>
  code: string | number

  constructor(public id: number) {}
}

const result = transform(Customer)
```

**Generated output:**

```json
{
  "name": "Customer",
  "schema": {
    "type": "object",
    "properties": {
      "tags": {
        "type": "array",
        "items": { "type": "string" }
      },
      "size": {
        "type": ["string", "null"],
        "enum": ["small", "large", null]
      },
      "address": {
        "type": "object",
        "properties": {
          "street": { "type": "string" },
          "zipCode": { "type": ["string", "null"] }
        },
        "required": ["street", "zipCode"]
      },
      "prices": {
        "type": "object",
        "properties": {},
        "additionalProperties": { "type": "number", "format": "integer" }
      },
      "code": {
        "type": ["string", "number"],
        "format": "integer"
      },
      "id": { "type": "number", "format": "integer" }
    },
    "required": ["tags", "size", "address", "prices", "code", "id"]
  }
}
```

### Input and output

`@Exclude()` and `@Expose()` change what an API receives and returns. Use `direction` to describe each side: `'input'` is what `plainToInstance` accepts, and `'output'` what `instanceToPlain` returns.

```typescript
import { transform } from 'ts-class-to-openapi'
import { Exclude, Expose } from 'class-transformer'

class User {
  @Exclude({ toClassOnly: true }) // Returned but not received
  id: number

  @Exclude({ toPlainOnly: true }) // Received but not returned
  password: string

  @Expose({ name: 'full_name' }) // Renamed
  fullName: string
}

const input = transform(User, { direction: 'input' })
// properties and required: "password", "full_name"

const output = transform(User, { direction: 'output' })
// properties and required: "id", "full_name"

// Both have the name "User", so each one needs its own name in the document
const schemas = {
  UserInput: input.schema,
  UserOutput: output.schema,
}
```

The direction also applies to the classes inside the class. Without it, the rules with `toClassOnly` or `toPlainOnly` are ignored: here the three properties would be in the schema.

| Decorator                                      | `'input'`                    | `'output'`                   | Without `direction`          |
| ---------------------------------------------- | ---------------------------- | ---------------------------- | ---------------------------- |
| `@Exclude()`                                   | Removed                      | Removed                      | Removed                      |
| `@Exclude({ toClassOnly: true })`              | Removed                      | —                            | —                            |
| `@Exclude({ toPlainOnly: true })`              | —                            | Removed                      | —                            |
| `@Exclude()` on the class                      | Only the exposed ones remain | Only the exposed ones remain | Only the exposed ones remain |
| `@Expose({ name: 'full_name' })`               | Renamed                      | Renamed                      | Renamed                      |
| `@Expose()` on a getter                        | —                            | Added, and required          | Added, and required          |
| `@Expose()` with `groups`, `since`, or `until` | Never required               | Never required               | Never required               |

`@Expose()` accepts `toClassOnly` and `toPlainOnly` as well. The result is the one of class-transformer 0.5 with its default options, and some cases may be a surprise:

- `@Exclude()` and `@Expose()` on a property also apply when a subclass declares it again. On a class they only count for that class, and in both directions, even with `toClassOnly` or `toPlainOnly`.
- If a property has several `@Expose()`, only the first one counts. Two of them cannot give it a name for each direction.
- `@Expose({ name, toClassOnly: true })` also renames the property in the output.
- `@Exclude()` does not remove a property from the input if `@Expose({ name })` renames it, because it only looks at the original name. The input also accepts a name that is only for the output, as in `@Exclude({ toClassOnly: true }) @Expose({ name, toPlainOnly: true })`: the schema shows it, but not as required.
- If two properties have the same name in the output, the schema describes the one that class-transformer writes last. With parents, it may not be the last one in your code.
- Do not give a property the name of another one in the input. If the other one has `groups`, `since` or `until`, which key is read depends on them: the schema shows the one that works without options, never as required. If a subclass moves the name of a parent to another property, class-transformer reads the first property from its old and its new name, and needs both: the schema shows the two.

**Limits:**

- These schemas are only true if the data really goes through class-transformer. In the output that means `instanceToPlain`, or `ClassSerializerInterceptor` in NestJS. If you return the object as it is, nothing is removed or renamed.
- `groups`, `since` and `until` depend on the options of each request, which the library cannot know. The property stays in the schema, but it is never in `required`.
- `@Transform()` and `@Type()` are not read. The type is always the one that the property declares.
- The options have to be constants, like [the values of the other decorators](#values-of-the-decorators). The ones that cannot be read are ignored, with a warning in the console. The value in `groups: value`, `since: value` or `until: value`, also as `{ groups }`, `{ since }` or `{ until }`, is not needed: if it cannot be read there is no warning, and the property is just not required.
- A getter is never part of the input, not even with a setter.
- class-transformer does not support its decorators in the parameters of a constructor. If you have your own ones there, they apply to the property.

Use these decorators, or a class for each case, instead of `Omit`, `Pick` and `Partial`. Those types do not exist when the code runs, so they do not remove anything from a response, and they are not supported here.

## Reference

### Supported types

| TypeScript Type                     | OpenAPI Type           | Format      | Description                                   |
| ----------------------------------- | ---------------------- | ----------- | --------------------------------------------- |
| `string`                            | `string`               | —           | String values                                 |
| `number`                            | `number`               | `integer`   | Numeric values (see the note below)           |
| `boolean`                           | `boolean`              | —           | Boolean values                                |
| `Date`                              | `string`               | `date-time` | Date/time values                              |
| `BigInt`                            | `integer`              | `int64`     | Large integer values                          |
| `Buffer` / `Uint8Array`             | `string`               | `binary`    | Binary data                                   |
| `File`                              | `string`               | `binary`    | Binary data                                   |
| `Symbol`                            | `string`               | —           | Mapped as string                              |
| `any` / `unknown`                   | `object`               | —           | With `additionalProperties: true`             |
| `T[]` / `Array<T>` / `readonly T[]` | `array`                | —           | Typed arrays, also nested (`T[][]`)           |
| `[A, B?]`                           | `array`                | —           | With `prefixItems`, `minItems` and `maxItems` |
| `enum`                              | `string` or `number`   | —           | With `enum` values                            |
| `'a' \| 'b'`, `1 \| 2`              | `string` or `number`   | —           | With `enum` values                            |
| Interfaces, inline objects          | `object`               | —           | With `properties` and `required`              |
| `Wrapper<User>`                     | `object`               | —           | Generic types of your code, see below         |
| `Record<string, T>`                 | `object`               | —           | With `T` in `additionalProperties`            |
| `Record<'a' \| 'b', T>`             | `object`               | —           | With `properties` and `required`              |
| `string \| number`                  | `["string", "number"]` | `integer`   | Several types                                 |
| `User \| Order`                     | `object`               | —           | Only the first type, see below                |
| `string \| null`                    | `["string", "null"]`   | —           | Nullable values                               |

> **Numbers**: TypeScript does not tell integers from decimals. A `number` without a type decorator has the format `integer`, because most of them are identifiers and foreign keys, and this way the examples that Swagger UI and Scalar generate have no decimals. Use `@IsNumber()` for the ones with decimals, like a price, and `@IsInt()` for a strict integer:
>
> | Declaration                 | Type      | Format    |
> | --------------------------- | --------- | --------- |
> | `categoryId: number`        | `number`  | `integer` |
> | `@IsInt() quantity: number` | `integer` | `int32`   |
> | `@IsNumber() price: number` | `number`  | `double`  |
>
> The items of a `number[]`, a `bigint[]` or a `Date[]`, numeric enums and literals have no format.

> **Union types**: `null` is part of the schema, as OpenAPI 3.1 does it: in the list of types, in the values of an `enum`, or as `{ "type": "null" }` next to a `$ref`. `undefined` is ignored. Neither of them changes whether the property is required.
>
> A union only has all its types if they are primitives, like `string | number` or `'a' | 'b'`. If any of them is a class, another object or an array, the schema has only the first one, on purpose: `User | Order` is `User`, and `string | string[]` is `string`. A property that may be one object or another is not a clear contract for an API, so declare a single type. A decorator that says which one it is wins: `@IsArray()` on `string | string[]` is the array.

> **Generic types**: a class, interface or alias that your code declares has its own schema with its type arguments, at any place: `Wrapper<User>`, `Wrapper<User[]>[]` or `Wrapper<Wrapper<string>> | null`. A generic class that is inside itself with the same type arguments is a `$ref` everywhere, like any other class. If they are different every time, like a `Grow<T>` with a `Grow<T[]>` inside, it is any object after a few levels.
>
> Inside a generic class, the types that TypeScript works out from a type parameter are any object: `T['id']`, `keyof T` and conditional types like `T extends User ? string : number`. A mapped type like `{ [K in keyof T]: T[K] }` only has the names that the constraint of the parameter says, like the ones of `User` for `T extends User`, and each one is any object. In a generic interface or alias they have their own schema.

> **Other types**: `Map`, `Set`, `Promise`, utility types like `Partial`, functions and the types of `node_modules` that are not classes are any object (`additionalProperties: true`). So is the point where an interface contains itself.
>
> There is one exception, for the generic types that your code does not declare: the ones of TypeScript, of `node_modules` and of `.d.ts` files, and your aliases that only put them around their parameter, like `type Loaded<T> = Promise<T[]>`, `type Patch<T> = Partial<Omit<T, 'id'>>` or `type Dated<T> = T & { at: Date }`. A `Record` is not one of them: it always has its own schema. If the whole property is one of them, or an array of them (`X[]`), and its first type argument is a class, it has the schema of that class. For example, `Promise<User>`, `Set<User>`, `Partial<User>` and the `Collection<User>` of an ORM return the schema of `User`, and `Set<string>`, `Map<string, User>` and `Partial<User> | null` do not. A property that is only a type parameter does not either, if its argument is one of them: `data: T` in a `Result<Promise<User>>` is any object.

### Required properties

Without decorators, a property is required unless it has a `?`. These decorators replace that:

| Declaration                         | Required |
| ----------------------------------- | -------- |
| `name: string`                      | Yes      |
| `name?: string`                     | No       |
| `@IsNotEmpty() name?: string`       | Yes      |
| `@ArrayNotEmpty() names?: string[]` | Yes      |
| `@IsOptional() name: string`        | No       |

If a property has `@IsOptional()` and `@IsNotEmpty()`, in any order, `@IsOptional()` wins: it is not required.

The text of the JSDoc comments, `/** ... */`, is the `description` of the property.

### Access modifiers

The schema only has the `public` properties. The ones with `private` or `protected` are left out, also with `@Expose()`:

```typescript
import { transform } from 'ts-class-to-openapi'

class User {
  public name: string // Included
  email: string // Included (public by default)
  private password: string // Excluded
  protected role: string // Excluded
}

transform(User) // properties: "name" and "email"
```

The same applies to the properties that a constructor declares in its parameters. A parameter without a modifier is not a property:

```typescript
class Product {
  constructor(
    public id: number, // Included
    private cost: number, // Excluded
    source: string, // Not a property
    readonly name?: string // Included, and optional
  ) {}
}
```

### Supported decorators

The class-validator decorators that are not in these tables add nothing to the schema.

#### Types

| Decorator                       | Generated Schema Property                       | Description                |
| ------------------------------- | ----------------------------------------------- | -------------------------- |
| `@IsString()`                   | `type: "string"`                                | String type validation     |
| `@IsInt()`                      | `type: "integer", format: "int32"`              | Integer type validation    |
| `@IsNumber()`                   | `type: "number", format: "double"`              | Number type validation     |
| `@IsBoolean()`                  | `type: "boolean"`                               | Boolean type validation    |
| `@IsEmail()`                    | `type: "string", format: "email"`               | Email format validation    |
| `@IsDate()`                     | `type: "string", format: "date-time"`           | Date format validation     |
| `@IsEnum(enumObject)`           | `type: "string/number/boolean", enum: [values]` | Enum constraint validation |
| `@IsIn(['value a', 'value b'])` | `type: "string/number/boolean", enum: [values]` | Allowed values             |
| `@IsNotIn(['a', 'value b'])`    | `not: { enum: [values] }`                       | Forbidden values           |
| `@IsUrl()`                      | `type: "string", format: "uri"`                 | URL validation             |
| `@IsUUID()`                     | `type: "string", format: "uuid"`                | UUID validation            |
| `@IsDateString()`               | `type: "string", format: "date-time"`           | ISO 8601 date text         |

These decorators do not remove the `null` of a nullable property.

All the rules of a property apply, in any order. If several ones set the same limit, like `@ArrayMinSize(3)` and `@ArrayNotEmpty()`, the schema has the strictest one. Several `@IsIn()` or `@IsEnum()` only allow the values that they have in common.

#### Strings

| Decorator           | Generated Schema Property        | Description           |
| ------------------- | -------------------------------- | --------------------- |
| `@IsNotEmpty()`     | Added to `required` array        | Field is required     |
| `@MinLength(n)`     | `minLength: n`                   | Minimum string length |
| `@MaxLength(n)`     | `maxLength: n`                   | Maximum string length |
| `@Length(min, max)` | `minLength: min, maxLength: max` | String length range   |
| `@Matches(/regex/)` | `pattern: "regex"`               | Regular expression    |

> **Note**: JSON Schema has no flags for regular expressions. If one changes the meaning, like the `i` of `/^a$/i`, or the syntax, like `v`, `pattern` is omitted with a warning.

#### Numbers

| Decorator       | Generated Schema Property | Description           |
| --------------- | ------------------------- | --------------------- |
| `@Min(n)`       | `minimum: n`              | Minimum numeric value |
| `@Max(n)`       | `maximum: n`              | Maximum numeric value |
| `@IsPositive()` | `exclusiveMinimum: 0`     | Positive number (> 0) |

#### Arrays

| Decorator          | Generated Schema Property | Description                 |
| ------------------ | ------------------------- | --------------------------- |
| `@IsArray()`       | `type: "array"`           | Array type validation       |
| `@ArrayNotEmpty()` | `minItems: 1` + required  | Non-empty array requirement |
| `@ArrayMinSize(n)` | `minItems: n`             | Minimum array size          |
| `@ArrayMaxSize(n)` | `maxItems: n`             | Maximum array size          |

With `{ each: true }`, the string and number rules describe the items of the array instead of the array itself:

```typescript
class Survey {
  @MaxLength(20, { each: true })
  tags: string[] // { "type": "array", "items": { "type": "string", "maxLength": 20 } }
}
```

#### Values of the decorators

The library reads the source code and never runs it. The value of a decorator can be a literal, a `const`, a property of a `const` object, or arithmetic with them:

```typescript
const limits = { min: 2, max: 10 * 2 }

class User {
  @MinLength(limits.min) // minLength: 2
  @MaxLength(limits.max) // maxLength: 20
  name: string

  @Max(Number(process.env.MAX_AGE)) // omitted, with a warning in the console
  age: number
}
```

## Configuration

### Modules

It works with ESM and CommonJS:

```typescript
import { transform } from 'ts-class-to-openapi'
```

```typescript
const { transform } = require('ts-class-to-openapi')
```

### Compiler process

The TypeScript compiler runs in a separate process that is started by the first call to `transform`. It ends together with your application. To free its memory, it also ends the first time that nobody needs it for 60 seconds. Classes that were already transformed do not need it, and it starts again on demand for the new ones; from then on it keeps running.

Starting it again takes the same time as the first call. To avoid that, set `autoCleanup` (`true` by default) to `false` in the first call and it will never end before your application:

```typescript
transform(User, { autoCleanup: false })
```

The `maxCacheSize` option has no effect. It is only kept for compatibility.

The compiler is a native program, and npm installs it as an optional dependency of `typescript` for the platform where you run `npm install`. This matters when you deploy:

- Do not omit the optional dependencies (`--omit=optional`), and do not copy `node_modules` from another platform.
- If you bundle your application, `node_modules` must still have `typescript`. The simplest way is to leave this library out of the bundle, for example with `--external:ts-class-to-openapi` in esbuild.

## Troubleshooting

### Class not found in any source file

`transform` looks for the class, by its name, in the files that the `tsconfig.json` of the folder where the application starts includes. If it is not there, it writes this warning, and the schema accepts any object. Check that:

- The application starts in the folder that has the `tsconfig.json`.
- `include` or `files` have the file that declares the class.
- The source files are there. A deployment with only the compiled JavaScript does not have them: generate the schemas with the [command line](#command-line) before you deploy.

### Error reading tsconfig file

There is no `tsconfig.json` in the folder where the application starts, or it is not valid. Unlike the previous one, this is an error, and `transform` throws it. In the command line, say where it is with `--config`.

### No classes found

The command line does not find any class in the files that you chose. Check the path, and that the `tsconfig.json` includes them.

### The schema is of another class

Two classes of your project have the same name. `transform` chooses the one whose property names are more similar to the class that it receives, and it cannot tell them apart if they are the same. Give each class its own name.

### The schema has no properties

- The properties of the class have to be `public`.
- The ones with `@Exclude()`, or without `@Expose()` in a class with `@Exclude()`, are not in the schema.

## License

[MIT](LICENSE)
