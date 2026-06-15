const { Pool } = require('pg');
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: process.env.DB_SSL === 'true'
});

async function run() {
  const query = `
    CREATE TABLE IF NOT EXISTS instructor_metrics_daily (
        id SERIAL PRIMARY KEY,
        date DATE DEFAULT CURRENT_DATE,
        instructor_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        centre_id INTEGER REFERENCES centres(id) ON DELETE CASCADE,
        kpi_out_of_50 INTEGER NOT NULL,
        evidence_age_days_max INTEGER,
        risk_score_0_100 INTEGER NOT NULL,
        risk_factors TEXT,
        recommendations TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(instructor_id, date)
    );

    CREATE TABLE IF NOT EXISTS centre_metrics_daily (
        id SERIAL PRIMARY KEY,
        date DATE DEFAULT CURRENT_DATE,
        centre_id INTEGER REFERENCES centres(id) ON DELETE CASCADE,
        avg_kpi_out_of_50 INTEGER NOT NULL,
        centre_health_0_100 INTEGER NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(centre_id, date)
    );

    CREATE TABLE IF NOT EXISTS surveillance_alerts (
        id SERIAL PRIMARY KEY,
        alert_date DATE DEFAULT CURRENT_DATE,
        instructor_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        alert_type VARCHAR(50) NOT NULL CHECK (alert_type IN ('red', 'amber', 'green')),
        category VARCHAR(100) NOT NULL,
        message TEXT NOT NULL,
        is_acknowledged BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `;
  try {
    await pool.query(query);
    console.log("Successfully created new tables!");
  } catch (err) {
    console.error(err);
  } finally {
    await pool.end();
  }
}
run();
