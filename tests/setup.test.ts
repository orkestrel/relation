import type { Row } from '@orkestrel/database'
import { compileGuard } from '@orkestrel/contract'
import { createDatabase, createInMemoryDriver, shapeToColumnStorage } from '@orkestrel/database'
import { createRecorder } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import {
	EntityRow,
	FaultDriver,
	INTEGRATION_RELATIONS,
	INTEGRATION_TABLES,
	RecordingStorage,
	RecordingTable,
	buildFixtureSchema,
	buildJunctionMatrixCases,
	buildLifecycleMatrixCases,
	buildLifecycleMatrixScenarios,
	buildResolutionMatrixCases,
	createLifecycleContext,
	createLoadFixture,
	createManagerFixture,
	createStorageFixture,
	one,
	openFixtureDriver,
	rows,
	setup,
	throwLoadObserver,
} from './setup.js'

// The base test setup module's proof (`tests/setup.ts`). Its subject is the exported test
// infrastructure the workspace's suites rely on — the fixture shape maps and the
// fault-injecting driver boundary — never the relation behavior those suites assert.
// `tests/setup.ts` is host-independent, so every contract here is reachable from the
// Node-hosted `setup` project.
//
// Each expectation arrives by a route `tests/setup.ts` does not share: a column's contract
// is read back through the compiled guard rather than through the shape builder that
// declared it, and every driver assertion reads the WRAPPED driver directly so nothing the
// wrapper holds itself can satisfy it.

describe('INTEGRATION_TABLES', () => {
	it('admits the fixture row values the consuming suites write', () => {
		const { age, id, name } = INTEGRATION_TABLES.users
		const { author, title } = INTEGRATION_TABLES.posts
		expect(compileGuard(id)('u1')).toBe(true)
		expect(compileGuard(name)('Ada')).toBe(true)
		expect(compileGuard(age)(36)).toBe(true)
		expect(compileGuard(author)('u1')).toBe(true)
		expect(compileGuard(title)('First')).toBe(true)
	})

	it('refuses a value of the wrong column type', () => {
		const { age, id } = INTEGRATION_TABLES.users
		expect(compileGuard(id)(1)).toBe(false)
		expect(compileGuard(age)('36')).toBe(false)
		expect(compileGuard(age)(36.5)).toBe(false)
	})

	it('declares a schema a real driver opens and stores rows against', async () => {
		const driver = await openFixtureDriver()
		await driver.insert('users', 'u1', { id: 'u1', name: 'Ada', age: 36 })
		await driver.insert('posts', 'p1', { id: 'p1', author: 'u1', title: 'First' })
		expect(await driver.read('users', 'u1')).toEqual({ id: 'u1', name: 'Ada', age: 36 })
		expect(await driver.keys('posts')).toEqual(['p1'])
		await driver.close()
	})
})

describe('INTEGRATION_RELATIONS', () => {
	it('declares the users to posts relation the consuming suites load', () => {
		expect(Object.keys(INTEGRATION_RELATIONS.users ?? {})).toContain('posts')
	})

	it('keys that relation on a posts column matching the users primary key', () => {
		const relation = INTEGRATION_RELATIONS.users?.posts
		expect(relation).toEqual({ relationship: 'many', key: 'author' })
		expect(shapeToColumnStorage(INTEGRATION_TABLES.posts.author)).toBe(
			shapeToColumnStorage(INTEGRATION_TABLES.users.id),
		)
	})
})

describe('FaultDriver', () => {
	it('forwards every operation other than delete to the wrapped driver', async () => {
		const inner = await openFixtureDriver()
		const faulted = new FaultDriver(inner, 1)
		await faulted.insert('users', 'u1', { id: 'u1', name: 'Ada', age: 36 })
		await faulted.write('posts', 'p1', { id: 'p1', author: 'u1', title: 'First' })
		expect(await inner.read('users', 'u1')).toEqual({ id: 'u1', name: 'Ada', age: 36 })
		expect(await inner.keys('posts')).toEqual(['p1'])
		expect(await faulted.read('posts', 'p1')).toEqual({
			id: 'p1',
			author: 'u1',
			title: 'First',
		})
		expect(await faulted.keys('users')).toEqual(['u1'])
		const scanned: Row[] = []
		for await (const row of faulted.scan('posts')) {
			scanned.push(row)
		}
		expect(scanned).toEqual([{ id: 'p1', author: 'u1', title: 'First' }])
		await faulted.insert(
			'users',
			['u2', 'u3'],
			[
				{ id: 'u2', name: 'Bo', age: 40 },
				{ id: 'u3', name: 'Cy', age: 41 },
			],
		)
		expect(await inner.read('users', ['u2', 'u3'])).toEqual([
			{ id: 'u2', name: 'Bo', age: 40 },
			{ id: 'u3', name: 'Cy', age: 41 },
		])
		await faulted.clear('users')
		expect(await inner.keys('users')).toEqual([])
		await faulted.close()
	})

	it('forwards each delete before the configured one and removes the row', async () => {
		const inner = await openFixtureDriver()
		await inner.insert('posts', 'p1', { id: 'p1', author: 'u1', title: 'First' })
		await inner.insert('posts', 'p2', { id: 'p2', author: 'u1', title: 'Second' })
		const faulted = new FaultDriver(inner, 3)
		expect(await faulted.delete('posts', 'p1')).toBe(true)
		expect(await faulted.delete('posts', 'p2')).toBe(true)
		expect(await inner.keys('posts')).toEqual([])
		await faulted.close()
	})

	it('fails the configured delete and every later one, leaving the targeted rows', async () => {
		const inner = await openFixtureDriver()
		await inner.insert('posts', 'p1', { id: 'p1', author: 'u1', title: 'First' })
		await inner.insert('posts', 'p2', { id: 'p2', author: 'u1', title: 'Second' })
		await inner.insert('posts', 'p3', { id: 'p3', author: 'u1', title: 'Third' })
		const faulted = new FaultDriver(inner, 2)
		expect(await faulted.delete('posts', 'p1')).toBe(true)
		// The fault throws synchronously rather than rejecting. A suite driving the wrapper
		// through the database meets it as a rejection because the database awaits the call
		// inside its own async stack.
		expect(() => faulted.delete('posts', 'p2')).toThrow('FaultDriver delete failure')
		expect(() => faulted.delete('posts', 'p3')).toThrow('FaultDriver delete failure')
		expect(await inner.keys('posts')).toEqual(['p2', 'p3'])
		await faulted.close()
	})
})

describe('RecordingStorage', () => {
	it('records each table call and forwards it to the real table', async () => {
		const calls = createRecorder<[table: string, method: string]>()
		const inner = createDatabase({ driver: createInMemoryDriver(), tables: INTEGRATION_TABLES })
		const users = new RecordingStorage(inner, calls.handler).table('users')
		await users.add({ id: 'u1', name: 'Ada', age: 36 })
		expect(await users.get(['u1', 'u2'])).toEqual([{ id: 'u1', name: 'Ada', age: 36 }, undefined])
		expect(await users.remove('u1')).toBe(true)
		expect(await inner.table('users').count()).toBe(0)
		expect(calls.calls).toEqual([
			['users', 'add'],
			['users', 'get'],
			['users', 'remove'],
		])
	})
})

describe('createLoadFixture', () => {
	it('seeds the parents and every relationship each holds, unrecorded', async () => {
		const calls = createRecorder<[table: string, method: string]>()
		const { db, keys } = await createLoadFixture(3, 4, calls.handler)
		expect(keys).toEqual(['acc0', 'acc1', 'acc2'])
		expect(await db.table('contacts').count()).toBe(12)
		expect(await db.table('accountReps').count()).toBe(12)
		expect(await db.table('accountReps').get('["acc2","rep3"]')).toEqual({
			id: '["acc2","rep3"]',
			accountId: 'acc2',
			repId: 'rep3',
		})
		expect(calls.count).toBe(0)
	})
})

describe('remaining relation setup helpers', () => {
	it('throws a load observer error when invoked', () => {
		expect(() => throwLoadObserver()).toThrow('load observer blew up')
	})

	it('narrows loaded relation arrays and single records via rows and one', () => {
		expect(rows([{ id: 'r1' }, 'ignored', { id: 'r2' }])).toEqual([{ id: 'r1' }, { id: 'r2' }])
		expect(rows('not-an-array')).toEqual([])
		expect(one({ id: 'p1', bio: 'hi' })).toEqual({ id: 'p1', bio: 'hi' })
		expect(one(undefined)).toEqual({})
	})

	it('opens the seeded repository fixture via setup', async () => {
		const fixture = await setup()
		expect(await fixture.db.table('accounts').count()).toBe(2)
		expect(await fixture.accounts.links('acc1', 'reps')).toEqual(['rep1', 'rep2'])
	})

	it('builds the fixture schema with primary keys and column definitions', () => {
		const schema = buildFixtureSchema()
		expect(schema.map((table) => table.name)).toEqual(['users', 'posts'])
		expect(schema[0]?.primary).toBe('id')
		expect(schema[0]?.columns.map((column) => column.name)).toEqual(['id', 'name', 'age'])
	})

	it('creates a manager fixture with pre-seeded accounts and contacts', async () => {
		const { db, manager } = await createManagerFixture()
		expect(await db.table('accounts').count()).toBe(2)
		expect(await db.table('contacts').count()).toBe(1)
		expect(manager.names()).toContain('accounts')
	})

	it('creates a custom-primary storage fixture with derived junction keys', async () => {
		const db = await createStorageFixture()
		expect(await db.table('reps').count()).toBe(2)
		expect(await db.table('junction').count()).toBe(2)
	})

	it('constructs EntityRow class instances copying plain row fields', () => {
		const entity = new EntityRow({ id: 'e1', label: 'Acme' })
		expect(entity).toBeInstanceOf(EntityRow)
		expect(entity.id).toBe('e1')
		expect(entity.label).toBe('Acme')
	})

	it('wraps individual tables via RecordingTable and applies row projectors', async () => {
		const calls = createRecorder<[table: string, method: string]>()
		const inner = createDatabase({ driver: createInMemoryDriver(), tables: INTEGRATION_TABLES })
		await inner.table('users').set({ id: 'u1', name: 'Ada', age: 36 })
		const table = new RecordingTable(inner.table('users'), calls.handler, (_name, row) => ({
			...row,
			projected: true,
		}))
		expect(table.name).toBe('users')
		expect(table.primary).toBe('id')
		expect(await table.get('u1')).toEqual({ id: 'u1', name: 'Ada', age: 36, projected: true })
		expect(await table.has('u1')).toBe(true)
		expect(await table.count()).toBe(1)
		expect(calls.calls).toEqual([
			['users', 'get'],
			['users', 'has'],
			['users', 'count'],
		])
	})

	it('builds resolution, junction, and lifecycle matrix cases and scenarios', async () => {
		const resolutionCases = buildResolutionMatrixCases()
		const junctionCases = await buildJunctionMatrixCases()
		const lifecycleCases = await buildLifecycleMatrixCases()
		const scenarios = buildLifecycleMatrixScenarios()
		const context = await createLifecycleContext()

		expect(resolutionCases).toHaveLength(18)
		expect(junctionCases).toHaveLength(36)
		expect(lifecycleCases).toHaveLength(4)
		expect(scenarios).toHaveLength(4)
		expect(await context.accounts.links('acc1', 'reps')).toEqual([])
	})
})
