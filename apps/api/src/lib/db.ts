import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '@retentiq/db';

const connectionString =
  process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:54322/postgres';

const client = postgres(connectionString, {
  prepare: false,
  max: Number(process.env.DB_POOL_MAX) || 10,
  idle_timeout: 20,
  connect_timeout: 10,
});

/** Drizzle ORM database instance with full schema. */
export const db = drizzle(client, { schema });
export const pgClient = client;
export { schema };
