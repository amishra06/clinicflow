// functions/lib/database.js
const { Pool } = require('pg');
const logger = require('./logger');

const isProduction = process.env.NODE_ENV === 'production';

const poolConfig = {
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'clinicflow_db',
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
};

if (isProduction) {
  // Cloud SQL via Unix socket (for Cloud Run)
  const connectionName = process.env.INSTANCE_CONNECTION_NAME;
  
  if (!connectionName) {
    logger.error('INSTANCE_CONNECTION_NAME environment variable not set');
    throw new Error('INSTANCE_CONNECTION_NAME environment variable not set');
  }
  
  poolConfig.host = `/cloudsql/${connectionName}`;
  logger.info('Using Cloud SQL Unix socket', { path: poolConfig.host });
} else {
  // Local development via TCP
  poolConfig.host = process.env.DB_HOST_LOCAL || '127.0.0.1';
  poolConfig.port = parseInt(process.env.DB_PORT_LOCAL || '5432');
  logger.info('Using local database', { host: poolConfig.host, port: poolConfig.port });
}

const pool = new Pool(poolConfig);

pool.on('error', (err) => {
  logger.error('Database pool error', { error: err.message, stack: err.stack });
});

// Test connection on startup (make it async for better error handling)
(async () => {
  try {
    const res = await pool.query('SELECT NOW()');
    logger.info('Database connected successfully', { timestamp: res.rows[0].now });
  } catch (err) {
    logger.error('Database connection failed on startup', { 
      error: err.message, 
      stack: err.stack,
      host: poolConfig.host 
    });
    // Don't throw - let the function start and retry on first request
  }
})();

async function query(text, params) {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    logger.debug('Query executed', { duration, rows: res.rowCount });
    return res;
  } catch (error) {
    logger.error('Query failed', { 
      error: error.message,
      stack: error.stack,
      query: text.substring(0, 100),
      params: params ? params.length : 0
    });
    throw error;
  }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, closing database pool');
  await pool.end();
});

module.exports = { pool, query };
