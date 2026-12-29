# 🔄 ts-class-to-openapi

[![npm version](https://badge.fury.io/js/ts-class-to-openapi.svg)](https://www.npmjs.com/package/ts-class-to-openapi) [![npm downloads](https://img.shields.io/npm/dm/ts-class-to-openapi.svg)](https://www.npmjs.com/package/ts-class-to-openapi)

✨ **Transform TypeScript classes into OpenAPI 3.1.0 schemas**

A robust and efficient library that automatically transforms TypeScript classes into OpenAPI-compatible schemas. Compatible with **pure TypeScript classes** and **class-validator decorated classes**.

> **What is OpenAPI?** OpenAPI (formerly Swagger) is the industry standard for describing REST APIs. This library generates OpenAPI 3.1.0 compatible schemas that can be used for API documentation, client SDK generation, and validation.

## 🚀 Key Features

- ✅ **Direct transformation** - Convert any TypeScript class without additional configuration
- ✅ **Zero runtime dependencies** - No `reflect-metadata` or complex configurations required
- ✅ **class-validator integration** - Enrich schemas using validation decorators
- ✅ **class-transformer integration** - Describe what your API receives and what it returns with `@Expose()` and `@Exclude()`
- ✅ **Automatic documentation generation** - Generate Swagger documentation from existing classes
- ✅ **Native TypeScript support** - Full compatibility with enums, arrays, and nested objects

## 🎯 Quick Example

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

const schema = transform(User)

console.log(JSON.stringify(schema, null, 2))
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

## 📦 Installation

```bash
# Using npm
npm install ts-class-to-openapi

# Using yarn
yarn add ts-class-to-openapi

# Using pnpm
pnpm add ts-class-to-openapi
```

### Additional Dependencies for class-validator

To use validation decorators and generate more detailed schemas:

```bash
npm install ts-class-to-openapi class-validator
```

> **Note**: The `class-validator` dependency is optional and only required when using validation decorators.

## 🎨 Class Transformation Examples

### 1. Class with Advanced Validations

For more detailed schemas, class-validator decorators can be incorporated:

```typescript
import { transform } from 'ts-class-to-openapi'
import { IsString, IsEmail, IsNotEmpty, IsInt, Min, Max } from 'class-validator'

// Class with validation decorators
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

### 2. Nested Objects and Arrays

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

const schema = transform(User)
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

#### Classes that contain themselves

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

### 3. Class Inheritance

Full support for class inheritance via `extends`. Properties from parent classes are automatically included in the generated schema, and generic type parameters are resolved:

```typescript
import { transform } from 'ts-class-to-openapi'

class Base<T> {
  data: T
}

class ConcreteString extends Base<string> {
  other: number
}

const schema = transform(ConcreteString)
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

### 4. Generic Classes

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

### 5. Enumerations and Special Types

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

  // Pure TypeScript enum (automatically detected without decorator)
  status: UserType

  @IsEnum(Priority)
  priority?: Priority

  title: string
  completed: boolean
  dueDate: Date
}

const schema = transform(Task)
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

### 6. Interfaces, Unions and Nullable Properties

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

const schema = transform(Customer)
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

## 🌐 REST API Integration

### Implementation with Express.js and Swagger UI

```typescript
import express from 'express'
import swaggerUi from 'swagger-ui-express'
import { transform } from 'ts-class-to-openapi'
import { IsString, IsEmail, IsNotEmpty, IsInt, Min, Max } from 'class-validator'

// DTO definition with validation decorators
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

class CreateUserDto {
  @IsString()
  @IsNotEmpty()
  name: string

  @IsEmail()
  email: string
}

const app = express()

// Schema generation from classes
const userSchema = transform(User)
const createUserSchema = transform(CreateUserDto)

// OpenAPI specification configuration
const swaggerSpecification = {
  openapi: '3.1.0',
  info: { title: 'Management API', version: '1.0.0' },
  components: {
    schemas: {
      [userSchema.name]: userSchema.schema,
      [createUserSchema.name]: createUserSchema.schema,
    },
  },
}

// Swagger UI configuration
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpecification))

app.listen(3000, () => {
  console.log('API documentation available at http://localhost:3000/api-docs')
})
```

### Complete POST endpoint implementation with schema validation

```typescript
import express from 'express'
import swaggerUi from 'swagger-ui-express'
import { transform } from 'ts-class-to-openapi'
import {
  IsString,
  IsEmail,
  IsNotEmpty,
  IsInt,
  Min,
  Max,
  IsOptional,
} from 'class-validator'

// Domain entity definition
class User {
  @IsInt()
  @Min(1)
  id: number

  @IsString()
  @IsNotEmpty()
  name: string

  @IsEmail()
  email: string

  @IsInt()
  @Min(18)
  @Max(100)
  age: number

  @IsOptional()
  @IsString()
  phone?: string
}

// DTO for user creation
class CreateUserDto {
  @IsString()
  @IsNotEmpty()
  name: string

  @IsEmail()
  email: string

  @IsInt()
  @Min(18)
  @Max(100)
  age: number

  @IsOptional()
  @IsString()
  phone?: string
}

const app = express()
app.use(express.json())

// Schema generation from classes
const userSchema = transform(User)
const createUserSchema = transform(CreateUserDto)

// Complete OpenAPI specification with POST endpoint
const swaggerSpecification = {
  openapi: '3.1.0',
  info: { title: 'User Management API', version: '1.0.0' },
  components: {
    schemas: {
      [userSchema.name]: userSchema.schema,
      [createUserSchema.name]: createUserSchema.schema,
      UserResponse: {
        type: 'object',
        properties: {
          data: { $ref: `#/components/schemas/${userSchema.name}` },
          success: { type: 'boolean' },
        },
        required: ['data', 'success'],
      },
    },
  },
  paths: {
    '/users': {
      post: {
        summary: 'Create a new user',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                $ref: `#/components/schemas/${createUserSchema.name}`,
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'User created successfully',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/UserResponse' },
              },
            },
          },
          '400': {
            description: 'Invalid input data',
          },
        },
      },
    },
  },
}

// POST endpoint implementation
app.post('/users', (req, res) => {
  try {
    const userData = req.body as CreateUserDto

    // User creation simulation (replace with database logic)
    const newUser: User = {
      id: Math.floor(Math.random() * 1000) + 1,
      ...userData,
    }

    // Response that complies with the defined schema
    const response = {
      data: newUser,
      success: true,
    }

    res.status(201).json(response)
  } catch (error) {
    res.status(400).json({
      data: null,
      success: false,
      error: 'Invalid input data',
    })
  }
})

// Swagger UI configuration
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpecification))

app.listen(3000, () => {
  console.log('API documentation available at http://localhost:3000/api-docs')
})
```

## 📖 API Reference

### `transform(class, options?)`

Transforms a class constructor function into an OpenAPI schema object.

**Parameters:**

- `class: Function` - The class constructor function to transform
- `options.direction: 'input' | 'output'` - Which side of class-transformer to describe, see [class-transformer Decorators](#class-transformer-decorators). It belongs to each call: the same class can be transformed in both directions, and without it
- `options.typeArguments: Class[]` - What the type parameters of a generic class mean, see [Generic Classes](#4-generic-classes). It belongs to each call, and decides over the type arguments in the code
- `options.sourceOptions.filePath: string` - Part of the path of the file that declares the class, for classes with the same name. It also belongs to each call
- `options.autoCleanup: boolean` - See [Compiler Process](#compiler-process). Only the first call uses it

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

**Example:**

```typescript
import { transform } from 'ts-class-to-openapi'
import { User } from './entities/user.js'

const result = transform(User)
console.log(result.name) // "User"
console.log(result.schema) // OpenAPI schema object
```

## 🔒 Access Modifiers

Properties with `private` or `protected` modifiers are automatically excluded from the generated schema, also with `@Expose()`. Only `public` properties (the default in TypeScript) are included:

```typescript
import { transform } from 'ts-class-to-openapi'

class User {
  public name: string // ✅ Included
  email: string // ✅ Included (public by default)
  private password: string // ❌ Excluded
  protected role: string // ❌ Excluded
}

const schema = transform(User)
// schema.properties will only contain "name" and "email"
```

The same applies to the properties that a constructor declares in its parameters. A parameter without a modifier is not a property:

```typescript
class Product {
  constructor(
    public id: number, // ✅ Included
    private cost: number, // ❌ Excluded
    source: string, // ❌ Not a property
    readonly name?: string // ✅ Included, and optional
  ) {}
}
```

## 📋 Supported TypeScript Types

The following TypeScript types are automatically mapped to OpenAPI schema types:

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

## 🎯 Required Properties Rules

### TypeScript Optional Operator (`?`)

The presence or absence of the TypeScript optional operator (`?`) determines whether a property is required:

```typescript
class User {
  /**
   * Name of user
   * */
  name: string // ✅ REQUIRED (no ? operator)
  /*
   * Email
   */
  email: string // ✅ REQUIRED (no ? operator)
  age?: number // ❌ OPTIONAL (has ? operator)
  bio?: string // ❌ OPTIONAL (has ? operator)
}

// Generated schema:
// "required": ["name", "email"]
```

### Override via class-validator Decorators

class-validator decorators can override the default behavior of the TypeScript optional operator:

```typescript
import { IsNotEmpty, IsOptional } from 'class-validator'

class User {
  /**
   * Comment property
   */
  @IsNotEmpty()
  requiredField?: string // ✅ REQUIRED (@IsNotEmpty overrides ?)

  @IsOptional()
  optionalField: string // ❌ OPTIONAL (@IsOptional overrides absence of ?)

  normalField: string // ✅ REQUIRED (no ? operator)
  normalOptional?: string // ❌ OPTIONAL (has ? operator)
}

// Generated schema:
// "required": ["requiredField", "normalField"]
```

If a property has both, in any order, `@IsOptional()` wins: it is not required.

## 🎨 Supported Decorators

### Type Validation Decorators

| Decorator                       | Generated Schema Property                       | Description                       |
| ------------------------------- | ----------------------------------------------- | --------------------------------- |
| `@IsString()`                   | `type: "string"`                                | String type validation            |
| `@IsInt()`                      | `type: "integer", format: "int32"`              | Integer type validation           |
| `@IsNumber()`                   | `type: "number", format: "double"`              | Number type validation            |
| `@IsBoolean()`                  | `type: "boolean"`                               | Boolean type validation           |
| `@IsEmail()`                    | `type: "string", format: "email"`               | Email format validation           |
| `@IsDate()`                     | `type: "string", format: "date-time"`           | Date format validation            |
| `@IsEnum(enumObject)`           | `type: "string/number/boolean", enum: [values]` | Enum constraint validation        |
| `@IsIn(['value a', 'value b'])` | `type: "string/number/boolean"`                 | List value constraint             |
| `@IsNotIn(['a', 'value b'])`    | `type: "string/number/boolean"`                 | List value constraint not allowed |
| `@IsUrl()`                      | `type: "string", format: "uri"`                 | URL validation                    |
| `@IsUUID()`                     | `type: "string", format: "uuid"`                | UUID validation                   |
| `@IsDateString()`               | `type: "string", format: "date-time"`           | ISO 8601 date text                |

These decorators do not remove the `null` of a nullable property.

All the rules of a property apply, in any order. If several ones set the same limit, like `@ArrayMinSize(3)` and `@ArrayNotEmpty()`, the schema has the strictest one. Several `@IsIn()` or `@IsEnum()` only allow the values that they have in common.

### String Validation Decorators

| Decorator           | Generated Schema Property        | Description           |
| ------------------- | -------------------------------- | --------------------- |
| `@IsNotEmpty()`     | Added to `required` array        | Field is required     |
| `@MinLength(n)`     | `minLength: n`                   | Minimum string length |
| `@MaxLength(n)`     | `maxLength: n`                   | Maximum string length |
| `@Length(min, max)` | `minLength: min, maxLength: max` | String length range   |
| `@Matches(/regex/)` | `pattern: "regex"`               | Regular expression    |

> **Note**: JSON Schema has no flags for regular expressions. If one changes the meaning, like the `i` of `/^a$/i`, or the syntax, like `v`, `pattern` is omitted with a warning.

### Number Validation Decorators

| Decorator       | Generated Schema Property | Description           |
| --------------- | ------------------------- | --------------------- |
| `@Min(n)`       | `minimum: n`              | Minimum numeric value |
| `@Max(n)`       | `maximum: n`              | Maximum numeric value |
| `@IsPositive()` | `exclusiveMinimum: 0`     | Positive number (> 0) |

### Array Validation Decorators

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

### Values of the Decorators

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

### class-transformer Decorators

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

## 📊 Comparison: Pure TypeScript vs Enhanced Mode

| Feature                 | Pure TypeScript                       | Enhanced (class-validator)           |
| ----------------------- | ------------------------------------- | ------------------------------------ |
| **Dependencies**        | Zero                                  | Requires `class-validator`           |
| **Configuration**       | None                                  | `experimentalDecorators: true`       |
| **Type Detection**      | Automatic                             | Automatic + Decorators               |
| **Validation Rules**    | Basic types only                      | Rich validation constraints          |
| **Required Fields**     | Based on optional operator (`?`)      | Optional operator + decorators       |
| **String Constraints**  | None                                  | Min/max length, patterns             |
| **Number Constraints**  | None                                  | Min/max values, positive             |
| **Array Constraints**   | None                                  | Min/max items, non-empty             |
| **Inheritance**         | ✅ Supported                          | ✅ Supported                         |
| **Circular References** | ✅ Auto `$ref` generation             | ✅ Auto `$ref` generation            |
| **Use Case**            | Existing codebases, rapid prototyping | APIs with validation, robust schemas |

## ⚙️ Configuration

### Requirements

- Node.js 20.19+ or 22.12+ (the TypeScript 7 native compiler used internally does not run on older versions)
- TypeScript with minimal compiler options in `tsconfig.json`:
  ```json
  {
    "compilerOptions": {
      "experimentalDecorators": true
    }
  }
  ```

> **Note**: The `experimentalDecorators` option is only required if you plan to use class-validator decorators. Pure TypeScript classes work without special configuration.

### TypeScript Support

This library works with:

- ✅ Pure TypeScript classes (no decorators needed)
- ✅ class-validator decorated classes
- ✅ `@Expose()` and `@Exclude()` of class-transformer
- ✅ Mixed usage (some classes with decorators, some without)
- ✅ All TypeScript types: primitives, arrays, tuples, enums, literals, unions of primitives, interfaces, nested objects

### Module Compatibility

This library is **fully compatible with CommonJS and ESM**:

```typescript
// ESM (recommended)
import { transform } from 'ts-class-to-openapi'

// CommonJS
const { transform } = require('ts-class-to-openapi')
```

### Compiler Process

The TypeScript compiler runs in a separate process that is started by the first call to `transform`. It ends together with your application. To free its memory, it also ends the first time that nobody needs it for 60 seconds. Classes that were already transformed do not need it, and it starts again on demand for the new ones; from then on it keeps running.

Starting it again takes the same time as the first call. To avoid that, set `autoCleanup` (`true` by default) to `false` in the first call and it will never end before your application:

```typescript
transform(User, { autoCleanup: false })
```

The `maxCacheSize` option has no effect. It is only kept for compatibility.

The compiler is a native program, and npm installs it as an optional dependency of `typescript` for the platform where you run `npm install`. This matters when you deploy:

- Do not omit the optional dependencies (`--omit=optional`), and do not copy `node_modules` from another platform.
- If you bundle your application, `node_modules` must still have `typescript`. The simplest way is to leave this library out of the bundle, for example with `--external:ts-class-to-openapi` in esbuild.

## 🔧 Troubleshooting

### Common Issues

**Error: "Cannot find module 'ts-class-to-openapi'"**

```bash
npm install ts-class-to-openapi
```

**Error: "Cannot find module 'class-validator'"**

This dependency is only necessary for using validation decorators:

```bash
npm install class-validator
```

**Error: "Experimental decorators warning"**

Add the following configuration to the `tsconfig.json` file:

```json
{
  "compilerOptions": {
    "experimentalDecorators": true
  }
}
```

**Warning: "Class not found in any source file."**

The library looks for the class, by its name, in the files that the `tsconfig.json` of the folder where the application starts includes. If it is not there, it does not throw: it only writes this warning, and the schema accepts any object. Check that:

- The application starts in the folder that has the `tsconfig.json`
- `include` or `files` have the file that declares the class
- The source files are there: a deployment with only the compiled JavaScript does not have them

**Empty schema generated**

- For pure TypeScript classes: Verify that the class contains properties with correctly defined types
- For classes with decorators: Confirm that the class includes class-validator decorators
- Verify that the class is correctly exported and imported
- Confirm that TypeScript compilation runs without errors

**Works without decorators but wants validation?**

Pure TypeScript classes work immediately, but if you want enhanced validation schemas:

1. Install class-validator: `npm install class-validator`
2. Add decorators to the corresponding properties
3. Enable `experimentalDecorators: true` in the tsconfig.json file

## 🌟 Advanced Features

- ✅ **Native pure TypeScript support** - Compatible with any TypeScript class without requiring decorators
- ✅ **Zero runtime dependencies** - Uses TypeScript Compiler API instead of reflect-metadata
- ✅ **Optimized performance** - Singleton pattern implementation with caching system for repeated transformations
- ✅ **Class inheritance** - Automatic resolution of properties from parent classes via `extends`
- ✅ **Generics resolution** - Describes generic classes with the option `typeArguments` or a subclass, and the generic types of your code in any property
- ✅ **Circular reference handling** - Uses `$ref` for the classes that contain themselves, and returns every schema that the references need
- ✅ **Class name collision detection** - Smart property matching when multiple classes share the same name, with `filePath` disambiguation
- ✅ **Access modifier filtering** - Excludes `private` and `protected` properties from the schema
- ✅ **Nested object processing** - Automatic handling of complex relationships between objects
- ✅ **Full typed array support** - Comprehensive compatibility with arrays (`T[]` and `Array<T>`) and validation constraints
- ✅ **Union type support** - Describes every type of a union of primitives, and `null`
- ✅ **Integrated caching system** - Avoids reprocessing the same classes for as long as they exist
- ✅ **Type safety** - Complete TypeScript support with precise type definitions
- ✅ **Framework agnostic** - Compatible with any TypeScript project configuration

## 🔄 Migration Guide

### Migration from reflect-metadata Based Solutions

For projects using solutions that require `reflect-metadata`:

**Previous implementation (with reflect-metadata):**

```typescript
import 'reflect-metadata'
import { getMetadataStorage } from 'class-validator'

// Complex configuration required
const schema = transformClassToSchema(User)
```

**New implementation (with ts-class-to-openapi):**

```typescript
import { transform } from 'ts-class-to-openapi'

// Simplified API
const schema = transform(User)
```

### New Functionality: Pure TypeScript Support

The main advantage lies in the ability to transform **any TypeScript class** without requiring decorators:

**Previous limitation (mandatory decorators):**

```typescript
// This approach would NOT work with traditional solutions
class LegacyUser {
  id: number
  name: string
  email: string
}
```

**Current implementation (immediate functionality):**

```typescript
import { transform } from 'ts-class-to-openapi'

// Ready-to-use functionality
class LegacyUser {
  id: number
  name: string
  email: string
}

const schema = transform(LegacyUser) // ✅ Successful operation
```

## 📄 License

MIT
