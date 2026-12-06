import { Client } from "pg";

export type SetupMutationGuardResult =
  | { allowed: true; dbInitialized: boolean }
  | {
      allowed: false;
      status: 403 | 409 | 503;
      error: string;
      setupComplete?: boolean;
    };

export interface SetupProbeResult {
  connected: boolean;
  initialized: boolean;
  hasAdmin: boolean;
  setupComplete: boolean;
  errorCategory?: string;
}

function mapPgErrorCategory(pg: { code?: string }): string {
  switch (pg.code) {
    case "28P01":
    case "28000":
      return "Database authentication failed";
    case "3D000":
      return "Target database does not exist";
    case "ECONNREFUSED":
      return "Database connection refused";
    case "ETIMEDOUT":
      return "Database connection timed out";
    default:
      return "Database connection failed";
  }
}

/**
 * Probe PostgreSQL using a lightweight pg Client without emitting Prisma error logs.
 */
export async function probeSetupDatabase(url: string): Promise<SetupProbeResult> {
  const client = new Client({ connectionString: url });
  try {
    await client.connect();

    const tableCheck = await client.query(
      `SELECT to_regclass('public."BusinessSettings"') AS tbl`,
    );
    const initialized = tableCheck.rows[0]?.tbl !== null;

    if (!initialized) {
      return {
        connected: true,
        initialized: false,
        hasAdmin: false,
        setupComplete: false,
      };
    }

    const [settingsRes, adminRes] = await Promise.all([
      client.query(
        `SELECT "setupComplete" FROM "BusinessSettings" WHERE id = 'singleton' LIMIT 1`,
      ),
      client.query(`SELECT COUNT(*) AS cnt FROM "User" WHERE role = 'ADMIN'`),
    ]);

    const setupComplete = settingsRes.rows[0]?.setupComplete === true;
    const hasAdmin = parseInt(String(adminRes.rows[0]?.cnt ?? "0"), 10) > 0;

    return { connected: true, initialized: true, hasAdmin, setupComplete };
  } catch (err) {
    return {
      connected: false,
      initialized: false,
      hasAdmin: false,
      setupComplete: false,
      errorCategory: mapPgErrorCategory(err as { code?: string }),
    };
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Fail-closed guard for `/api/setup/*` mutating routes.
 * Never swallows DB connectivity failures into allowing setup mutations.
 */
export async function checkSetupMutationGuard(options: {
  requireSchema: boolean;
  requireNoAdmin?: boolean;
}): Promise<SetupMutationGuardResult> {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    return {
      allowed: false,
      status: 503,
      error: "Database configuration is missing",
    };
  }

  const probe = await probeSetupDatabase(dbUrl);
  if (!probe.connected) {
    return {
      allowed: false,
      status: 503,
      error: "Unable to verify setup state",
    };
  }

  if (!probe.initialized) {
    if (options.requireSchema) {
      return {
        allowed: false,
        status: 503,
        error: "Database schema has not been initialized",
      };
    }
    return { allowed: true, dbInitialized: false };
  }

  if (probe.setupComplete) {
    return {
      allowed: false,
      status: 403,
      error: "Setup already complete",
      setupComplete: true,
    };
  }

  if (options.requireNoAdmin && probe.hasAdmin) {
    return {
      allowed: false,
      status: 409,
      error: "An admin account already exists",
    };
  }

  return { allowed: true, dbInitialized: true };
}
