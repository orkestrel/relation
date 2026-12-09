// Base test setup — environment-agnostic helpers loaded first by every
// Vitest project (`setupFiles[0]`).

import type { ContractInterface, FieldPath } from '@orkestrel/contract'
import type {
	AggregateOperation,
	CursorInterface,
	DatabaseStorageInterface,
	DriverInterface,
	Key,
	OperationOptions,
	QueryInput,
	QueryInterface,
	Row,
	TableEventMap,
	TableInterface,
	TableMap,
	TableSchema,
} from '@orkestrel/database'
import type { EmitterInterface } from '@orkestrel/emitter'
import type { MatrixCase, StateScenario } from '@orkestrel/test'
import type {
	Relation,
	RelationManagerOptions,
	RelationSchema,
	RepositoryInterface,
} from '@src/core'
import { integerShape, isArray, isRecord, stringShape } from '@orkestrel/contract'
import {
	belongsTo,
	computeLinkKey,
	createRelationManager,
	hasMany,
	hasMorph,
	hasOne,
	hasThrough,
	isRelationError,
	resolveRelation,
} from '@src/core'
import {
	DatabaseError,
	createDatabase,
	createInMemoryDriver,
	isDatabaseError,
	shapeToColumnStorage,
} from '@orkestrel/database'

// ── Relation test fixtures ────────────────────────────────────────────────────
// Shared, environment-agnostic scenario builders for the `relation` module's tests —
// a `users` / `posts` schema (matching the database module's own integration
// fixtures) with a `users` → `posts` `many` relation.

/** Holds the shared `users` / `posts` shape maps for the cross-suite integration tests. */
export const INTEGRATION_TABLES = {
	users: { id: stringShape(), name: stringShape(), age: integerShape() },
	posts: { id: stringShape(), author: stringShape(), title: stringShape() },
} as const

/** Holds the shared relation map over {@link INTEGRATION_TABLES} — `users` has many `posts`. */
export const INTEGRATION_RELATIONS: RelationSchema<typeof INTEGRATION_TABLES> = {
	users: { posts: hasMany('author') },
}

/** Holds the relation loading fixture's table shapes. */
export const REPOSITORY_TABLES = {
	accounts: { id: stringShape(), name: stringShape(), classificationId: stringShape() },
	contacts: { id: stringShape(), accountId: stringShape(), email: stringShape() },
	classifications: { id: stringShape(), label: stringShape() },
	profiles: { id: stringShape(), accountId: stringShape(), bio: stringShape() },
	reps: { id: stringShape(), name: stringShape() },
	accountReps: { id: stringShape(), accountId: stringShape(), repId: stringShape() },
	notes: {
		id: stringShape(),
		entityId: stringShape(),
		entityType: stringShape(),
		body: stringShape(),
	},
}

/** Holds the registry fixture's table shapes. */
export const MANAGER_TABLES = {
	accounts: { id: stringShape(), name: stringShape() },
	contacts: { id: stringShape(), accountId: stringShape(), email: stringShape() },
}

/** Holds the registry fixture's nested relations. */
export const MANAGER_RELATIONS: RelationSchema<typeof MANAGER_TABLES> = {
	accounts: { contacts: hasMany('accountId') },
	contacts: { account: belongsTo('accountId', 'accounts') },
}

/** Holds a declared table with no relation map. */
export const LOG_TABLES = { logs: { id: stringShape(), msg: stringShape() } }

// ── Driver fault fixtures ─────────────────────────────────────────────────────

/** Injects one configured delete failure through a real driver boundary. */
export class FaultDriver implements DriverInterface {
	readonly #driver: DriverInterface
	readonly #after: number
	readonly #fault: Error
	#calls = 0

	constructor(
		driver: DriverInterface,
		after: number,
		fault = new Error('FaultDriver delete failure'),
	) {
		this.#driver = driver
		this.#after = after
		this.#fault = fault
	}

	open(schema: readonly TableSchema[]): Promise<void> {
		return this.#driver.open(schema)
	}

	close(): Promise<void> {
		return this.#driver.close()
	}

	read(table: string, key: Key): Promise<Row | undefined>
	read(table: string, keys: readonly Key[]): Promise<ReadonlyArray<Row | undefined>>
	read(
		table: string,
		keys: Key | readonly Key[],
	): Promise<Row | undefined | ReadonlyArray<Row | undefined>> {
		return isArray(keys) ? this.#driver.read(table, keys) : this.#driver.read(table, keys)
	}

	write(
		table: string,
		keys: readonly Key[],
		rows: readonly Row[],
		options?: OperationOptions,
	): Promise<void>
	write(table: string, key: Key, row: Row, options?: OperationOptions): Promise<void>
	write(
		table: string,
		keys: Key | readonly Key[],
		values: Row | readonly Row[],
		options?: OperationOptions,
	): Promise<void> {
		if (isArray(keys) && isArray(values)) return this.#driver.write(table, keys, values, options)
		if (!isArray(keys) && !isArray(values)) return this.#driver.write(table, keys, values, options)
		return Promise.reject(
			new TypeError('FaultDriver write: keys and rows must both be arrays or both be single'),
		)
	}

	insert(
		table: string,
		keys: readonly Key[],
		rows: readonly Row[],
		options?: OperationOptions,
	): Promise<void>
	insert(table: string, key: Key, row: Row, options?: OperationOptions): Promise<void>
	insert(
		table: string,
		keys: Key | readonly Key[],
		values: Row | readonly Row[],
		options?: OperationOptions,
	): Promise<void> {
		if (isArray(keys) && isArray(values)) return this.#driver.insert(table, keys, values, options)
		if (!isArray(keys) && !isArray(values)) return this.#driver.insert(table, keys, values, options)
		return Promise.reject(
			new TypeError('FaultDriver insert: keys and rows must both be arrays or both be single'),
		)
	}

	delete(table: string, key: Key, options?: OperationOptions): Promise<boolean>
	delete(
		table: string,
		keys: readonly Key[],
		options?: OperationOptions,
	): Promise<readonly boolean[]>
	delete(
		table: string,
		keys: Key | readonly Key[],
		options?: OperationOptions,
	): Promise<boolean | readonly boolean[]> {
		this.#calls += 1
		if (this.#calls >= this.#after) throw this.#fault
		return isArray(keys)
			? this.#driver.delete(table, keys, options)
			: this.#driver.delete(table, keys, options)
	}

	keys(table: string): Promise<readonly Key[]> {
		return this.#driver.keys(table)
	}

	scan(table: string): AsyncIterable<Row> {
		return this.#driver.scan(table)
	}

	clear(table: string): Promise<void> {
		return this.#driver.clear(table)
	}
}

/** Narrows a loaded relation to a record array. */
export function rows(value: unknown): readonly Row[] {
	return isArray(value) ? value.filter(isRecord) : []
}
/** Narrows a loaded relation to a record. */
export function one(value: unknown): Row {
	return isRecord(value) ? value : {}
}

// An observer that always throws, so the emitter's isolation and the manager's `repository.error`
// handler are both observable from one load.
/** Throws from a load observer to exercise listener isolation. */
export function throwLoadObserver(): void {
	throw new Error('load observer blew up')
}

/** Opens the relation-loading fixture over a real driver. */
export async function setup(
	driver: DriverInterface = createInMemoryDriver(),
	repository?: RelationManagerOptions['repository'],
) {
	const db = createDatabase({
		driver,
		tables: REPOSITORY_TABLES,
	})

	await db.table('classifications').set({ id: 'cls1', label: 'Commercial' })
	await db.table('accounts').set({ id: 'acc1', name: 'Acme', classificationId: 'cls1' })
	await db.table('accounts').set({ id: 'acc2', name: 'Beta', classificationId: 'cls1' })
	await db.table('contacts').set({ id: 'con1', accountId: 'acc1', email: 'a@x.com' })
	await db.table('contacts').set({ id: 'con2', accountId: 'acc1', email: 'b@x.com' })
	await db.table('profiles').set({ id: 'pro1', accountId: 'acc1', bio: 'hi' })
	await db.table('reps').set({ id: 'rep1', name: 'Rae' })
	await db.table('reps').set({ id: 'rep2', name: 'Bo' })
	await db.table('reps').set({ id: 'rep3', name: 'Cy' })
	await db
		.table('accountReps')
		.set({ id: computeLinkKey('acc1', 'rep1'), accountId: 'acc1', repId: 'rep1' })
	await db
		.table('accountReps')
		.set({ id: computeLinkKey('acc1', 'rep2'), accountId: 'acc1', repId: 'rep2' })
	await db.table('notes').set({ id: 'n1', entityId: 'acc1', entityType: 'account', body: 'kept' })
	await db
		.table('notes')
		.set({ id: 'n2', entityId: 'acc1', entityType: 'contact', body: 'skipped' })

	const manager = createRelationManager<typeof REPOSITORY_TABLES>({
		storage: db,
		relations: {
			accounts: {
				classification: belongsTo('classificationId', 'classifications'),
				contacts: hasMany('accountId'),
				profile: hasOne('accountId', 'profiles'),
				reps: hasThrough('accountReps', 'accountId', 'repId', 'reps'),
				notes: hasMorph('entityId', 'entityType', 'account', 'notes'),
			},
			contacts: { account: belongsTo('accountId', 'accounts') },
		},
		...(repository !== undefined ? { repository } : {}),
	})
	return { db, manager, accounts: manager.repository('accounts') }
}

/** Opens the manager registry fixture. */
export async function createManagerFixture() {
	const db = createDatabase({
		driver: createInMemoryDriver(),
		tables: MANAGER_TABLES,
	})
	await db.table('accounts').set({ id: 'acc1', name: 'Acme' })
	await db.table('accounts').set({ id: 'acc2', name: 'Beta' })
	await db.table('contacts').set({ id: 'con1', accountId: 'acc1', email: 'a@x.com' })

	const manager = createRelationManager<typeof MANAGER_TABLES>({
		storage: db,
		relations: MANAGER_RELATIONS,
	})
	return { db, manager }
}

/** Derives the real driver schema the fixture table map declares. */
export function buildFixtureSchema(): readonly TableSchema[] {
	return Object.entries(INTEGRATION_TABLES).map(([name, columns]) => ({
		name,
		primary: 'id',
		columns: Object.entries(columns).map(([column, shape]) => ({
			name: column,
			storage: shapeToColumnStorage(shape),
			optional: false,
			nullable: false,
		})),
		indexes: [],
	}))
}

/** Opens a real memory driver over the fixture schema. */
export async function openFixtureDriver() {
	const driver = createInMemoryDriver()
	await driver.open(buildFixtureSchema())
	return driver
}

/** Holds the transaction fixture's nested and custom-primary relations. */
export const STORAGE_RELATIONS = {
	accounts: {
		contacts: hasMany('accountCode'),
		reps: hasThrough('junction', 'accountCode', 'repCode', 'reps'),
	},
	contacts: { account: belongsTo('accountCode', 'accounts') },
}

/** Holds custom-primary table shapes for transaction proofs. */
export const STORAGE_TABLES = {
	accounts: { code: stringShape(), name: stringShape() },
	contacts: { id: stringShape(), accountCode: stringShape() },
	reps: { code: stringShape(), name: stringShape() },
	junction: { id: stringShape(), accountCode: stringShape(), repCode: stringShape() },
}

/** Opens custom-primary tables with derived-key junctions for scope settlement proofs. */
export async function createStorageFixture() {
	const db = createDatabase({
		driver: createInMemoryDriver(),
		tables: STORAGE_TABLES,
		primary: { accounts: 'code', reps: 'code' },
	})
	await db.table('reps').set({ code: 'r1', name: 'Rae' })
	await db.table('reps').set({ code: 'r2', name: 'Bo' })
	await db
		.table('junction')
		.set({ id: computeLinkKey('a1', 'r1'), accountCode: 'a1', repCode: 'r1' })
	await db
		.table('junction')
		.set({ id: computeLinkKey('a0', 'r2'), accountCode: 'a0', repCode: 'r2' })
	return db
}

// ── Call recording ────────────────────────────────────────────────────────────

/** Receives one table call as the table's name and the method called. */
export type TableCallHandler = (table: string, method: string) => void

/** Replaces one row a table read returns, given the table's name; a test's view of a storage. */
export type RowProjector = (table: string, row: Row) => Row

/** Represents a row a custom storage returns as a class instance rather than a plain record. */
export class EntityRow {
	readonly [column: string]: unknown

	constructor(row: Row) {
		Object.assign(this, row)
	}
}

/**
 * Records every call on a real table, then forwards it; a projector, when given, replaces each row
 * `get` and `records` return after the real read resolves.
 */
export class RecordingTable implements TableInterface {
	readonly #table: TableInterface
	readonly #record: TableCallHandler
	readonly #project: RowProjector | undefined

	constructor(table: TableInterface, record: TableCallHandler, project?: RowProjector) {
		this.#table = table
		this.#record = record
		this.#project = project
	}

	get emitter(): EmitterInterface<TableEventMap> {
		return this.#table.emitter
	}

	get name(): string {
		return this.#table.name
	}

	get primary(): string {
		return this.#table.primary
	}

	get contract(): ContractInterface<Row> {
		return this.#table.contract
	}

	get(key: Key): Promise<Row | undefined>
	get(keys: readonly Key[]): Promise<ReadonlyArray<Row | undefined>>
	async get(keys: Key | readonly Key[]): Promise<Row | undefined | ReadonlyArray<Row | undefined>> {
		this.#record(this.#table.name, 'get')
		if (isArray(keys)) {
			return (await this.#table.get(keys)).map((row) =>
				row === undefined ? undefined : this.#view(row),
			)
		}
		const row = await this.#table.get(keys)
		return row === undefined ? undefined : this.#view(row)
	}

	resolve(key: Key): Promise<Row>
	resolve(keys: readonly Key[]): Promise<readonly Row[]>
	resolve(keys: Key | readonly Key[]): Promise<Row | readonly Row[]> {
		this.#record(this.#table.name, 'resolve')
		return isArray(keys) ? this.#table.resolve(keys) : this.#table.resolve(keys)
	}

	has(key: Key): Promise<boolean>
	has(keys: readonly Key[]): Promise<readonly boolean[]>
	has(keys: Key | readonly Key[]): Promise<boolean | readonly boolean[]> {
		this.#record(this.#table.name, 'has')
		return isArray(keys) ? this.#table.has(keys) : this.#table.has(keys)
	}

	keys(): Promise<readonly Key[]> {
		this.#record(this.#table.name, 'keys')
		return this.#table.keys()
	}

	async records(input?: QueryInput, options?: OperationOptions): Promise<readonly Row[]> {
		this.#record(this.#table.name, 'records')
		return (await this.#table.records(input, options)).map((row) => this.#view(row))
	}

	count(input?: QueryInput, options?: OperationOptions): Promise<number> {
		this.#record(this.#table.name, 'count')
		return this.#table.count(input, options)
	}

	aggregate(
		operation: AggregateOperation,
		column: FieldPath,
		input?: QueryInput,
		options?: OperationOptions,
	): Promise<number | undefined> {
		this.#record(this.#table.name, 'aggregate')
		return this.#table.aggregate(operation, column, input, options)
	}

	scan(input?: QueryInput, options?: OperationOptions): AsyncIterable<Row> {
		this.#record(this.#table.name, 'scan')
		return this.#table.scan(input, options)
	}

	set(row: Row, options?: OperationOptions): Promise<Key>
	set(rows: readonly Row[], options?: OperationOptions): Promise<readonly Key[]>
	set(input: Row | readonly Row[], options?: OperationOptions): Promise<Key | readonly Key[]> {
		this.#record(this.#table.name, 'set')
		return isArray(input) ? this.#table.set(input, options) : this.#table.set(input, options)
	}

	add(row: Row, options?: OperationOptions): Promise<Key>
	add(rows: readonly Row[], options?: OperationOptions): Promise<readonly Key[]>
	add(input: Row | readonly Row[], options?: OperationOptions): Promise<Key | readonly Key[]> {
		this.#record(this.#table.name, 'add')
		return isArray(input) ? this.#table.add(input, options) : this.#table.add(input, options)
	}

	update(key: Key, changes: Partial<Row>, options?: OperationOptions): Promise<boolean>
	update(
		keys: readonly Key[],
		changes: Partial<Row>,
		options?: OperationOptions,
	): Promise<readonly boolean[]>
	update(
		keys: Key | readonly Key[],
		changes: Partial<Row>,
		options?: OperationOptions,
	): Promise<boolean | readonly boolean[]> {
		this.#record(this.#table.name, 'update')
		return isArray(keys)
			? this.#table.update(keys, changes, options)
			: this.#table.update(keys, changes, options)
	}

	remove(key: Key, options?: OperationOptions): Promise<boolean>
	remove(keys: readonly Key[], options?: OperationOptions): Promise<boolean>
	remove(keys: Key | readonly Key[], options?: OperationOptions): Promise<boolean> {
		this.#record(this.#table.name, 'remove')
		return isArray(keys) ? this.#table.remove(keys, options) : this.#table.remove(keys, options)
	}

	clear(): Promise<void> {
		this.#record(this.#table.name, 'clear')
		return this.#table.clear()
	}

	query(): QueryInterface<Row> {
		this.#record(this.#table.name, 'query')
		return this.#table.query()
	}

	cursor(): Promise<CursorInterface<Row>> {
		this.#record(this.#table.name, 'cursor')
		return this.#table.cursor()
	}

	// Apply the projector, when one was given, to one row a read returned.
	#view(row: Row): Row {
		return this.#project === undefined ? row : this.#project(this.#table.name, row)
	}
}

/** Hands out a {@link RecordingTable} over each table of a real storage. */
export class RecordingStorage implements DatabaseStorageInterface {
	readonly #storage: DatabaseStorageInterface
	readonly #record: TableCallHandler
	readonly #project: RowProjector | undefined

	constructor(storage: DatabaseStorageInterface, record: TableCallHandler, project?: RowProjector) {
		this.#storage = storage
		this.#record = record
		this.#project = project
	}

	table(name: string): TableInterface {
		return new RecordingTable(this.#storage.table(name), this.#record, this.#project)
	}
}

/** Holds the load fixture's relations: every relationship, nested both ways. */
export const LOAD_RELATIONS: RelationSchema<typeof REPOSITORY_TABLES> = {
	accounts: {
		classification: belongsTo('classificationId', 'classifications'),
		contacts: hasMany('accountId'),
		profile: hasOne('accountId', 'profiles'),
		reps: hasThrough('accountReps', 'accountId', 'repId', 'reps'),
		notes: hasMorph('entityId', 'entityType', 'account', 'notes'),
	},
	contacts: { account: belongsTo('accountId', 'accounts') },
	reps: { accounts: hasThrough('accountReps', 'repId', 'accountId', 'accounts') },
}

/**
 * Opens the loading fixture with `parents` accounts, each holding `related` rows of every
 * relationship, behind a storage that reports every table call to `record` and passes each
 * row it reads through `project` when one is given.
 */
export async function createLoadFixture(
	parents: number,
	related: number,
	record: TableCallHandler,
	driver: DriverInterface = createInMemoryDriver(),
	project?: RowProjector,
) {
	const db = createDatabase({ driver, tables: REPOSITORY_TABLES })
	const accounts = Array.from({ length: parents }, (_, index) => `acc${index}`)
	const items = Array.from({ length: related }, (_, index) => index)
	await db.table('classifications').set({ id: 'cls1', label: 'Commercial' })
	await db.table('reps').set(items.map((item) => ({ id: `rep${item}`, name: `Rep ${item}` })))
	await db
		.table('accounts')
		.set(accounts.map((id) => ({ id, name: `Account ${id}`, classificationId: 'cls1' })))
	await db
		.table('contacts')
		.set(
			accounts.flatMap((id) =>
				items.map((item) => ({ id: `${id}-con${item}`, accountId: id, email: `${item}@x.com` })),
			),
		)
	await db
		.table('profiles')
		.set(
			accounts.flatMap((id) =>
				items.map((item) => ({ id: `${id}-pro${item}`, accountId: id, bio: 'bio' })),
			),
		)
	await db.table('accountReps').set(
		accounts.flatMap((id) =>
			items.map((item) => ({
				id: computeLinkKey(id, `rep${item}`),
				accountId: id,
				repId: `rep${item}`,
			})),
		),
	)
	await db.table('notes').set(
		accounts.flatMap((id) =>
			items.map((item) => ({
				id: `${id}-note${item}`,
				entityId: id,
				entityType: 'account',
				body: 'kept',
			})),
		),
	)
	const manager = createRelationManager<TableMap>({
		storage: new RecordingStorage(db, record, project),
		relations: LOAD_RELATIONS,
	})
	return { db, keys: accounts, accounts: manager.repository('accounts') }
}

// ── Decision and transition matrix fixtures ──────────────────────────────────

/** Lists the raw input forms accepted by `resolveRelation`. */
export const RESOLUTION_INPUTS = ['string', 'array', 'descriptor'] as const

/** Lists the explicit relationship axis values evaluated in `resolution.md`. */
export const RESOLUTION_EXPLICITS = [
	'absent',
	'belongs',
	'many',
	'one',
	'through',
	'morph',
] as const

/** Lists the descriptor/shorthand completeness shapes evaluated in `resolution.md`. */
export const RESOLUTION_DETAILS = [
	'complete',
	'incomplete',
	'empty',
	'throughAndBelongs',
	'morphAndBelongs',
	'belongsAndOne',
] as const

/** Lists the junction operations evaluated in `junction.md`. */
export const JUNCTION_OPS = ['link', 'unlink', 'links'] as const

/** Lists the target relation categories evaluated in `junction.md`. */
export const JUNCTION_RELATIONS = ['through', 'direct', 'unknown'] as const

/** Lists the junction pair states evaluated in `junction.md`. */
export const JUNCTION_PAIRS = ['absent', 'present'] as const

/** Lists the storage health modes evaluated in `junction.md`. */
export const JUNCTION_STORAGES = ['clean', 'fault'] as const

/** Defines the junction pair states in `lifecycle.md`. */
export type JunctionLifecycleState = 'unlinked' | 'linked'

/** Defines the junction pair events in `lifecycle.md`. */
export type JunctionLifecycleEvent = 'link' | 'unlink'

/** Lists every junction pair state modeled in `lifecycle.md`. */
export const JUNCTION_LIFECYCLE_STATES: readonly JunctionLifecycleState[] = ['unlinked', 'linked']

/** Lists every junction pair event modeled in `lifecycle.md`. */
export const JUNCTION_LIFECYCLE_EVENTS: readonly JunctionLifecycleEvent[] = ['link', 'unlink']

/** Holds one isolated live `Repository` context for driving junction lifecycle scenarios. */
export interface JunctionLifecycleContext {
	readonly db: ReturnType<typeof createDatabase<typeof REPOSITORY_TABLES>>
	readonly accounts: RepositoryInterface<{
		readonly id: string
		readonly name: string
		readonly classificationId: string
	}>
	readonly events: string[]
	readonly outcomes: string[]
}

function observeResolutionInput(
	value: Relation,
): Readonly<{ outcome: string; relationship: string }> {
	try {
		const resolved = resolveRelation('target', value)
		return { outcome: 'resolved', relationship: resolved.relationship }
	} catch (thrown) {
		if (isRelationError(thrown) && thrown.code === 'INVALID') {
			return { outcome: 'refused', relationship: 'absent' }
		}
		throw thrown
	}
}

/** Drives every `resolveRelation` matrix case through the real resolver. */
export function buildResolutionMatrixCases(): readonly MatrixCase[] {
	const emptyArray: readonly string[] = []
	const inputs: ReadonlyArray<{
		readonly label: string
		readonly subject: { readonly input: string; readonly explicit: string; readonly detail: string }
		readonly value: Relation
	}> = [
		{
			label: 'string shorthand',
			subject: { input: 'string', explicit: 'absent', detail: 'complete' },
			value: 'classificationId',
		},
		{
			label: 'non-empty array shorthand',
			subject: { input: 'array', explicit: 'absent', detail: 'complete' },
			value: ['accountId'],
		},
		{
			label: 'empty array shorthand',
			subject: { input: 'array', explicit: 'absent', detail: 'incomplete' },
			value: emptyArray,
		},
		{
			label: 'empty descriptor',
			subject: { input: 'descriptor', explicit: 'absent', detail: 'empty' },
			value: {},
		},
		{
			label: 'explicit belongs complete',
			subject: { input: 'descriptor', explicit: 'belongs', detail: 'complete' },
			value: belongsTo('classificationId', 'classifications'),
		},
		{
			label: 'explicit belongs missing column',
			subject: { input: 'descriptor', explicit: 'belongs', detail: 'incomplete' },
			value: { relationship: 'belongs' },
		},
		{
			label: 'explicit many complete',
			subject: { input: 'descriptor', explicit: 'many', detail: 'complete' },
			value: hasMany('accountId'),
		},
		{
			label: 'explicit many missing key',
			subject: { input: 'descriptor', explicit: 'many', detail: 'incomplete' },
			value: { relationship: 'many' },
		},
		{
			label: 'explicit one complete',
			subject: { input: 'descriptor', explicit: 'one', detail: 'complete' },
			value: hasOne('accountId'),
		},
		{
			label: 'explicit one missing key',
			subject: { input: 'descriptor', explicit: 'one', detail: 'incomplete' },
			value: { relationship: 'one' },
		},
		{
			label: 'explicit through complete',
			subject: { input: 'descriptor', explicit: 'through', detail: 'complete' },
			value: hasThrough('accountReps', 'accountId', 'repId', 'reps'),
		},
		{
			label: 'explicit through missing source/target',
			subject: { input: 'descriptor', explicit: 'through', detail: 'incomplete' },
			value: { relationship: 'through', through: 'accountReps' },
		},
		{
			label: 'explicit morph complete',
			subject: { input: 'descriptor', explicit: 'morph', detail: 'complete' },
			value: hasMorph('entityId', 'entityType', 'account', 'notes'),
		},
		{
			label: 'explicit morph missing tag/label',
			subject: { input: 'descriptor', explicit: 'morph', detail: 'incomplete' },
			value: { relationship: 'morph', key: 'entityId' },
		},
		{
			label: 'inferred through beats belongs',
			subject: { input: 'descriptor', explicit: 'absent', detail: 'throughAndBelongs' },
			value: { through: 'accountReps', source: 'accountId', target: 'repId', column: 'x' },
		},
		{
			label: 'inferred morph beats belongs',
			subject: { input: 'descriptor', explicit: 'absent', detail: 'morphAndBelongs' },
			value: { tag: 'entityType', label: 'account', key: 'entityId', column: 'x' },
		},
		{
			label: 'inferred belongs beats one',
			subject: { input: 'descriptor', explicit: 'absent', detail: 'belongsAndOne' },
			value: { column: 'classificationId', key: 'accountId' },
		},
		{
			label: 'inferred one fallback',
			subject: { input: 'descriptor', explicit: 'absent', detail: 'complete' },
			value: { key: 'accountId' },
		},
	]
	return inputs.map((entry) => ({
		label: entry.label,
		subject: entry.subject,
		observed: observeResolutionInput(entry.value),
	}))
}

function throwOnJunctionOp(table: string, method: string): void {
	if (
		table === 'accountReps' &&
		(method === 'has' || method === 'add' || method === 'remove' || method === 'records')
	) {
		throw new DatabaseError('DRIVER', `Injected fault on ${table}.${method}`)
	}
}

async function observeJunctionCase(
	op: (typeof JUNCTION_OPS)[number],
	relation: (typeof JUNCTION_RELATIONS)[number],
	pair: (typeof JUNCTION_PAIRS)[number],
	storageMode: (typeof JUNCTION_STORAGES)[number],
): Promise<Readonly<{ outcome: string; code: string; emitted: string }>> {
	const db = createDatabase({ driver: createInMemoryDriver(), tables: REPOSITORY_TABLES })
	await db.table('classifications').set({ id: 'cls1', label: 'Commercial' })
	await db.table('accounts').set({ id: 'acc1', name: 'Acme', classificationId: 'cls1' })
	await db.table('reps').set({ id: 'rep1', name: 'Rae' })
	if (pair === 'present') {
		await db
			.table('accountReps')
			.set({ id: computeLinkKey('acc1', 'rep1'), accountId: 'acc1', repId: 'rep1' })
	}
	const storage: DatabaseStorageInterface =
		storageMode === 'fault' ? new RecordingStorage(db, throwOnJunctionOp) : db
	const emitted: string[] = []
	const manager = createRelationManager<TableMap>({
		storage,
		relations: {
			accounts: {
				classification: belongsTo('classificationId', 'classifications'),
				reps: hasThrough('accountReps', 'accountId', 'repId', 'reps'),
			},
		},
		repository: {
			on: {
				link: () => {
					emitted.push('link')
				},
				unlink: () => {
					emitted.push('unlink')
				},
			},
		},
	})
	const accounts = manager.repository('accounts')
	const relationName =
		relation === 'through' ? 'reps' : relation === 'direct' ? 'classification' : 'missing'
	try {
		if (op === 'link') {
			await accounts.link('acc1', relationName, 'rep1')
			return {
				outcome: emitted.length > 0 ? 'mutated' : 'noop',
				code: 'absent',
				emitted: emitted.length > 0 ? 'yes' : 'no',
			}
		}
		if (op === 'unlink') {
			await accounts.unlink('acc1', relationName, 'rep1')
			return {
				outcome: emitted.length > 0 ? 'mutated' : 'noop',
				code: 'absent',
				emitted: emitted.length > 0 ? 'yes' : 'no',
			}
		}
		await accounts.links('acc1', relationName)
		return { outcome: 'listed', code: 'absent', emitted: 'no' }
	} catch (thrown) {
		if (isRelationError(thrown) || isDatabaseError(thrown)) {
			return { outcome: 'refused', code: thrown.code, emitted: emitted.length > 0 ? 'yes' : 'no' }
		}
		throw thrown
	}
}

/** Drives every `(op, relation, pair, storage)` cell through a live `Repository`. */
export async function buildJunctionMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	for (const op of JUNCTION_OPS) {
		for (const relation of JUNCTION_RELATIONS) {
			for (const pair of JUNCTION_PAIRS) {
				for (const storage of JUNCTION_STORAGES) {
					cases.push({
						label: `${op} ${relation} ${pair} ${storage}`,
						subject: { op, relation, pair, storage },
						observed: await observeJunctionCase(op, relation, pair, storage),
					})
				}
			}
		}
	}
	return cases
}

/** Creates an isolated live `Repository` context seeded with one account and one rep. */
export async function createLifecycleContext(): Promise<JunctionLifecycleContext> {
	const db = createDatabase({ driver: createInMemoryDriver(), tables: REPOSITORY_TABLES })
	await db.table('classifications').set({ id: 'cls1', label: 'Commercial' })
	await db.table('accounts').set({ id: 'acc1', name: 'Acme', classificationId: 'cls1' })
	await db.table('reps').set({ id: 'rep1', name: 'Rae' })
	const events: string[] = []
	const manager = createRelationManager<typeof REPOSITORY_TABLES>({
		storage: db,
		relations: {
			accounts: {
				classification: belongsTo('classificationId', 'classifications'),
				reps: hasThrough('accountReps', 'accountId', 'repId', 'reps'),
			},
		},
		repository: {
			on: {
				link: () => {
					events.push('link')
				},
				unlink: () => {
					events.push('unlink')
				},
			},
		},
	})
	return {
		db,
		accounts: manager.repository('accounts'),
		events,
		outcomes: [],
	}
}

async function driveLifecycleEvent(
	context: JunctionLifecycleContext,
	event: JunctionLifecycleEvent,
): Promise<string> {
	const before = context.events.length
	if (event === 'link') {
		await context.accounts.link('acc1', 'reps', 'rep1')
	} else {
		await context.accounts.unlink('acc1', 'reps', 'rep1')
	}
	return context.events.length > before ? 'mutated' : 'noop'
}

async function observeLifecycleTransition(
	from: JunctionLifecycleState,
	event: JunctionLifecycleEvent,
): Promise<Readonly<{ to: JunctionLifecycleState; outcome: string; emitted: string }>> {
	const context = await createLifecycleContext()
	if (from === 'linked') await context.accounts.link('acc1', 'reps', 'rep1')
	context.events.length = 0
	const outcome = await driveLifecycleEvent(context, event)
	const linked = await context.accounts.links('acc1', 'reps')
	const emitted = context.events.at(-1) ?? 'absent'
	return {
		to: linked.includes('rep1') ? 'linked' : 'unlinked',
		outcome,
		emitted,
	}
}

/** Drives every `(from, event)` lifecycle pair through real `Repository` calls. */
export async function buildLifecycleMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	for (const from of JUNCTION_LIFECYCLE_STATES) {
		for (const event of JUNCTION_LIFECYCLE_EVENTS) {
			cases.push({
				label: `${from} -> ${event}`,
				subject: { from, event },
				observed: await observeLifecycleTransition(from, event),
			})
		}
	}
	return cases
}

/** Builds sequential `StateScenario` transitions proving the junction pair statechart. */
export function buildLifecycleMatrixScenarios(): ReadonlyArray<
	StateScenario<JunctionLifecycleState, JunctionLifecycleEvent, JunctionLifecycleContext>
> {
	return [
		{
			transition: {
				name: 'unlinked link enters linked',
				from: 'unlinked',
				event: 'link',
				to: 'linked',
			},
			arrange: () => {},
			act: async (context) => {
				context.outcomes.push(await driveLifecycleEvent(context, 'link'))
			},
			assert: async (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'mutated') throw new Error(`Expected mutated, got ${String(last)}`)
				if (context.events.at(-1) !== 'link') throw new Error('Expected link emission')
				const ids = await context.accounts.links('acc1', 'reps')
				if (!ids.includes('rep1')) throw new Error('Expected rep1 linked')
			},
		},
		{
			transition: {
				name: 'linked link stays linked idempotently',
				from: 'linked',
				event: 'link',
				to: 'linked',
			},
			arrange: async (context) => {
				await context.accounts.link('acc1', 'reps', 'rep1')
				context.events.length = 0
			},
			act: async (context) => {
				context.outcomes.push(await driveLifecycleEvent(context, 'link'))
			},
			assert: async (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'noop') throw new Error(`Expected noop, got ${String(last)}`)
				if (context.events.length !== 0) throw new Error('Expected no link emission on repeat')
				const ids = await context.accounts.links('acc1', 'reps')
				if (!ids.includes('rep1')) throw new Error('Expected rep1 linked')
			},
		},
		{
			transition: {
				name: 'linked unlink enters unlinked',
				from: 'linked',
				event: 'unlink',
				to: 'unlinked',
			},
			arrange: async (context) => {
				await context.accounts.link('acc1', 'reps', 'rep1')
				context.events.length = 0
			},
			act: async (context) => {
				context.outcomes.push(await driveLifecycleEvent(context, 'unlink'))
			},
			assert: async (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'mutated') throw new Error(`Expected mutated, got ${String(last)}`)
				if (context.events.at(-1) !== 'unlink') throw new Error('Expected unlink emission')
				const ids = await context.accounts.links('acc1', 'reps')
				if (ids.includes('rep1')) throw new Error('Expected rep1 unlinked')
			},
		},
		{
			transition: {
				name: 'unlinked unlink stays unlinked idempotently',
				from: 'unlinked',
				event: 'unlink',
				to: 'unlinked',
			},
			arrange: () => {},
			act: async (context) => {
				context.outcomes.push(await driveLifecycleEvent(context, 'unlink'))
			},
			assert: async (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'noop') throw new Error(`Expected noop, got ${String(last)}`)
				if (context.events.length !== 0) throw new Error('Expected no unlink emission when absent')
				const ids = await context.accounts.links('acc1', 'reps')
				if (ids.includes('rep1')) throw new Error('Expected rep1 unlinked')
			},
		},
	]
}
