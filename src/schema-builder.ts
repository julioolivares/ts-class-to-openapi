import * as ts from './compiler/index.js'
import { ConstantReader, isNothing } from './constant-reader.js'
import { PropertyRules } from './property-rules.js'
import type { Decorated } from './property-rules.js'
import {
  createReference,
  getElementSchemas,
  getSchemasOfEach,
  joinEqual,
  narrow,
  setEnum,
  setType,
  setValues,
} from './schemas.js'
import type { LiteralValue, Schema } from './schemas.js'
import {
  KEYWORD_TYPE_NAMES,
  NO_TYPE_ARGUMENTS,
  TypeSchemas,
} from './type-schemas.js'
import type { TypeArgument, TypeArguments, TypeScope } from './type-schemas.js'
import type {
  DecoratorInfo,
  Direction,
  PropertyInfo,
  SchemaProperty,
  SchemaType,
} from './types.js'
import { constants } from './transformer.fixtures.js'

const { validatorDecorators, transformerDecorators } = constants

/** What a value is according to a decorator, whatever its type is. */
const TYPES_BY_DECORATOR: ReadonlyMap<
  string,
  { readonly type: string; readonly format?: string }
> = new Map(
  [
    // Its format is not part of the schema
    { ...validatorDecorators.IsString, format: '' },
    { ...validatorDecorators.IsBoolean, format: '' },
    validatorDecorators.IsInt,
    validatorDecorators.IsNumber,
    validatorDecorators.IsDate,
    validatorDecorators.IsDateString,
    validatorDecorators.IsUrl,
    validatorDecorators.IsUUID,
  ].map(decorator => [decorator.name, decorator])
)

/** Keywords that take the value of an argument, in the order of the arguments. */
const KEYWORDS_BY_DECORATOR: ReadonlyMap<string, readonly string[]> = new Map([
  [validatorDecorators.Min.name, ['minimum']],
  [validatorDecorators.Max.name, ['maximum']],
  [validatorDecorators.MinLength.name, ['minLength']],
  [validatorDecorators.MaxLength.name, ['maxLength']],
  [validatorDecorators.Length.name, ['minLength', 'maxLength']],
  [validatorDecorators.ArrayMinSize.name, ['minItems']],
  [validatorDecorators.ArrayMaxSize.name, ['maxItems']],
])

/**
 * Flags that do not change which texts a regular expression accepts. With `v`,
 * the brackets have another syntax, as in `[a-z--b]`.
 */
const HARMLESS_FLAGS = /^[dgu]*$/

interface TransformCallIndex {
  /** Type arguments of the `transform(Foo<Bar>)` calls, by class name. */
  readonly typeArguments: Map<string, TypeArguments>
  /** Names of the classes used in a non generic `transform(Foo)` call. */
  readonly nonGeneric: Set<string>
}

/**
 * Builds the schemas of the classes of one loaded project.
 *
 * Its caches are keyed by nodes and symbols of that project, so an instance
 * must be discarded together with it.
 */
export class SchemaBuilder {
  private readonly checker: ts.CachedChecker

  private readonly sources: ts.SourceIndex

  private readonly types: TypeSchemas

  private readonly constants: ConstantReader

  private readonly rules: PropertyRules

  private readonly prefetchedFiles = new Set<ts.SourceFile>()

  private readonly classProperties = new Map<
    ts.ClassDeclaration,
    readonly PropertyInfo[]
  >()

  /** What `PropertyRules` selects in each direction, without type arguments. */
  private readonly selections = new Map<
    Direction | undefined,
    Map<ts.ClassDeclaration, readonly SchemaProperty[]>
  >()

  /** Decorators whose arguments could not be read, to say it only once. */
  private readonly unreadable = new Set<ts.Node>()

  private transformCalls: TransformCallIndex | undefined

  constructor({ checker, sources }: ts.Project) {
    this.checker = checker
    this.sources = sources
    this.constants = new ConstantReader(checker)
    this.rules = new PropertyRules(this.constants, (place, ...args) =>
      this.warnUnreadableOptions(place, ...args)
    )
    this.types = new TypeSchemas(checker, sources, (...args) =>
      this.getSchemaFromClass(...args)
    )
  }

  /**
   * Everything that a class and its parents declare, from the farthest one, also
   * what is not part of the schema on its own but has decorators that count.
   */
  private getPropertiesByClassDeclaration(
    classNode: ts.ClassDeclaration,
    visitedDeclarations: Set<ts.ClassDeclaration> = new Set<ts.ClassDeclaration>(),
    genericTypeMap: TypeArguments = NO_TYPE_ARGUMENTS
  ): readonly PropertyInfo[] {
    if (visitedDeclarations.has(classNode)) {
      return [] as PropertyInfo[]
    }

    visitedDeclarations.add(classNode)

    // if no heritage clauses, get properties directly from class
    if (!classNode.heritageClauses) {
      return this.getPropertiesByClassMembers(
        classNode.members,
        classNode,
        genericTypeMap
      )
    } // use heritage clauses to get properties from base classes
    else {
      const heritageClause = classNode.heritageClauses[0]

      if (
        heritageClause &&
        heritageClause.token === ts.SyntaxKind.ExtendsKeyword
      ) {
        const type = heritageClause.types[0]
        let properties: readonly PropertyInfo[] = []
        let baseProperties: readonly PropertyInfo[] = []

        if (!type || !ts.isExpressionWithTypeArguments(type)) {
          return [] as PropertyInfo[]
        }
        const symbol = this.checker.getSymbolAtLocation(type.expression)
        if (!symbol) return [] as PropertyInfo[]

        const realSymbol =
          symbol && symbol.flags & ts.SymbolFlags.Alias
            ? this.checker.getAliasedSymbol(symbol)
            : symbol

        const isShadowedClass =
          realSymbol.declarations[0]?.kind ===
            ts.SyntaxKind.PropertySignature &&
          this.sources.findClasses(realSymbol.name).length > 0

        const declaration = isShadowedClass
          ? this.sources.findClasses(realSymbol.name)[0]?.node
          : ts.findClassDeclaration(realSymbol)

        if (declaration) {
          baseProperties = this.getPropertiesByClassDeclaration(
            declaration,
            visitedDeclarations,
            this.createTypeArguments(
              declaration,
              type.typeArguments,
              genericTypeMap
            )
          )
        }

        properties = this.getPropertiesByClassMembers(
          classNode.members,
          classNode,
          genericTypeMap
        )

        return baseProperties.concat(properties)
      } else {
        return this.getPropertiesByClassMembers(
          classNode.members,
          classNode,
          genericTypeMap
        )
      }
    }
  }

  /**
   * Describes the properties a class declares. Classes are usually reachable
   * from many others, so the ones that do not depend on type arguments are
   * analyzed only once.
   */
  private getPropertiesByClassMembers(
    members: ts.NodeArray<ts.ClassElement>,
    parentClassNode: ts.ClassDeclaration,
    genericTypeMap: TypeArguments = NO_TYPE_ARGUMENTS
  ): readonly PropertyInfo[] {
    if (genericTypeMap.size > 0) {
      return this.analyzeClassMembers(members, parentClassNode, genericTypeMap)
    }

    let properties = this.classProperties.get(parentClassNode)
    if (!properties) {
      properties = this.analyzeClassMembers(
        members,
        parentClassNode,
        genericTypeMap
      )
      this.classProperties.set(parentClassNode, properties)
    }
    return properties
  }

  private analyzeClassMembers(
    members: ts.NodeArray<ts.ClassElement>,
    parentClassNode: ts.ClassDeclaration,
    genericTypeMap: TypeArguments
  ): PropertyInfo[] {
    this.prefetchTypes(parentClassNode)

    return members.flatMap(getAllMembers).map(declaration => ({
      name: declaration.name.text,
      declaration,
      typeArguments: genericTypeMap,
      owner: parentClassNode,
      decorators: this.extractMemberDecorators(declaration, members),
      isOptional: ts.isParameterDeclaration(declaration)
        ? !!declaration.questionToken
        : declaration.postfixToken?.kind === ts.SyntaxKind.QuestionToken,
      isHidden: ts.isHidden(declaration.modifiers),
      jsComment: ts.getJsDocText(declaration),
    }))
  }

  /** The decorators of an accessor may be written in the other one. */
  private extractMemberDecorators(
    declaration: DeclaredMember,
    members: ts.NodeArray<ts.ClassElement>
  ): DecoratorInfo[] {
    const decorators = this.extractDecorators(declaration)
    if (!ts.isGetAccessorDeclaration(declaration)) return decorators

    const setter = members
      .filter(ts.isSetAccessorDeclaration)
      .find(
        ({ name, modifiers }) =>
          hasName(name) &&
          name.text === declaration.name.text &&
          !isStatic(modifiers)
      )
    return setter
      ? [...decorators, ...this.extractDecorators(setter)]
      : decorators
  }

  /**
   * Asks for every type the class needs at once instead of one by one. The other
   * classes of the same file are included, as they tend to be used together.
   */
  private prefetchTypes(classNode: ts.ClassDeclaration): void {
    const sourceFile = classNode.getSourceFile()
    const classes = new Set([classNode])
    if (
      !sourceFile.isDeclarationFile &&
      !this.prefetchedFiles.has(sourceFile)
    ) {
      this.prefetchedFiles.add(sourceFile)
      sourceFile.statements
        .filter(ts.isClassDeclaration)
        .forEach(node => classes.add(node))
    }

    const declarations = [...classes].flatMap(({ members }) =>
      members.flatMap(getAllMembers).flatMap(node => {
        const decorators = this.extractMemberDecorators(node, members)
        const isDescribed =
          !ts.isGetAccessorDeclaration(node) ||
          decorators.some(({ name }) => name === transformerDecorators.Expose)
        return isDescribed && !ts.isHidden(node.modifiers)
          ? { node, decorators }
          : []
      })
    )
    this.types.prefetch(
      declarations.map(({ node }) => ({ node, type: node.type })),
      declarations
        .flatMap(({ decorators }) => decorators)
        .flatMap(getArgumentsWithType)
    )
  }

  /**
   * What the type parameters of a class mean.
   * @param nodes The type arguments, as they are written.
   * @param scope What the type parameters inside them mean.
   */
  private createTypeArguments(
    { typeParameters }: ts.ClassDeclaration,
    nodes: readonly (ts.TypeNode | undefined)[] = [],
    scope: TypeArguments = NO_TYPE_ARGUMENTS
  ): TypeArguments {
    // Without the text of a type there is no text of what mentions it
    const hasText = [...scope.values()].every(({ text }) => text !== undefined)
    return new Map(
      (typeParameters ?? []).flatMap(({ name }, index) => {
        const node = nodes[index]
        if (!node) return []
        const argument: TypeArgument = {
          meaning: { node },
          typeArguments: scope,
          text: hasText ? this.getTypeNodeToString(node, scope) : undefined,
        }
        return [[name.text, argument] as const]
      })
    )
  }

  private getTypeNodeToString(
    typeNode: ts.TypeNode,
    genericTypeMap: TypeArguments = NO_TYPE_ARGUMENTS
  ): string {
    if (ts.isTypeReferenceNode(typeNode)) {
      // Resolve qualified names like `mod.ClassName` — use only the rightmost identifier
      let typeName: string

      if (ts.isIdentifier(typeNode.typeName)) {
        typeName = typeNode.typeName.text
      } else {
        // ts.QualifiedName — use the rightmost identifier (e.g., mod.ClassName → ClassName)
        typeName = typeNode.typeName.right.text
      }

      const argument = genericTypeMap.get(typeName)?.text
      if (argument !== undefined) return argument

      if (typeName.toLowerCase() === 'uploadfile') {
        return 'UploadFile'
      }

      if (typeName.toLowerCase() === 'uploadfiledto') {
        return 'UploadFileDto'
      }

      if (typeNode.typeArguments && typeNode.typeArguments.length > 0) {
        // Array<T> — resolve the inner type through genericTypeMap instead of
        // calling the type-checker, which can't see through the generic param.
        if (typeName === 'Array') {
          const innerType = this.getTypeNodeToString(
            typeNode.typeArguments[0]!,
            genericTypeMap
          )
          return `${innerType}[]`
        }

        const firstTypeArg = typeNode.typeArguments[0]
        if (
          firstTypeArg &&
          ts.isTypeReferenceNode(firstTypeArg) &&
          ts.isIdentifier(firstTypeArg.typeName)
        ) {
          if (firstTypeArg.typeName.text.toLowerCase() === 'uploadfile') {
            return 'UploadFile'
          }
        }

        return this.resolveGenericType(typeNode)
      }

      return typeName
    }

    switch (typeNode.kind) {
      case ts.SyntaxKind.StringKeyword:
        return constants.jsPrimitives.String.type
      case ts.SyntaxKind.NumberKeyword:
        return constants.jsPrimitives.Number.type
      case ts.SyntaxKind.BooleanKeyword:
        return constants.jsPrimitives.Boolean.type
      case ts.SyntaxKind.ArrayType:
        const arrayType = typeNode as ts.ArrayTypeNode
        return `${this.getTypeNodeToString(
          arrayType.elementType,
          genericTypeMap
        )}[]`
      case ts.SyntaxKind.UnionType:
        // Handle union types like string | null
        const unionType = typeNode as ts.UnionTypeNode
        const types = unionType.types.map(t =>
          this.getTypeNodeToString(t, genericTypeMap)
        )
        // Filter out null and undefined, return the first meaningful type
        const meaningfulTypes = types.filter(
          t => t !== 'null' && t !== 'undefined'
        )
        if (meaningfulTypes.length > 0 && meaningfulTypes[0]) {
          return meaningfulTypes[0]
        }
        if (types.length > 0 && types[0]) {
          return types[0]
        }
        return 'object'
      default: {
        const keyword = KEYWORD_TYPE_NAMES.get(typeNode.kind)
        if (keyword) return genericTypeMap.get(keyword)?.text ?? keyword

        // depending on getText() which can fail on synthetic/detached nodes.
        // access types, type aliases, and other complex nodes reliably without
        // Use the type-checker as the primary fallback — it resolves indexed
        const resolvedType = this.checker.getTypeAtLocation(typeNode)
        const resolved = this.checker.typeToString(resolvedType)

        // Check if this is a generic type parameter we can resolve
        return genericTypeMap.get(resolved)?.text ?? resolved
      }
    }
  }

  private resolveGenericType(typeNode: ts.TypeReferenceNode): string {
    let typeName: string
    if (ts.isIdentifier(typeNode.typeName)) {
      typeName = typeNode.typeName.text
    } else {
      typeName = typeNode.typeName.right.text
    }
    const typeArguments = typeNode.typeArguments

    if (!typeArguments || typeArguments.length === 0) {
      return typeName
    }

    const type = this.checker.getTypeAtLocation(typeNode)

    // Only use the checker's resolved type if it is concrete (not 'any').
    // Using type flags instead of string matching avoids false rejections
    // for types whose names contain the substring 'any' (e.g. Company).
    if (!(type.flags & ts.TypeFlags.Any)) {
      const resolvedType = this.checker.typeToString(type)
      if (resolvedType && resolvedType !== typeName) {
        return resolvedType
      }
    }

    return typeName
  }

  private extractDecorators({
    modifiers,
  }: Pick<ts.PropertyDeclaration, 'modifiers'>): DecoratorInfo[] {
    return (modifiers ?? []).flatMap(modifier => {
      if (!ts.isDecorator(modifier)) return []
      const { expression } = modifier
      if (ts.isCallExpression(expression)) {
        return {
          name: this.getDecoratorName(expression),
          node: modifier,
          arguments: expression.arguments,
        }
      }
      return ts.isIdentifier(expression)
        ? { name: expression.text, node: modifier, arguments: [] }
        : []
    })
  }

  private getDecoratorName(callExpression: ts.CallExpression): string {
    if (ts.isIdentifier(callExpression.expression)) {
      return callExpression.expression.text
    }
    // Support namespaced decorators like @validators.IsString()
    if (ts.isPropertyAccessExpression(callExpression.expression)) {
      return callExpression.expression.name.text
    }
    return 'unknown'
  }

  /**
   * Finds the declaration of a runtime class.
   * @param filePath Only consider files whose path contains it, if any.
   */
  public findClass(
    cls: Function,
    filePath: string
  ): ts.ClassDeclaration | undefined {
    const matches = this.sources.findClasses(cls.name, filePath)

    if (matches.length > 1 && !filePath) {
      return this.findBestMatch(cls, matches)?.node
    }

    return matches[0]?.node
  }

  private findBestMatch(
    cls: Function,
    matches: readonly ts.ClassMatch[]
  ): ts.ClassMatch | undefined {
    // Extract property names from the runtime class without instantiation
    // to avoid executing potentially unsafe constructors with side effects
    const runtimeProps = this.extractRuntimePropertyNames(cls)

    let bestMatch: ts.ClassMatch | undefined
    let bestScore = -1

    for (const match of matches) {
      let score = 0
      // The hidden ones too, because they exist when the code runs
      for (const { name } of match.node.members.flatMap(getAllProperties)) {
        if (runtimeProps.has(name.text)) score++
      }
      if (score > bestScore) {
        bestScore = score
        bestMatch = match
      }
    }

    return bestMatch
  }

  /**
   * Safely extracts property names from a class constructor without instantiation.
   * Parses the class source via Function.prototype.toString() and inspects
   * the prototype for method names.
   */
  private extractRuntimePropertyNames(cls: Function): Set<string> {
    const names = new Set<string>()

    // Parse property names from the class source (safe: toString() is pure)
    try {
      const source = Function.prototype.toString.call(cls)
      // Match constructor-compiled field assignments: this.propName = ...
      const thisAssign = /this\.(\w+)\s*=/g
      let m: RegExpExecArray | null
      while ((m = thisAssign.exec(source)) !== null) {
        if (m[1]) names.add(m[1])
      }
      // Match class-field declarations in both minified and multiline output.
      // Fields appear after `}` or `;` terminators: fieldName= or fieldName; or fieldName}
      const classField = /[;}](\w+)(?=[=;}\s])/g
      while ((m = classField.exec(source)) !== null) {
        if (m[1] && !constants.JS_KEYWORDS.has(m[1])) {
          names.add(m[1])
        }
      }
    } catch {
      // toString() might be unavailable for some class types
    }

    // Include prototype members (methods, getters) — safe, no instantiation
    try {
      for (const name of Object.getOwnPropertyNames(cls.prototype)) {
        if (name !== 'constructor') names.add(name)
      }
    } catch {
      // prototype might not be accessible
    }

    return names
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
      this.rules.select(
        { owner: classNode, decorators: this.extractDecorators(classNode) },
        this.getPropertiesByClassDeclaration(
          classNode,
          undefined,
          typeArguments
        ),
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

  /** Describes an object with the properties of a class. */
  private getSchemaFromProperties(
    classNode: ts.ClassDeclaration,
    typeArguments: TypeArguments | undefined,
    direction: Direction | undefined,
    createScope: (property: PropertyInfo) => TypeScope
  ): Schema {
    const properties = this.selectProperties(
      classNode,
      typeArguments ?? NO_TYPE_ARGUMENTS,
      direction
    )
    const schema: Record<string, Schema> = {}
    const required: string[] = []

    for (const property of properties) {
      const { key, declaration, jsComment } = property
      const propertySchema = this.types.describe(
        {
          node: declaration,
          type: declaration.type,
          isOptional: property.isOptional,
        },
        createScope(property)
      )
      propertySchema.description = jsComment
      schema[key] = propertySchema

      const isOptional = this.applyDecorators(property, propertySchema)
      if (!isOptional && property.canBeRequired) required.push(key)
    }

    return {
      type: 'object',
      properties: schema,
      required: required.length ? required : undefined,
    }
  }

  private getSchemaFromClass(
    declaration: ts.ClassDeclaration,
    scope: TypeScope,
    typeArguments?: TypeArguments
  ): Schema {
    if (!declaration.name) return { type: 'object' }

    const { classes } = scope
    if (classes.has(declaration)) return createReference(declaration.name.text)

    classes.add(declaration)
    const schema = this.getSchemaFromProperties(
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

  /**
   * Names of the properties of a type, in the order that TypeScript 6 gave them.
   *
   * It only matters for objects with a spread: TypeScript 7 sorts them by the
   * position of their declarations, but before that each part of the object went
   * in front of the parts written above it.
   */
  private getPropertyNames(type: ts.Type): string[] {
    const properties = type.getProperties()
    const literal = type.getSymbol()?.valueDeclaration?.resolve()
    if (
      !literal ||
      !ts.isObjectLiteralExpression(literal) ||
      !literal.properties.some(ts.isSpreadAssignment)
    ) {
      return properties.map(({ name }) => name)
    }

    const nameByDeclaration = new Map(
      properties.map(({ name, valueDeclaration }) => [
        valueDeclaration?.resolve() as ts.Node | undefined,
        name,
      ])
    )
    let names: string[] = []
    let sinceSpread: string[] = []
    const add = (part: string[]): void => {
      names = [...new Set([...part, ...names])]
    }
    for (const node of literal.properties) {
      if (ts.isSpreadAssignment(node)) {
        add(sinceSpread)
        sinceSpread = []
        add(
          this.getPropertyNames(this.checker.getTypeAtLocation(node.expression))
        )
      } else {
        // The ones without a name here are replaced by a spread below them
        const name = nameByDeclaration.get(node)
        if (name !== undefined) sinceSpread.push(name)
      }
    }
    add(sinceSpread)
    return names
  }

  private extractValuesFromObjectLiteral(type: ts.Type): (string | number)[] {
    const values: (string | number)[] = []

    const names = this.getPropertyNames(type)
    // Without a declaration there is no value to show. That is the case of the
    // properties made by a mapped type, like the ones of `Object.freeze`, and
    // of the ones that every array has.
    const properties = type
      .getProperties()
      .flatMap(symbol => {
        const valueDeclaration = symbol.valueDeclaration?.resolve()
        return valueDeclaration ? { symbol, valueDeclaration } : []
      })
      .sort(
        (a, b) => names.indexOf(a.symbol.name) - names.indexOf(b.symbol.name)
      )
    const propertyTypes = this.checker.getTypesOfSymbols(properties)

    for (const [index, { valueDeclaration }] of properties.entries()) {
      const propType = propertyTypes[index]!

      if (propType.isStringLiteralType()) {
        values.push(propType.value)
      } else if (propType.isNumberLiteralType()) {
        values.push(propType.value)
      } else if (ts.isPropertyAssignment(valueDeclaration)) {
        // Fallback: extract value from AST initializer (for non-"as const" objects)
        const initializer = valueDeclaration.initializer
        if (ts.isStringLiteral(initializer)) {
          values.push(initializer.text)
        } else if (ts.isNumericLiteral(initializer)) {
          values.push(Number(initializer.text))
        }
      }
    }

    return values
  }

  private getEnumDecoratorValues(argument: ts.Node): LiteralValue[] {
    const type = this.checker.getTypeAtLocation(argument)

    // Handle real TypeScript enums (their symbol exports the enum members)
    const enumSymbol = type.getSymbol()
    const values = enumSymbol ? this.types.getEnumValues(enumSymbol) : []

    // Handle literal object enums (e.g., const UserType = { ADMIN: 'admin', USER: 'user' })
    return values.length > 0
      ? values
      : this.extractValuesFromObjectLiteral(type)
  }

  /**
   * Applies the decorators to the schema of the type, in the order in which they
   * are written.
   * @returns Whether the property is optional.
   */
  private applyDecorators(property: SchemaProperty, schema: Schema): boolean {
    let { isOptional } = property

    for (const decorator of property.decorators) {
      switch (decorator.name) {
        case validatorDecorators.IsNotEmpty.name:
          isOptional = false
          break
        case validatorDecorators.IsOptional.name:
          isOptional = true
          break
        case validatorDecorators.IsArray.name:
          setType(schema, validatorDecorators.IsArray.type)
          break
        case validatorDecorators.ArrayNotEmpty.name:
          setLimits(property, schema, { minItems: 1 })
          isOptional = false
          break
        default:
          this.applyTypeDecorator(property, decorator, schema)
          this.applyRuleDecorator(property, decorator, schema)
      }
    }
    joinEqual(schema)

    return isOptional
  }

  /** Decorators that say what a value is. In an array, they mean its items. */
  private applyTypeDecorator(
    property: SchemaProperty,
    decorator: DecoratorInfo,
    schema: Schema
  ): void {
    const targets = (): Schema[] =>
      schema.anyOf && this.isForEach(decorator)
        ? getSchemasOfEach(schema)
        : getElementSchemas(schema)

    const required = TYPES_BY_DECORATOR.get(decorator.name)
    if (required) {
      // Another parent already asks for something stricter
      const { IsInt, IsNumber } = validatorDecorators
      if (
        property.hasSeveralParents &&
        decorator.name === IsNumber.name &&
        property.decorators.some(({ name }) => name === IsInt.name)
      ) {
        return
      }
      targets().forEach(target =>
        setType(target, required.type, required.format)
      )
      return
    }

    switch (decorator.name) {
      case validatorDecorators.IsEmail.name: {
        const { type, format } = validatorDecorators.IsEmail
        for (const target of targets()) {
          narrow(target, type)
          target.format = format
        }
        break
      }
      case validatorDecorators.IsEnum.name: {
        const values = this.getAllowedValues(property, decorator)
        if (!values?.length) break
        // The values of an enum type were already there. The position of a key
        // is part of what the clients receive.
        const { type } = property.declaration
        if (!type || !this.types.isEnum(type)) delete schema.enum
        targets().forEach(target => setEnum(target, values))
        break
      }
      case validatorDecorators.IsIn.name: {
        const values = this.getAllowedValues(property, decorator)
        if (values?.length) {
          targets().forEach(target => setValues(target, values))
        }
        break
      }
      case validatorDecorators.IsNotIn.name: {
        const values = this.readList(property, decorator, 'not')
        if (values?.length) {
          for (const target of targets()) {
            const others = property.hasSeveralParents && target.not?.enum
            target.not = {
              enum: others ? [...new Set([...others, ...values])] : [...values],
            }
          }
        }
        break
      }
    }
  }

  /**
   * The values that `@IsIn()` or `@IsEnum()` allows. If the property has the
   * rules of several parents, only the ones that all of them allow.
   */
  private getAllowedValues(
    property: SchemaProperty,
    decorator: DecoratorInfo
  ): LiteralValue[] | undefined {
    const values = this.readAllowedValues(property, decorator)
    if (!values || !property.hasSeveralParents) return values

    const lists = property.decorators
      .filter(other => other !== decorator && hasAllowedValues(other))
      .flatMap(other => {
        const list = this.readAllowedValues(property, other)
        return list?.length ? [new Set(list)] : []
      })
    const common = values.filter(value => lists.every(list => list.has(value)))
    // Rules that contradict each other accept nothing, and an empty `enum` is
    // not valid for many tools
    return common.length > 0 ? common : values
  }

  private readAllowedValues(
    property: PropertyInfo,
    decorator: DecoratorInfo
  ): LiteralValue[] | undefined {
    const [argument] = decorator.arguments
    if (!argument) return undefined
    return decorator.name === validatorDecorators.IsIn.name ||
      ts.isArrayLiteralExpression(argument)
      ? this.readList(property, decorator, 'enum')
      : this.getEnumDecoratorValues(argument)
  }

  /** Decorators that limit a value. They mean the items only with `each`. */
  private applyRuleDecorator(
    property: SchemaProperty,
    decorator: DecoratorInfo,
    schema: Schema
  ): void {
    const { name } = decorator
    const keywords = KEYWORDS_BY_DECORATOR.get(name)
    const rules: Schema = {}

    if (keywords) {
      Object.assign(rules, this.readNumbers(property, decorator, keywords))
    } else if (name === validatorDecorators.IsPositive.name) {
      rules.exclusiveMinimum = 0
    } else if (name === validatorDecorators.Matches.name) {
      const pattern = this.readPattern(property, decorator)
      if (pattern !== undefined) rules.pattern = pattern
    }
    if (Object.keys(rules).length === 0) return

    const isListRule = keywords?.some(keyword => keyword.endsWith('Items'))
    const targets =
      !isListRule && this.isForEach(decorator)
        ? getSchemasOfEach(schema)
        : [schema]
    for (const target of targets) {
      if (rules.pattern !== undefined && target.pattern !== undefined) {
        // Every pattern has to match
        target.allOf = [...(target.allOf ?? []), { ...rules }]
      } else {
        setLimits(property, target, rules)
      }
    }
  }

  /** Whether the options of a decorator have `each: true`. */
  private isForEach({ arguments: args }: DecoratorInfo): boolean {
    const options = args.at(-1)
    return !!options && this.constants.isEnabled(options, 'each')
  }

  private readNumbers(
    property: PropertyInfo,
    decorator: DecoratorInfo,
    keywords: readonly string[]
  ): Record<string, number> {
    const numbers: Record<string, number> = {}
    const missing: string[] = []

    keywords.forEach((keyword, index) => {
      const argument = decorator.arguments[index]
      // Without a value, as in `@Length(1, undefined, { each: true })`
      if (
        !argument ||
        isNothing(argument) ||
        ts.isObjectLiteralExpression(argument)
      ) {
        return
      }
      const value = this.constants.read(argument)
      if (typeof value === 'number' && Number.isFinite(value)) {
        numbers[keyword] = value
      } else {
        missing.push(keyword)
      }
    })

    if (missing.length > 0) this.warnUnreadable(property, decorator, missing)
    return numbers
  }

  private readList(
    property: PropertyInfo,
    decorator: DecoratorInfo,
    keyword: string
  ): LiteralValue[] | undefined {
    const [argument] = decorator.arguments
    if (!argument) return undefined
    const values = this.constants.readList(argument)
    if (!values) this.warnUnreadable(property, decorator, [keyword])
    return values
  }

  private readPattern(
    property: PropertyInfo,
    decorator: DecoratorInfo
  ): string | undefined {
    const [argument, modifiers] = decorator.arguments
    if (!argument) return undefined
    const pattern = this.constants.readPattern(argument)
    if (!pattern) {
      this.warnUnreadable(property, decorator, ['pattern'])
      return undefined
    }

    // `@Matches('^a', 'i')`. A regular expression ignores these modifiers.
    const hasModifiers =
      pattern.flags === undefined &&
      modifiers &&
      !isNothing(modifiers) &&
      !ts.isObjectLiteralExpression(modifiers)
    const flags = hasModifiers
      ? this.constants.read(modifiers)
      : (pattern.flags ?? '')
    if (typeof flags === 'string' && HARMLESS_FLAGS.test(flags)) {
      return pattern.source
    }
    this.warnOnce(
      property,
      decorator,
      typeof flags === 'string'
        ? `has the flag "${flags}", which JSON Schema does not support, so ` +
            '"pattern" is omitted'
        : 'has flags that cannot be read from the source, so "pattern" is ' +
            'omitted'
    )
    return undefined
  }

  private warnUnreadable(
    property: PropertyInfo,
    decorator: DecoratorInfo,
    keywords: readonly string[]
  ): void {
    const names = keywords.map(keyword => `"${keyword}"`).join(' and ')
    this.warnOnce(
      property,
      decorator,
      'has a value that is not a constant that can be read from the source, ' +
        `so ${names} is omitted`
    )
  }

  private warnUnreadableOptions(
    place: Decorated,
    decorator: DecoratorInfo,
    options: readonly string[]
  ): void {
    const names = options.map(option => `"${option}"`).join(', ')
    this.warnOnce(
      place,
      decorator,
      'has options that are not constants that can be read from the source, ' +
        `so these are ignored: ${names}`
    )
  }

  private warnOnce(
    { owner, name }: Decorated,
    decorator: DecoratorInfo,
    problem: string
  ): void {
    if (this.unreadable.has(decorator.node)) return
    this.unreadable.add(decorator.node)
    const className = owner.name?.text ?? 'default'
    const place = name === undefined ? className : `${className}.${name}`
    console.warn(
      `[ts-class-to-openapi] ${place}: @${decorator.name}() ` + problem
    )
  }

  private getTransformCalls(): TransformCallIndex {
    return (this.transformCalls ??= this.buildTransformCallIndex())
  }

  /**
   * Scans the source files that mention `transform` and records every call of
   * the form `transform(Foo<Bar, Baz>)`, keyed by class name, so no runtime
   * stack inspection is needed. Only classes with type parameters use it.
   */
  private buildTransformCallIndex(): TransformCallIndex {
    const index: TransformCallIndex = {
      typeArguments: new Map(),
      nonGeneric: new Set(),
    }

    this.sources
      .filesCallingTransform()
      .forEach(({ fileIndex, sourceFile }) => {
        const visit = (node: ts.Node): void => {
          if (ts.isCallExpression(node) && node.arguments.length > 0) {
            const callee = node.expression
            const isTransformCall =
              (ts.isIdentifier(callee) && callee.text === 'transform') ||
              (ts.isPropertyAccessExpression(callee) &&
                callee.name.text === 'transform')

            if (isTransformCall) {
              const firstArg = node.arguments[0]!
              // transform(Foo<Bar>) — the argument is an ExpressionWithTypeArguments
              // node (kind 234) whose .expression and .typeArguments are directly
              // available via the TS public API with no casts needed.
              if (
                ts.isExpressionWithTypeArguments(firstArg) &&
                firstArg.typeArguments &&
                firstArg.typeArguments.length > 0
              ) {
                const baseExpr = firstArg.expression
                // Support both `Foo<Bar>` (Identifier) and `mod.Foo<Bar>` (PropertyAccessExpression)
                const className = ts.isIdentifier(baseExpr)
                  ? baseExpr.text
                  : ts.isPropertyAccessExpression(baseExpr)
                    ? baseExpr.name.text
                    : undefined

                if (className) {
                  const match = this.sources.findClasses(className)[0]
                  // Only classes from files loaded up to the call site count
                  const classNode =
                    match && match.fileIndex <= fileIndex
                      ? match.node
                      : undefined
                  if (classNode?.typeParameters) {
                    const typeMap = this.createTypeArguments(
                      classNode,
                      firstArg.typeArguments
                    )
                    if (typeMap.size > 0) {
                      // Key by class name — no stack trace needed at call time.
                      index.typeArguments.set(className, typeMap)
                    }
                  }
                }
              } else {
                // Non-generic transform(Foo) call — track the class name so we
                // know the index is ambiguous when both generic and non-generic
                // call sites exist for the same class.
                const className = ts.isIdentifier(firstArg)
                  ? firstArg.text
                  : ts.isPropertyAccessExpression(firstArg)
                    ? firstArg.name.text
                    : undefined
                if (className) {
                  index.nonGeneric.add(className)
                }
              }
            }
          }
          node.forEachChild(visit)
        }
        visit(sourceFile)
      })

    return index
  }

  /**
   * Type arguments to use for a class with type parameters, by parameter name.
   *
   * Strategy: if the class has type parameters with defaults (e.g. <Entity = unknown>),
   * always use the defaults. The runtime transform(cls) call erases type args,
   * so we can't distinguish transform(Foo) from transform(Foo<Bar>) at runtime.
   * Defaults are the safe choice for the non-generic case.
   *
   * If the class has type parameters WITHOUT defaults, use the call sites of
   * transform(Foo<Bar>) since the caller must always provide explicit type args.
   */
  public getTypeArguments(
    className: string,
    classNode: ts.ClassDeclaration
  ): TypeArguments {
    if (!classNode.typeParameters) return NO_TYPE_ARGUMENTS

    const calls = this.getTransformCalls()
    const indexedTypeMap = calls.typeArguments.get(className)
    const hasNonGenericCall = calls.nonGeneric.has(className)
    const allHaveDefaults = classNode.typeParameters.every(p => !!p.defaultType)

    // When both generic and non-generic call sites exist for the same class,
    // the index is ambiguous (runtime erases type args). In that case, prefer
    // type parameter defaults so the non-generic call gets correct results.
    // The generic call site resolves via the extending subclass instead.
    if (indexedTypeMap && !(hasNonGenericCall && allHaveDefaults)) {
      return indexedTypeMap
    }

    // No call-site type args, or ambiguous — use type parameter defaults
    return this.createTypeArguments(
      classNode,
      classNode.typeParameters.map(param => param.defaultType)
    )
  }

  /** Builds a new schema, which shares nothing with the ones built before. */
  public buildSchema(
    classNode: ts.ClassDeclaration,
    typeArguments: TypeArguments,
    direction: Direction | undefined
  ): SchemaType {
    const expanded = { count: 0 }
    return this.getSchemaFromProperties(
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
}

const hasAllowedValues = ({ name }: DecoratorInfo): boolean =>
  name === validatorDecorators.IsIn.name ||
  name === validatorDecorators.IsEnum.name

/** Sets the limits of a rule. The ones of several parents apply together. */
function setLimits(
  { hasSeveralParents }: SchemaProperty,
  target: Schema,
  limits: Schema
): void {
  Object.assign(
    target,
    hasSeveralParents ? getStrictest(target, limits) : limits
  )
}

/** The limits of a target and the ones of a rule, if both of them apply. */
const getStrictest = (target: Schema, rules: Schema): Schema =>
  Object.fromEntries(
    Object.entries(rules).map(([keyword, value]) => {
      const other = target[keyword]
      if (typeof value !== 'number' || typeof other !== 'number') {
        return [keyword, value]
      }
      const isMaximum = keyword.startsWith('max')
      return [keyword, Math[isMaximum ? 'min' : 'max'](value, other)]
    })
  )

type Named<T> = T & { readonly name: ts.Identifier | ts.StringLiteral }

type DeclaredProperty = Named<ts.PropertyDeclaration | ts.ParameterDeclaration>

type DeclaredMember = DeclaredProperty | Named<ts.GetAccessorDeclaration>

const hasName = (name: ts.Node): name is ts.Identifier | ts.StringLiteral =>
  ts.isIdentifier(name) || ts.isStringLiteral(name)

const isStatic = (modifiers: ts.NodeArray<ts.Node> | undefined): boolean =>
  !!modifiers?.some(({ kind }) => kind === ts.SyntaxKind.StaticKeyword)

/**
 * The properties that a member of a class declares. A constructor declares the
 * ones of its parameters with a modifier: `constructor(public id: number)`.
 */
function getAllProperties(member: ts.ClassElement): DeclaredProperty[] {
  const declarations: readonly (
    ts.PropertyDeclaration | ts.ParameterDeclaration
  )[] = ts.isConstructorDeclaration(member)
    ? member.parameters.filter(({ modifiers }) =>
        modifiers?.some(({ kind }) => PARAMETER_PROPERTY_MODIFIERS.has(kind))
      )
    : ts.isPropertyDeclaration(member)
      ? [member]
      : []
  return declarations.filter((declaration): declaration is DeclaredProperty =>
    hasName(declaration.name)
  )
}

/** The same with the getters, which only count with `@Expose()`. */
const getAllMembers = (member: ts.ClassElement): DeclaredMember[] =>
  ts.isGetAccessorDeclaration(member) &&
  hasName(member.name) &&
  !isStatic(member.modifiers)
    ? [member as DeclaredMember]
    : getAllProperties(member)

const PARAMETER_PROPERTY_MODIFIERS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.PublicKeyword,
  ts.SyntaxKind.PrivateKeyword,
  ts.SyntaxKind.ProtectedKeyword,
  ts.SyntaxKind.ReadonlyKeyword,
  ts.SyntaxKind.OverrideKeyword,
])

/** The arguments of a decorator that only the checker can understand. */
function getArgumentsWithType(decorator: DecoratorInfo): ts.Node[] {
  const { name, arguments: args } = decorator
  const count =
    name === validatorDecorators.IsEnum.name
      ? 1
      : (KEYWORDS_BY_DECORATOR.get(name)?.length ?? 0)
  return args
    .slice(0, count)
    .filter(
      node =>
        !ts.isNumericLiteral(node) &&
        !ts.isArrayLiteralExpression(node) &&
        !ts.isObjectLiteralExpression(node)
    )
}
