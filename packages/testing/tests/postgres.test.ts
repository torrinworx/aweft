// The throwaway database: a cluster that exists for the run and goes away with it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { throwaway } from '../src/postgres.ts';

test('a throwaway answers a working pool, and a schema of its own per call', async () => {
	const db = await throwaway();
	try {
		const one = await db.pool();
		const two = await db.pool();
		await one.query('CREATE TABLE thing (id int)');
		// The same statement again only works if the second pool is somewhere else.
		await two.query('CREATE TABLE thing (id int)');

		await one.query('INSERT INTO thing VALUES (1)');
		const counted = async (pool: { query(t: string): Promise<{ rows: Record<string, unknown>[] }> }): Promise<unknown> =>
			(await pool.query('SELECT count(*) FROM thing')).rows[0]?.count;
		assert.equal(await counted(one), '1');
		assert.equal(await counted(two), '0', 'the second pool is in a schema of its own');
	} finally {
		await db.stop();
	}
});

test('a pool a caller ended does not leave the cluster running', async () => {
	const db = await throwaway();
	const pool = await db.pool();
	// The README says the throwaway owns its pools, and somebody will end one anyway. If that
	// throw escaped, `stop` would abort before stopping the cluster and a Postgres would outlive
	// the run with no way to reach it: the flag is already set, so a second stop returns early.
	await pool.end();

	await db.stop();
	await db.stop();

	const { createConnection } = await import('node:net');
	const down = await new Promise<boolean>((resolve) => {
		const probe = createConnection({ host: 'localhost', port: db.port });
		probe.on('error', () => { resolve(true); });
		probe.on('connect', () => { probe.destroy(); resolve(false); });
	});
	assert.equal(down, true, 'the cluster is still listening, so stop did not finish');
});

test('stopping ends every pool it handed out, and is safe twice', async () => {
	const db = await throwaway();
	const pool = await db.pool();
	await db.stop();
	await db.stop();
	await assert.rejects(() => pool.query('SELECT 1'), 'a pool the throwaway ended is closed');
});

test('every pool listens for its own errors, so a dropped connection is not an uncaught exception', async () => {
	const db = await throwaway();
	try {
		// Stopping the cluster drops every connection still open, and a pool with no `error`
		// listener turns that into an uncaught exception in whatever test happens to be running.
		// Asserting the listener is the deterministic form of that: the failure it prevents is a
		// race, and a test that waits for the race to happen passes whether or not it is fixed.
		const pool = await db.pool();
		const emitter = pool as unknown as { listenerCount(event: string): number };
		assert.equal(emitter.listenerCount('error') > 0, true, 'the pool handed out has no error listener');
	} finally {
		await db.stop();
	}
});

test('a throwaway never waits for the disk, neither in initdb nor in the server', async () => {
	const Real = (await import('embedded-postgres')).default;
	let initdb: readonly string[] = [];
	class Recorded extends Real {
		constructor(options: ConstructorParameters<typeof Real>[0]) {
			super(options);
			initdb = options?.initdbFlags ?? [];
		}
	}
	const db = await throwaway((name) => (name === 'pg' ? import('pg') : Promise.resolve({ default: Recorded })));
	try {
		const pool = await db.pool();
		const shown = async (name: string): Promise<unknown> => (await pool.query(`SHOW ${name}`)).rows[0]?.[name];
		assert.deepEqual(
			[await shown('fsync'), await shown('synchronous_commit'), await shown('full_page_writes')],
			['off', 'off', 'off'],
		);
		assert.equal(initdb.includes('--no-sync'), true, `initdb was given ${JSON.stringify(initdb)}`);
	} finally {
		await db.stop();
	}
});

test('a peer that will not load refuses with the name to install', async () => {
	await assert.rejects(
		() => throwaway(() => Promise.reject(new Error('not here'))),
		(error: Error & { reason?: string; fix?: string }) => {
			assert.equal(error.reason, 'peer-not-installed');
			assert.match(error.message, /embedded-postgres is not installed/);
			assert.match(String(error.fix), /Install embedded-postgres and pg/);
			return true;
		},
	);
});

test('throwaways that several processes start at once on a port already taken each end on a cluster of their own, and leave nothing behind', async () => {
	const held = await throwaway();
	const parent = mkdtempSync(join(tmpdir(), 'contested-'));
	try {
		const heldDirectory = (await (await held.pool()).query('SHOW data_directory')).rows[0]?.['data_directory'];
		// Each process's first cluster is pointed at the port this one holds, which is what two
		// processes handed the same free port amounts to for the one that starts second.
		const source = `
			import { throwaway } from '${new URL('../src/postgres.ts', import.meta.url).href}';
			const Real = (await import('embedded-postgres')).default;
			let taken = ${String(held.port)};
			class Contested extends Real {
				constructor(options) { super(taken === 0 ? options : { ...options, port: taken }); taken = 0; }
			}
			const db = await throwaway((name) => (name === 'pg' ? import('pg') : Promise.resolve({ default: Contested })));
			const { rows } = await (await db.pool()).query('SHOW data_directory');
			await db.stop();
			console.log(JSON.stringify({ port: db.port, directory: rows[0].data_directory }));
		`;
		const started = Array.from({ length: 4 }, (_, i) => {
			const own = join(parent, String(i));
			mkdirSync(own);
			return new Promise<{ own: string; code: number | null; said: string; lingered: number }>((resolve) => {
				const child = spawn(process.execPath, ['--conditions=aweft-source', '--input-type=module', '-e', source], {
					cwd: fileURLToPath(new URL('.', import.meta.url)), env: { ...process.env, TMPDIR: own },
				});
				let said = '';
				let at = 0;
				child.stdout.on('data', (chunk: Buffer) => { said += chunk.toString(); at = Date.now(); });
				child.stderr.on('data', (chunk: Buffer) => { said += chunk.toString(); });
				const limit = setTimeout(() => child.kill('SIGKILL'), 60_000);
				child.on('exit', (code) => { clearTimeout(limit); resolve({ own, code, said, lingered: Date.now() - at }); });
			});
		});
		const ran = await Promise.all(started);
		const answers = ran.map(({ code, said }) => {
			assert.equal(code, 0, said);
			return JSON.parse(said) as { port: number; directory: string };
		});
		assert.equal(new Set(answers.map((one) => one.directory).concat(String(heldDirectory))).size, 5, 'two processes were answered by one cluster');
		assert.equal(answers.some((one) => one.port === held.port), false);
		for (const { own, lingered } of ran) {
			assert.deepEqual(readdirSync(own), [], 'the start that lost the port left its directory behind');
			// The stall this guards against is embedded-postgres's exit hook waiting ten seconds on
			// the cluster that never started.
			assert.equal(lingered < 5_000, true, `the process stayed up ${String(lingered)} ms after its last line`);
		}
	} finally {
		rmSync(parent, { recursive: true, force: true });
		await held.stop();
	}
});
