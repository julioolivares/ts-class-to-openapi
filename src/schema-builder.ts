import type * as ts from './compiler/index.js'
import { AliasReader } from './alias-reader.js'
import { findClass } from './class-finder.js'
import { ClassMembers, readDecorators } from './class-members.js'
import { ConstantReader } from './constant-reader.js'
import { DecoratorReader } from './decorator-reader.js'
import { DecoratorWarnings } from './decorator-warnings.js'
import { EnumReader } from './enum-reader.js'
import { ExposureReader } from './exposure-reader.js'
import { GivenTypeArgumentReader } from './given-type-arguments.js'
import type { GivenTypeArguments } from './given-type-arguments.js'
import { InstanceNames } from './instance-names.js'
import { PropertyRules } from './property-rules.js'
import { SchemaReferences } from './schema-references.js'
import { createReference, findReferences, resolveUnions } from './schemas.js'
import type { Schema } from './schemas.js'
import { TransformCalls } from './transform-calls.js'
import { NO_TYPE_ARGUMENTS, TypeArgumentReader } from './type-arguments.js'
import type { DeclaredInstance, TypeArguments } from './type-arguments.js'
import { TypeComparer } from './type-comparer.js'
import { TypeSchemas } from './type-schemas.js'
import type { TypeScope } from './type-schemas.js'
import type {
  Direction,
  PropertyInfo,
  SchemaProperty,
  SchemaType,
} from './types.js'
import { isRequired, ValidationRules } from './validation-rules.js'

/** What the scopes of all the properties of one schema have in common. */
type SchemaScope = Pick<TypeScope, 'direction' | 'references' | 'isShared'>

/** The schema of a class, and the ones that it needs. */
interface BuiltSchema {
  readonly schema: SchemaType
  /**
   * The classes inside it that contain themselves, by the name that the
   * references use. There is none if it only refers to itself.
   */
  readonly schemas?: Record<string, SchemaType>
}

/**
 * Builds the schemas of the classes of one loaded project.
 *
 * It joins what the other modules know: which properties a class has, the
 * schema of their types and what their decorators change. Their caches are keyed
 * by nodes and symbols of that project, so an instance must be discarded
 * together with it.
 */
class SchemaBuilder {
  private readonly checker: ts.CachedChecker

  private readonly aliases: AliasReader

  private readonly instanceNames: InstanceNames

  private readonly sources: ts.SourceIndex

  private readonly members: ClassMembers

  private readonly comparer: TypeComparer

  private readonly transformCalls: TransformCalls

  private readonly givenTypeArguments: GivenTypeArgumentReader

  private readonly propertyRules: PropertyRules

  private readonly types: TypeSchemas

  private readonly validationRules: ValidationRules

  /** What `PropertyRules` selects in each direction, without type arguments. */
  private readonly selections = new Map<
    Direction | undefined,
    Map<ts.ClassDeclaration, readonly SchemaProperty[]>
  >()

  /**
   * @param ambiguousClasses The ones that `TransformCalls` has already warned
   * about, which the next project does not have to repeat.
   */
  constructor({ checker, sources }: ts.Project, ambiguousClasses: Set<string>) {
    this.checker = checker
    const typeArguments = new TypeArgumentReader(checker)
    const aliases = new AliasReader(checker, typeArguments)
    const constants = new ConstantReader(checker)
    const enums = new EnumReader(checker)
    // The same one for all the decorators, because it remembers its warnings
    const warnings = new DecoratorWarnings()

    this.aliases = aliases
    this.instanceNames = new InstanceNames(checker)
    this.sources = sources
    this.members = new ClassMembers(checker, sources, typeArguments)
    this.comparer = new TypeComparer(checker)
    this.transformCalls = new TransformCalls(
      checker,
      sources,
      constants,
      typeArguments,
      this.comparer,
      aliases,
      ambiguousClasses
    )
    this.givenTypeArguments = new GivenTypeArgumentReader(
      checker,
      sources,
      typeArguments
    )
    this.propertyRules = new PropertyRules(
      new ExposureReader(constants, warnings)
    )
    this.types = new TypeSchemas(
      checker,
      enums,
      aliases,
      typeArguments,
      this.comparer,
      (...args) => this.describeClass(...args)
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

  /**
   * What the type parameters of a class given to `transform` mean, according to
   * the calls in the sources.
   */
  findTypeArguments(classNode: ts.ClassDeclaration): TypeArguments {
    return this.transformCalls.findTypeArguments(classNode)
  }

  /**
   * The same, according to the option `typeArguments`.
   * @throws If they are not the ones that the class needs.
   */
  readTypeArguments(
    classNode: ts.ClassDeclaration,
    classes: readonly Function[]
  ): GivenTypeArguments {
    return this.givenTypeArguments.read(classNode, classes)
  }

  /** Builds new schemas, which share nothing with the ones built before. */
  buildSchema(
    classNode: ts.ClassDeclaration,
    typeArguments: TypeArguments,
    direction: Direction | undefined
  ): BuiltSchema {
    const main: DeclaredInstance = { declaration: classNode, typeArguments }
    const references = new SchemaReferences(
      main,
      this.checker,
      this.comparer,
      this.aliases,
      this.instanceNames
    )
    const schema = this.describeWhole([main], {
      direction,
      references,
      isShared: false,
    })

    const schemas = new Map<string, SchemaType>()
    // It grows while the schemas refer to more classes
    const names = new Set(findReferences(schema))
    for (const name of names) {
      const classes = references.get(name)?.classes
      if (!classes || classes[0] === classes.at(-1)) continue
      const described = this.describeWhole(classes, {
        direction,
        references,
        isShared: true,
      })
      schemas.set(name, described)
      for (const other of findReferences(described)) names.add(other)
    }
    return schemas.size > 0
      ? { schema, schemas: Object.fromEntries(schemas) }
      : { schema }
  }

  /**
   * Describes a class for a schema of its own.
   * @param classes The class, after the ones that contain it.
   */
  private describeWhole(
    classes: readonly DeclaredInstance[],
    scope: SchemaScope
  ): SchemaType {
    const schema = this.describeInstance({
      ...scope,
      classes,
      objects: [],
      aliases: [],
      expanded: { count: 0 },
    })
    resolveUnions(schema)
    return schema as SchemaType
  }

  /** Describes a class inside another schema, or refers to it. */
  private describeClass(
    declaration: ts.ClassDeclaration,
    typeArguments: TypeArguments,
    scope: TypeScope
  ): Schema {
    if (!declaration.name) return { type: 'object' }

    const { classes, references, isShared } = scope
    const instance: DeclaredInstance = { declaration, typeArguments }
    const repeated = this.comparer.findRepeated(instance, classes)
    if (repeated !== -1) {
      return createReference(references.getName(classes.slice(0, repeated + 1)))
    }
    const name = isShared ? references.findName(instance) : undefined
    return name
      ? createReference(name)
      : this.describeInstance({ ...scope, classes: [...classes, instance] })
  }

  /** Describes the last one of the classes of a scope. */
  private describeInstance(
    scope: Omit<TypeScope, 'typeArguments' | 'owner' | 'building' | 'instances'>
  ): Schema {
    const { declaration, typeArguments } = scope.classes.at(-1)!
    return this.describeProperties(
      declaration,
      typeArguments,
      scope.direction,
      ({ owner, typeArguments }) => ({
        ...scope,
        typeArguments,
        owner: { declaration: owner, typeArguments },
        building: declaration,
        instances: [],
      })
    )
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
    const { declaration, typeNode, checkedType, description } = property
    const schema = this.types.describe(
      { node: declaration, type: typeNode, checkedType },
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

export { SchemaBuilder, type BuiltSchema }
