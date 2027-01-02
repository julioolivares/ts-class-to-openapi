import type * as ts from './compiler/index.js'
import { AliasReader } from './alias-reader.js'
import { CircularClasses } from './circular-classes.js'
import type { ClassLinks, ReachedClasses } from './circular-classes.js'
import { findClass } from './class-finder.js'
import { ClassMembers, readDecorators } from './class-members.js'
import { ConstantReader } from './constant-reader.js'
import { DecoratorReader } from './decorator-reader.js'
import { DecoratorWarnings } from './decorator-warnings.js'
import { EnumReader } from './enum-reader.js'
import { ExposureReader } from './exposure-reader.js'
import { GivenTypeArgumentReader } from './given-type-arguments.js'
import type { GivenTypeArguments } from './given-type-arguments.js'
import { InstanceKeys } from './instance-keys.js'
import { InstanceNames } from './instance-names.js'
import { PropertyRules } from './property-rules.js'
import { SchemaReferences } from './schema-references.js'
import { createReference, findReferences, resolveUnions } from './schemas.js'
import type { Schema } from './schemas.js'
import { TransformCalls } from './transform-calls.js'
import { forgetUnknownLevels, TypeArgumentReader } from './type-arguments.js'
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
type SchemaScope = Pick<
  TypeScope,
  'direction' | 'references' | 'isReferred' | 'warn' | 'onStop'
>

/** The schema of a class, and the ones that it needs. */
interface BuiltSchema {
  readonly schema: SchemaType
  /**
   * The classes inside it that contain themselves, by the name that the
   * references use. There is none if it only refers to itself.
   */
  readonly schemas?: Record<string, SchemaType>
}

/** A class with its schema, and the names of the classes that it refers to. */
interface DescribedClass extends ClassLinks {
  readonly schema: SchemaType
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
  private readonly instanceKeys: InstanceKeys

  private readonly instanceNames: InstanceNames

  private readonly circularClasses: CircularClasses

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
    const typeArguments = new TypeArgumentReader(checker)
    const aliases = new AliasReader(checker, typeArguments)
    const constants = new ConstantReader(checker)
    const enums = new EnumReader(checker)
    // The same one for all the decorators, because it remembers its warnings
    const warnings = new DecoratorWarnings()

    this.sources = sources
    this.members = new ClassMembers(checker, sources, typeArguments)
    this.comparer = new TypeComparer(checker)
    this.instanceKeys = new InstanceKeys(checker, this.comparer, aliases)
    this.instanceNames = new InstanceNames(checker)
    this.circularClasses = new CircularClasses(
      this.instanceKeys,
      (instance, direction, isFollowed) =>
        this.describeAll(
          instance,
          // Only the schemas that somebody receives have warnings
          { direction, isReferred: () => true, warn: () => {} },
          isFollowed
        )
    )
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

  /** Every class with a name that the chosen files declare. */
  findClassesIn(
    isIncluded: (fileName: string) => boolean
  ): ts.ClassDeclaration[] {
    return this.sources.findClassesIn(isIncluded)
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

  /**
   * Builds new schemas, which share nothing with the ones built before. The
   * classes that contain themselves are always a reference, and the rest are
   * described in each place that has them.
   */
  buildSchema(
    classNode: ts.ClassDeclaration,
    typeArguments: TypeArguments,
    direction: Direction | undefined
  ): BuiltSchema {
    const main: DeclaredInstance = { declaration: classNode, typeArguments }
    const { classes } = this.describeAll(main, {
      direction,
      isReferred: instance =>
        this.circularClasses.isCircular(
          forgetUnknownLevels(instance),
          direction
        ),
      warn: message => console.warn(message),
    })
    const [[, { schema }], ...others] = [...classes] as [
      [string, DescribedClass],
      ...[string, DescribedClass][],
    ]
    if (others.length === 0) return { schema }
    const schemas = others.map(([name, other]) => [name, other.schema] as const)
    return { schema, schemas: Object.fromEntries(schemas) }
  }

  /**
   * Describes a class, and then the ones that the references need, by name.
   * @param isNeeded Which of those have to be described.
   */
  private describeAll(
    main: DeclaredInstance,
    scope: Omit<SchemaScope, 'references' | 'onStop'>,
    isNeeded = (_: DeclaredInstance): boolean => true
  ): ReachedClasses<DescribedClass> {
    const references = new SchemaReferences(
      main,
      this.instanceKeys,
      this.instanceNames
    )
    const classes = new Map<string, DescribedClass>()
    let isComplete = true
    const onStop = (): void => {
      isComplete = false
    }
    // It grows while the schemas refer to more classes
    const names = new Set([references.getName([main])])
    for (const name of names) {
      const { classes: containers } = references.get(name)!
      const instance = containers.at(-1)!
      if (instance !== main && !isNeeded(instance)) continue
      const schema = this.describeWhole(containers, {
        ...scope,
        references,
        onStop,
      })
      const mentioned = findReferences(schema)
      classes.set(name, { instance, schema, mentioned })
      for (const other of mentioned) names.add(other)
    }
    return { classes, isComplete }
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
      outside: classes.length - 1,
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

    const { classes, outside, references, isReferred } = scope
    const instance: DeclaredInstance = { declaration, typeArguments }
    // The ones outside this schema do not count: it says the same in any place
    const repeated = this.comparer.findRepeated(
      instance,
      classes.slice(outside)
    )
    if (repeated !== -1) {
      const containers = classes.slice(0, outside + repeated + 1)
      return createReference(references.getName(containers))
    }
    if (isReferred(instance)) {
      const referred = [...classes, forgetUnknownLevels(instance)]
      return createReference(references.getName(referred))
    }
    return this.describeInstance({ ...scope, classes: [...classes, instance] })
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
