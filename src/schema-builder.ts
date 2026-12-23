import type * as ts from './compiler/index.js'
import { findClass } from './class-finder.js'
import { ClassMembers, readDecorators } from './class-members.js'
import { ConstantReader } from './constant-reader.js'
import { DecoratorReader } from './decorator-reader.js'
import { DecoratorWarnings } from './decorator-warnings.js'
import { EnumReader } from './enum-reader.js'
import { ExposureReader } from './exposure-reader.js'
import { PropertyRules } from './property-rules.js'
import { createReference } from './schemas.js'
import type { Schema } from './schemas.js'
import { TransformCalls } from './transform-calls.js'
import { NO_TYPE_ARGUMENTS, TypeArgumentReader } from './type-arguments.js'
import type { TypeArguments } from './type-arguments.js'
import { TypeSchemas } from './type-schemas.js'
import type { TypeScope } from './type-schemas.js'
import type {
  Direction,
  PropertyInfo,
  SchemaProperty,
  SchemaType,
} from './types.js'
import { isRequired, ValidationRules } from './validation-rules.js'

/**
 * Builds the schemas of the classes of one loaded project.
 *
 * It joins what the other modules know: which properties a class has, the
 * schema of their types and what their decorators change. Their caches are keyed
 * by nodes and symbols of that project, so an instance must be discarded
 * together with it.
 */
class SchemaBuilder {
  private readonly sources: ts.SourceIndex

  private readonly members: ClassMembers

  private readonly transformCalls: TransformCalls

  private readonly propertyRules: PropertyRules

  private readonly types: TypeSchemas

  private readonly validationRules: ValidationRules

  /** What `PropertyRules` selects in each direction, without type arguments. */
  private readonly selections = new Map<
    Direction | undefined,
    Map<ts.ClassDeclaration, readonly SchemaProperty[]>
  >()

  constructor({ checker, sources }: ts.Project) {
    const typeArguments = new TypeArgumentReader(checker)
    const constants = new ConstantReader(checker)
    const enums = new EnumReader(checker)
    // The same one for all the decorators, because it remembers its warnings
    const warnings = new DecoratorWarnings()

    this.sources = sources
    this.members = new ClassMembers(checker, sources, typeArguments)
    this.transformCalls = new TransformCalls(sources, typeArguments)
    this.propertyRules = new PropertyRules(
      new ExposureReader(constants, warnings)
    )
    this.types = new TypeSchemas(checker, sources, enums, (...args) =>
      this.describeClass(...args)
    )
    this.validationRules = new ValidationRules(
      new DecoratorReader(constants, enums, warnings),
      enums
    )
  }

  /**
   * Finds the declaration of a runtime class.
   * @param filePath Only consider files whose path contains it, if any.
   */
  findClass(cls: Function, filePath: string): ts.ClassDeclaration | undefined {
    return findClass(this.sources, cls, filePath)
  }

  /** What the type parameters of a class given to `transform` mean. */
  findTypeArguments(
    className: string,
    classNode: ts.ClassDeclaration
  ): TypeArguments {
    return this.transformCalls.findTypeArguments(className, classNode)
  }

  /** Builds a new schema, which shares nothing with the ones built before. */
  buildSchema(
    classNode: ts.ClassDeclaration,
    typeArguments: TypeArguments,
    direction: Direction | undefined
  ): SchemaType {
    const expanded = { count: 0 }
    return this.describeProperties(
      classNode,
      typeArguments,
      direction,
      ({ owner, typeArguments }) => ({
        direction,
        typeArguments,
        owner,
        building: classNode,
        classes: new Set(),
        objects: [],
        aliases: [],
        expanded,
      })
    ) as SchemaType
  }

  /**
   * Describes a class inside another schema, or refers to it if it is one of the
   * `classes` of the scope that contain it.
   */
  private describeClass(
    declaration: ts.ClassDeclaration,
    scope: TypeScope,
    typeArguments: TypeArguments = NO_TYPE_ARGUMENTS
  ): Schema {
    if (!declaration.name) return { type: 'object' }

    const { classes } = scope
    if (classes.has(declaration)) return createReference(declaration.name.text)

    classes.add(declaration)
    const schema = this.describeProperties(
      declaration,
      typeArguments,
      scope.direction,
      ({ owner, typeArguments }) => ({
        ...scope,
        typeArguments,
        owner,
        building: declaration,
      })
    )
    classes.delete(declaration)
    return schema
  }

  /** Describes an object with the properties of a class. */
  private describeProperties(
    classNode: ts.ClassDeclaration,
    typeArguments: TypeArguments,
    direction: Direction | undefined,
    createScope: (property: PropertyInfo) => TypeScope
  ): Schema {
    const selected = this.selectProperties(classNode, typeArguments, direction)
    const properties: Record<string, Schema> = {}
    for (const property of selected) {
      properties[property.key] = this.describeProperty(
        property,
        createScope(property)
      )
    }
    const required = selected.filter(isRequired).map(({ key }) => key)

    return {
      type: 'object',
      properties,
      required: required.length ? required : undefined,
    }
  }

  private describeProperty(property: SchemaProperty, scope: TypeScope): Schema {
    const { declaration, isOptional, description } = property
    const schema = this.types.describe(
      { node: declaration, type: declaration.type, isOptional },
      scope
    )
    schema.description = description
    this.validationRules.apply(property, schema)
    return schema
  }

  /**
   * The properties of a class that are part of its schema. A class may be inside
   * many others, and without type arguments it always has the same ones.
   */
  private selectProperties(
    classNode: ts.ClassDeclaration,
    typeArguments: TypeArguments,
    direction: Direction | undefined
  ): readonly SchemaProperty[] {
    const select = (): readonly SchemaProperty[] =>
      this.propertyRules.select(
        { owner: classNode, decorators: readDecorators(classNode) },
        this.members.getMembers(classNode, typeArguments),
        direction
      )
    if (typeArguments.size > 0) return select()

    let selections = this.selections.get(direction)
    if (!selections) {
      selections = new Map()
      this.selections.set(direction, selections)
    }
    let properties = selections.get(classNode)
    if (!properties) {
      properties = select()
      selections.set(classNode, properties)
    }
    return properties
  }
}

export { SchemaBuilder }
