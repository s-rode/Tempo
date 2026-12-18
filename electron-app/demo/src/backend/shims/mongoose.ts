/**
 * A small in-memory stand-in for the part of Mongoose that Tempo's server
 * uses, so the real tRPC routers and services run unchanged in the browser
 * demo. Documents live in plain arrays per model and are deep-cloned in and
 * out, which matches how the server treats lean results and saved documents.
 *
 * Supported: schema defaults (nested objects, sub-schemas and arrays of them),
 * timestamps, toObject/toJSON transforms, the query operators and update
 * operators the server uses, upserts, sort, limit, skip and lean.
 */

type Doc = Record<string, any>
type Filter = Record<string, any>

const clone = <T>(value: T): T => (value === undefined ? value : structuredClone(value))

let idCounter = 0
const newObjectId = (): string => {
  idCounter += 1
  const time = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0')
  const random = Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')
  return (time + random + idCounter.toString(16).padStart(10, '0')).slice(0, 24)
}

// ---------------------------------------------------------------- Schema

const Mixed = Symbol('Mixed')
const ObjectIdType = Symbol('ObjectId')

export class Schema {
  static Types = { Mixed, ObjectId: ObjectIdType, String, Number, Boolean, Date }
  definition: Record<string, any>
  options: Record<string, any>
  constructor(definition: Record<string, any> = {}, options: Record<string, any> = {}) {
    this.definition = definition
    this.options = options
  }
  index(): this { return this }
  pre(): this { return this }
  post(): this { return this }
  set(key: string, value: unknown): this { this.options[key] = value; return this }
  virtual() { return { get: () => this, set: () => this } }
  plugin(): this { return this }
}

const isLeafDefinition = (def: any): boolean =>
  def instanceof Schema ||
  Array.isArray(def) ||
  typeof def === 'function' ||
  typeof def === 'symbol' ||
  (def && typeof def === 'object' && 'type' in def &&
    (typeof def.type === 'function' || typeof def.type === 'symbol' || def.type instanceof Schema ||
      Array.isArray(def.type) || typeof def.type === 'string'))

const defaultFor = (def: any): any => {
  if (def && typeof def === 'object' && !Array.isArray(def) && !(def instanceof Schema) && 'default' in def) {
    const value = typeof def.default === 'function' ? def.default() : clone(def.default)
    return value instanceof Date ? value : value
  }
  const type = def && typeof def === 'object' && !(def instanceof Schema) && !Array.isArray(def) ? def.type : def
  if (Array.isArray(type)) return []
  return undefined
}

const subSchemaOf = (def: any): Schema | Record<string, any> | null => {
  const type = def && typeof def === 'object' && !(def instanceof Schema) && !Array.isArray(def) && 'type' in def ? def.type : def
  if (type instanceof Schema) return type
  return null
}

const arrayItemSchemaOf = (def: any): Schema | Record<string, any> | null => {
  const type = def && typeof def === 'object' && !(def instanceof Schema) && !Array.isArray(def) && 'type' in def ? def.type : def
  if (!Array.isArray(type) || type.length === 0) return null
  const item = type[0]
  if (item instanceof Schema) return item
  if (item && typeof item === 'object' && !isLeafDefinition(item)) return item
  return null
}

const applyDefaults = (definition: Record<string, any>, target: Doc): Doc => {
  for (const [key, def] of Object.entries(definition)) {
    if (!isLeafDefinition(def) && def && typeof def === 'object') {
      if (target[key] === undefined || target[key] === null) target[key] = target[key] === null ? null : {}
      if (target[key]) applyDefaults(def, target[key])
      continue
    }
    if (target[key] === undefined) {
      const value = defaultFor(def)
      if (value !== undefined) target[key] = value
    }
    const sub = subSchemaOf(def)
    if (sub && target[key] && typeof target[key] === 'object')
      applyDefaults(sub instanceof Schema ? sub.definition : sub, target[key])
    const item = arrayItemSchemaOf(def)
    if (item && Array.isArray(target[key]))
      for (const element of target[key])
        if (element && typeof element === 'object')
          applyDefaults(item instanceof Schema ? item.definition : item, element)
  }
  return target
}

// ---------------------------------------------------------------- paths

const pathValues = (doc: any, path: string): any[] => {
  const parts = path.split('.')
  let current: any[] = [doc]
  for (const part of parts) {
    const next: any[] = []
    for (const value of current) {
      if (value === null || value === undefined) continue
      if (Array.isArray(value) && !/^\d+$/.test(part)) {
        for (const element of value) if (element && typeof element === 'object') next.push(element[part])
      } else next.push(value[part])
    }
    current = next
  }
  return current
}

const expand = (values: any[]): any[] => {
  const out: any[] = []
  for (const value of values) {
    if (Array.isArray(value)) out.push(value, ...value)
    else out.push(value)
  }
  return out
}

const getPath = (doc: any, path: string): any => {
  let current = doc
  for (const part of path.split('.')) {
    if (current === null || current === undefined) return undefined
    current = current[part]
  }
  return current
}

const setPath = (doc: any, path: string, value: any): void => {
  const parts = path.split('.')
  let current = doc
  for (let i = 0; i < parts.length - 1; i++) {
    if (current[parts[i]] === undefined || current[parts[i]] === null) current[parts[i]] = {}
    current = current[parts[i]]
  }
  current[parts[parts.length - 1]] = value
}

const unsetPath = (doc: any, path: string): void => {
  const parts = path.split('.')
  let current = doc
  for (let i = 0; i < parts.length - 1; i++) {
    current = current?.[parts[i]]
    if (!current) return
  }
  delete current[parts[parts.length - 1]]
}

// ---------------------------------------------------------------- matching

const normalize = (value: any): any => (value instanceof Date ? value.getTime() : value)
const equal = (a: any, b: any): boolean => {
  a = normalize(a)
  b = normalize(b)
  if (a === b) return true
  if (a === null || b === null || a === undefined || b === undefined) return (a ?? null) === (b ?? null)
  if (typeof a === 'object' && typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b)
  return String(a) === String(b) && (typeof a === 'string' || typeof b === 'string') && /^[a-f0-9]{24}$/i.test(String(a))
}

const typeMatches = (value: any, type: string | number): boolean => {
  if (type === 'string' || type === 2) return typeof value === 'string'
  if (type === 'number' || type === 'double' || type === 1) return typeof value === 'number'
  if (type === 'bool' || type === 8) return typeof value === 'boolean'
  if (type === 'null' || type === 10) return value === null
  if (type === 'array' || type === 4) return Array.isArray(value)
  if (type === 'object' || type === 3) return value !== null && typeof value === 'object' && !Array.isArray(value)
  return false
}

const compare = (a: any, b: any): number => {
  a = normalize(a)
  b = normalize(b)
  if (a === b) return 0
  if (a === undefined || a === null) return -1
  if (b === undefined || b === null) return 1
  return a < b ? -1 : 1
}

const matchCondition = (values: any[], condition: any, rawValues: any[]): boolean => {
  const isOperatorObject =
    condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof Date) &&
    !(condition instanceof RegExp) && Object.keys(condition).some((key) => key.startsWith('$'))
  if (condition instanceof RegExp) return values.some((value) => typeof value === 'string' && condition.test(value))
  if (!isOperatorObject) {
    if (values.length === 0) return condition === null || condition === undefined
    return values.some((value) => equal(value, condition))
  }
  return Object.entries(condition).every(([op, operand]: [string, any]) => {
    switch (op) {
      case '$eq': return values.some((value) => equal(value, operand)) || (values.length === 0 && operand == null)
      case '$ne': return !values.some((value) => equal(value, operand)) && !(values.length === 0 && operand == null)
      case '$in': return (operand as any[]).some((candidate) =>
        candidate instanceof RegExp
          ? values.some((value) => typeof value === 'string' && candidate.test(value))
          : values.some((value) => equal(value, candidate)) || (values.length === 0 && candidate == null))
      case '$nin': return !(operand as any[]).some((candidate) => values.some((value) => equal(value, candidate)))
      case '$gt': return values.some((value) => value !== undefined && value !== null && compare(value, operand) > 0)
      case '$gte': return values.some((value) => value !== undefined && value !== null && compare(value, operand) >= 0)
      case '$lt': return values.some((value) => value !== undefined && value !== null && compare(value, operand) < 0)
      case '$lte': return values.some((value) => value !== undefined && value !== null && compare(value, operand) <= 0)
      case '$exists': return operand ? rawValues.some((value) => value !== undefined) : rawValues.every((value) => value === undefined)
      case '$type': return values.some((value) => typeMatches(value, operand))
      case '$regex': {
        const regex = operand instanceof RegExp ? operand : new RegExp(operand, condition.$options || '')
        return values.some((value) => typeof value === 'string' && regex.test(value))
      }
      case '$options': return true
      case '$size': return rawValues.some((value) => Array.isArray(value) && value.length === operand)
      case '$elemMatch': return rawValues.some((value) => Array.isArray(value) && value.some((element) => matches(element, operand)))
      case '$not': return !matchCondition(values, operand, rawValues)
      default: return true
    }
  })
}

export const matches = (doc: Doc, filter: Filter = {}): boolean => {
  for (const [key, condition] of Object.entries(filter || {})) {
    if (key === '$or') { if (!(condition as Filter[]).some((sub) => matches(doc, sub))) return false; continue }
    if (key === '$and') { if (!(condition as Filter[]).every((sub) => matches(doc, sub))) return false; continue }
    if (key === '$nor') { if ((condition as Filter[]).some((sub) => matches(doc, sub))) return false; continue }
    if (key === '$text' || key === '$where' || key === '$comment') continue
    const raw = pathValues(doc, key)
    if (!matchCondition(expand(raw), condition, raw)) return false
  }
  return true
}

// ---------------------------------------------------------------- updates

const hasOperators = (update: Doc) => Object.keys(update).some((key) => key.startsWith('$'))

const resolvePositional = (doc: Doc, filter: Filter, path: string): string => {
  if (!path.includes('.$')) return path
  const [arrayPath, rest] = path.split('.$')
  const array = getPath(doc, arrayPath)
  if (!Array.isArray(array)) return path.replace('.$', '.0')
  const elementFilters = Object.entries(filter)
    .filter(([key]) => key.startsWith(arrayPath + '.'))
    .map(([key, value]) => [key.slice(arrayPath.length + 1), value] as const)
  let index = array.findIndex((element) => elementFilters.every(([sub, value]) => matches(element, { [sub]: value })))
  if (index < 0) {
    const elemMatch = filter[arrayPath]?.$elemMatch
    if (elemMatch) index = array.findIndex((element) => matches(element, elemMatch))
  }
  return `${arrayPath}.${Math.max(0, index)}${rest}`
}

const applyUpdate = (doc: Doc, update: Doc, filter: Filter, inserting: boolean): void => {
  if (Array.isArray(update)) throw new Error('Aggregation pipeline updates are not supported in the demo.')
  if (!hasOperators(update)) update = { $set: update }
  for (const [op, fields] of Object.entries(update)) {
    for (const [rawPath, value] of Object.entries(fields as Doc)) {
      const path = resolvePositional(doc, filter, rawPath)
      switch (op) {
        case '$set': setPath(doc, path, clone(value)); break
        case '$setOnInsert': if (inserting) setPath(doc, path, clone(value)); break
        case '$unset': unsetPath(doc, path); break
        case '$inc': setPath(doc, path, (Number(getPath(doc, path)) || 0) + Number(value)); break
        case '$max': if (getPath(doc, path) === undefined || compare(value, getPath(doc, path)) > 0) setPath(doc, path, clone(value)); break
        case '$min': if (getPath(doc, path) === undefined || compare(value, getPath(doc, path)) < 0) setPath(doc, path, clone(value)); break
        case '$push': {
          const array = getPath(doc, path) || []
          const items = value && typeof value === 'object' && '$each' in value ? value.$each : [value]
          array.push(...clone(items))
          if (value && typeof value === 'object' && typeof value.$slice === 'number') {
            const slice = value.$slice
            setPath(doc, path, slice < 0 ? array.slice(slice) : array.slice(0, slice))
          } else setPath(doc, path, array)
          break
        }
        case '$addToSet': {
          const array = getPath(doc, path) || []
          const items = value && typeof value === 'object' && '$each' in value ? value.$each : [value]
          for (const item of items) if (!array.some((existing: any) => equal(existing, item))) array.push(clone(item))
          setPath(doc, path, array)
          break
        }
        case '$pull': {
          const array = getPath(doc, path)
          if (!Array.isArray(array)) break
          setPath(doc, path, array.filter((element) =>
            value && typeof value === 'object' && !Array.isArray(value)
              ? !(typeof element === 'object' ? matches(element, value) : matchCondition([element], value, [element]))
              : !equal(element, value)))
          break
        }
        case '$currentDate': setPath(doc, path, new Date()); break
        default: break
      }
    }
  }
}

const seedFromFilter = (filter: Filter): Doc => {
  const doc: Doc = {}
  for (const [key, value] of Object.entries(filter || {})) {
    if (key.startsWith('$')) continue
    if (value && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value)) {
      if ('$eq' in value) setPath(doc, key, clone(value.$eq))
      continue
    }
    if (!key.includes('.')) setPath(doc, key, clone(value))
  }
  return doc
}

// ---------------------------------------------------------------- documents

const DOC_META = Symbol('demoDocument')

const projectDoc = (doc: Doc, projection: any): Doc => {
  if (!projection) return doc
  let fields: string[] = []
  if (typeof projection === 'string') fields = projection.split(/\s+/).filter(Boolean)
  else if (Array.isArray(projection)) fields = projection
  else fields = Object.entries(projection).map(([key, value]) => (value ? key : '-' + key))
  const excluded = fields.filter((field) => field.startsWith('-')).map((field) => field.slice(1))
  const included = fields.filter((field) => !field.startsWith('-') && !field.startsWith('+'))
  if (included.length === 0) {
    const copy = clone(doc)
    for (const field of excluded) if (field !== '_id') unsetPath(copy, field)
    return copy
  }
  const out: Doc = { _id: doc._id }
  for (const field of included) {
    const value = getPath(doc, field)
    if (value === undefined) continue
    const top = field.split('.')[0]
    if (field.includes('.') && Array.isArray(doc[top])) {
      // Keep array element structure for projections like tasks.goalId.
      out[top] = clone(doc[top])
      continue
    }
    setPath(out, field, clone(value))
  }
  return out
}

// ---------------------------------------------------------------- model

type ModelClass = ((data?: Doc) => any) & Record<string, any>

const registry: Record<string, ModelClass> = {}
const stores: Record<string, Doc[]> = {}
const listeners = new Set<(modelName: string) => void>()

export const demoStore = {
  stores,
  onChange(listener: (modelName: string) => void) { listeners.add(listener); return () => listeners.delete(listener) },
  dump(): Record<string, Doc[]> { return clone(stores) },
  load(data: Record<string, Doc[]>) {
    for (const key of Object.keys(stores)) stores[key].length = 0
    for (const [key, docs] of Object.entries(data)) {
      if (!stores[key]) stores[key] = []
      stores[key].push(...clone(docs))
    }
  }
}

const notify = (name: string) => { for (const listener of listeners) listener(name) }

class Query<T = any> implements PromiseLike<T> {
  private sortSpec: Record<string, number> | null = null
  private limitCount: number | null = null
  private skipCount = 0
  private isLean = false
  private projection: any = null
  constructor(
    private readonly model: ModelClass,
    private readonly run: (q: Query<T>) => { docs: Doc[]; single: boolean; raw?: any }
  ) {}
  sort(spec: any) {
    if (typeof spec === 'string')
      this.sortSpec = Object.fromEntries(spec.split(/\s+/).filter(Boolean).map((key) => (key.startsWith('-') ? [key.slice(1), -1] : [key, 1])))
    else this.sortSpec = spec
    return this
  }
  limit(count: number) { this.limitCount = count; return this }
  skip(count: number) { this.skipCount = count; return this }
  lean() { this.isLean = true; return this }
  select(projection: any) { this.projection = projection; return this }
  session() { return this }
  hint() { return this }
  maxTimeMS() { return this }
  collation() { return this }
  setOptions() { return this }
  populate() { return this }
  orFail() { return this }
  exec(): Promise<T> { return Promise.resolve().then(() => this.resolve()) }
  then<A = T, B = never>(onfulfilled?: ((value: T) => A | PromiseLike<A>) | null, onrejected?: ((reason: any) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return this.exec().then(onfulfilled, onrejected)
  }
  catch(onrejected: (reason: any) => any) { return this.exec().catch(onrejected) }
  finally(callback: () => void) { return this.exec().finally(callback) }
  /** Internal: order and window matching documents. */
  window(docs: Doc[]): Doc[] {
    let out = docs
    if (this.sortSpec) {
      const spec = Object.entries(this.sortSpec)
      out = [...out].sort((a, b) => {
        for (const [key, direction] of spec) {
          const result = compare(getPath(a, key), getPath(b, key))
          if (result !== 0) return result * (Number(direction) < 0 ? -1 : 1)
        }
        return 0
      })
    }
    if (this.skipCount) out = out.slice(this.skipCount)
    if (this.limitCount !== null && this.limitCount > 0) out = out.slice(0, this.limitCount)
    return out
  }
  private resolve(): T {
    const { docs, single, raw } = this.run(this)
    if (raw !== undefined) return raw
    const shaped = docs.map((doc) => {
      const projected = projectDoc(doc, this.projection)
      return this.isLean ? clone(projected) : hydrate(this.model, clone(projected), false)
    })
    return (single ? shaped[0] ?? null : shaped) as T
  }
}

const transformFor = (model: ModelClass, kind: 'toObject' | 'toJSON') => model.schema.options?.[kind]?.transform

function hydrate(model: ModelClass, data: Doc, isNew: boolean): any {
  const doc = data as any
  const modified = new Set<string>()
  Object.defineProperty(doc, DOC_META, { value: { model, isNew }, enumerable: false, writable: true })
  const define = (name: string, value: any) =>
    Object.defineProperty(doc, name, { value, enumerable: false, writable: true, configurable: true })
  if (doc._id === undefined) doc._id = newObjectId()
  if (!('id' in doc)) Object.defineProperty(doc, 'id', { get: () => String(doc._id), enumerable: false, configurable: true })
  define('save', async () => {
    const store = stores[model.modelName]
    const plain = toPlain(doc)
    if (model.schema.options?.timestamps) {
      plain.updatedAt = new Date()
      if (!plain.createdAt) plain.createdAt = plain.updatedAt
      doc.updatedAt = plain.updatedAt
      doc.createdAt = plain.createdAt
    }
    const index = store.findIndex((existing) => equal(existing._id, plain._id))
    if (index >= 0) store[index] = plain
    else store.push(plain)
    doc[DOC_META].isNew = false
    notify(model.modelName)
    return doc
  })
  define('toObject', (options?: any) => {
    const plain = toPlain(doc)
    const transform = transformFor(model, 'toObject')
    return transform && options?.transform !== false ? transform(doc, plain, options) ?? plain : plain
  })
  define('toJSON', (options?: any) => {
    const plain = toPlain(doc)
    const transform = transformFor(model, 'toJSON')
    return transform ? transform(doc, plain, options) ?? plain : plain
  })
  define('markModified', (path: string) => { modified.add(path) })
  define('isModified', (path?: string) => (path ? modified.has(path) : modified.size > 0))
  define('get', (path: string) => getPath(doc, path))
  define('set', (path: string | Doc, value?: any) => {
    if (typeof path === 'string') setPath(doc, path, value)
    else Object.assign(doc, path)
    return doc
  })
  define('validate', async () => undefined)
  define('deleteOne', async () => {
    const store = stores[model.modelName]
    const index = store.findIndex((existing) => equal(existing._id, doc._id))
    if (index >= 0) store.splice(index, 1)
    notify(model.modelName)
    return { deletedCount: index >= 0 ? 1 : 0 }
  })
  define('$isNew', isNew)
  define('isNew', isNew)
  return doc
}

const toPlain = (doc: Doc): Doc => {
  const out: Doc = {}
  for (const key of Object.keys(doc)) out[key] = clone(doc[key])
  return out
}

const prepareNew = (model: ModelClass, data: Doc): Doc => {
  const doc = clone(data || {})
  applyDefaults(model.schema.definition, doc)
  if (doc._id === undefined) doc._id = newObjectId()
  if (model.schema.options?.timestamps) {
    const now = new Date()
    doc.createdAt = doc.createdAt || now
    doc.updatedAt = doc.updatedAt || now
  }
  return doc
}

export function model(name: string, schema: Schema): ModelClass {
  if (registry[name]) return registry[name]
  if (!stores[name]) stores[name] = []
  const store = () => stores[name]
  const Model: any = function (this: any, data?: Doc) {
    return hydrate(Model, prepareNew(Model, data || {}), true)
  }
  Model.modelName = name
  Model.schema = schema
  Model.collection = { name: name.toLowerCase() + 's' }
  Model.db = {}

  const findMatching = (filter: Filter) => store().filter((doc) => matches(doc, filter))
  const touch = (doc: Doc) => { if (schema.options?.timestamps) doc.updatedAt = new Date() }

  Model.find = (filter: Filter = {}, projection?: any) => {
    const query: Query = new Query(Model, (q) => ({ docs: q.window(findMatching(filter)), single: false }))
    if (projection) query.select(projection)
    return query
  }
  Model.findOne = (filter: Filter = {}, projection?: any) => {
    const query: Query = new Query(Model, (q) => ({ docs: q.window(findMatching(filter)).slice(0, 1), single: true }))
    if (projection) query.select(projection)
    return query
  }
  Model.findById = (id: any, projection?: any) => Model.findOne({ _id: id === undefined || id === null ? '__none__' : String(id) }, projection)
  Model.exists = (filter: Filter) =>
    new Query(Model, () => { const doc = findMatching(filter)[0]; return { docs: [], single: true, raw: doc ? { _id: doc._id } : null } })
  Model.countDocuments = (filter: Filter = {}) => new Query(Model, () => ({ docs: [], single: true, raw: findMatching(filter).length }))
  Model.estimatedDocumentCount = () => new Query(Model, () => ({ docs: [], single: true, raw: store().length }))
  Model.distinct = (field: string, filter: Filter = {}) =>
    new Query(Model, () => ({ docs: [], single: true, raw: [...new Set(expand(findMatching(filter).flatMap((doc) => pathValues(doc, field))))] }))

  const upsertOne = (filter: Filter, update: Doc, options: Doc = {}) => {
    const existing = findMatching(filter)
    let target = existing[0]
    let before: Doc | null = target ? clone(target) : null
    let upserted: any = null
    if (target) {
      applyUpdate(target, update, filter, false)
      touch(target)
    } else if (options.upsert) {
      const seeded = seedFromFilter(filter)
      applyUpdate(seeded, update, filter, true)
      target = prepareNew(Model, seeded)
      store().push(target)
      upserted = target._id
      before = null
    }
    if (target || upserted) notify(name)
    return { target, before, upserted, matched: existing.length }
  }

  Model.updateOne = (filter: Filter, update: Doc, options: Doc = {}) =>
    new Query(Model, () => {
      const result = upsertOne(filter, update, options)
      return { docs: [], single: true, raw: { acknowledged: true, matchedCount: result.matched ? 1 : 0, modifiedCount: result.matched ? 1 : 0, upsertedCount: result.upserted ? 1 : 0, upsertedId: result.upserted } }
    })
  Model.updateMany = (filter: Filter, update: Doc, options: Doc = {}) =>
    new Query(Model, () => {
      const docs = findMatching(filter)
      for (const doc of docs) { applyUpdate(doc, update, filter, false); touch(doc) }
      if (docs.length === 0 && options.upsert) upsertOne(filter, update, options)
      if (docs.length) notify(name)
      return { docs: [], single: true, raw: { acknowledged: true, matchedCount: docs.length, modifiedCount: docs.length } }
    })
  Model.findOneAndUpdate = (filter: Filter, update: Doc, options: Doc = {}) =>
    new Query(Model, () => {
      const result = upsertOne(filter, update, options)
      const after = options.new || options.returnDocument === 'after' || options.returnOriginal === false
      const doc = after ? result.target : result.before
      return { docs: doc ? [doc] : [], single: true }
    })
  Model.findByIdAndUpdate = (id: any, update: Doc, options: Doc = {}) => Model.findOneAndUpdate({ _id: String(id) }, update, options)
  Model.findOneAndDelete = (filter: Filter) =>
    new Query(Model, () => {
      const doc = findMatching(filter)[0]
      if (doc) { store().splice(store().indexOf(doc), 1); notify(name) }
      return { docs: doc ? [doc] : [], single: true }
    })
  Model.findByIdAndDelete = (id: any) => Model.findOneAndDelete({ _id: String(id) })
  Model.deleteOne = (filter: Filter) =>
    new Query(Model, () => {
      const doc = findMatching(filter)[0]
      if (doc) { store().splice(store().indexOf(doc), 1); notify(name) }
      return { docs: [], single: true, raw: { acknowledged: true, deletedCount: doc ? 1 : 0 } }
    })
  Model.deleteMany = (filter: Filter = {}) =>
    new Query(Model, () => {
      const docs = findMatching(filter)
      stores[name] = store().filter((doc) => !docs.includes(doc))
      if (docs.length) notify(name)
      return { docs: [], single: true, raw: { acknowledged: true, deletedCount: docs.length } }
    })
  Model.create = async (data: Doc | Doc[]) => {
    if (Array.isArray(data)) return Promise.all(data.map((item) => Model.create(item)))
    const doc = Model(data)
    await doc.save()
    return doc
  }
  Model.insertMany = async (data: Doc[]) => Promise.all(data.map((item) => Model.create(item)))
  Model.bulkWrite = async (operations: Doc[]) => {
    for (const operation of operations) {
      if (operation.updateOne) await Model.updateOne(operation.updateOne.filter, operation.updateOne.update, operation.updateOne)
      else if (operation.updateMany) await Model.updateMany(operation.updateMany.filter, operation.updateMany.update, operation.updateMany)
      else if (operation.insertOne) await Model.create(operation.insertOne.document)
      else if (operation.deleteOne) await Model.deleteOne(operation.deleteOne.filter)
      else if (operation.deleteMany) await Model.deleteMany(operation.deleteMany.filter)
      else if (operation.replaceOne) {
        await Model.deleteOne(operation.replaceOne.filter)
        await Model.create({ ...operation.replaceOne.replacement })
      }
    }
    return { ok: 1 }
  }
  Model.aggregate = () => new Query(Model, () => ({ docs: [], single: false, raw: [] }))
  Model.init = async () => undefined
  Model.createIndexes = async () => undefined
  Model.syncIndexes = async () => undefined
  Model.on = () => Model
  registry[name] = Model
  return Model
}

export const isValidObjectId = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value)
const ObjectId: any = function ObjectId(value?: string) { return value ? String(value) : newObjectId() }
ObjectId.isValid = isValidObjectId
export const Types = { ObjectId, Mixed }
export const models = registry
export const connection = { readyState: 1, on: () => undefined, once: () => undefined, db: null }
export const mongo = {}

const mongoose = {
  Schema,
  model,
  models,
  Types,
  isValidObjectId,
  connection,
  mongo,
  connect: async () => mongoose,
  disconnect: async () => undefined,
  set: () => mongoose
}

export default mongoose
