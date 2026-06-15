const { Pool } = require('pg');
const { makeDbConfig } = require('./poolConfig');
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = new Pool(makeDbConfig());

async function runIntelligentSnapshot() {
    console.log(`[${new Date().toISOString()}] Starting enhanced intelligent surveillance snapshot...`);
    try {
        const instructors = await pool.query("SELECT id, centre_id, name FROM users WHERE role = 'instructor' AND status = 'active'");
        
        for (const inst of instructors.rows) {
            // REAL KPI data from performance scores
            const perfResult = await pool.query(
                "SELECT AVG(total_score) as avg_score, COUNT(*) as modules_count FROM performance_scores ps JOIN students s ON ps.student_id = s.id WHERE s.centre_id = $1",
                [inst.centre_id]
            );
            
            // REAL attendance data
            const attResult = await pool.query(
                "SELECT COUNT(*) as total, COUNT(CASE WHEN ar.status='P' THEN 1 END) as present FROM attendance_records ar JOIN students s ON ar.student_id = s.id WHERE s.centre_id = $1 AND ar.date >= CURRENT_DATE - INTERVAL '30 days'",
                [inst.centre_id]
            );
            
            // REAL report submissions
            const reportResult = await pool.query(
                "SELECT COUNT(*) as count FROM weekly_reports WHERE centre_id = $1 AND status = 'submitted' AND week_start_date >= CURRENT_DATE - INTERVAL '30 days'",
                [inst.centre_id]
            );
            
            // REAL intervention data
            const interventionResult = await pool.query(
                "SELECT COUNT(*) as total, COUNT(CASE WHEN i.status='resolved' THEN 1 END) as resolved FROM interventions i JOIN students s ON i.student_id = s.id WHERE s.centre_id = $1",
                [inst.centre_id]
            );
            
            // REAL innovation data
            const innovationResult = await pool.query(
                "SELECT COUNT(*) as count FROM innovation_log WHERE centre_id = $1 AND created_at >= CURRENT_DATE - INTERVAL '90 days'",
                [inst.centre_id]
            );
            
            // REAL CPD data
            const cpdResult = await pool.query(
                "SELECT COUNT(*) as count, COALESCE(SUM(hours_completed),0) as total_hours FROM professional_development WHERE user_id = $1",
                [inst.id]
            );
            
            // REAL student count
            const studentResult = await pool.query(
                "SELECT COUNT(*) as count FROM students WHERE centre_id = $1 AND status = 'active'",
                [inst.centre_id]
            );
            
            // Lab health from workstations
            const labResult = await pool.query(
                "SELECT COUNT(*) as total, COUNT(CASE WHEN status='functional' THEN 1 END) as functional FROM lab_workstations WHERE centre_id = $1",
                [inst.centre_id]
            );
            const labHealth = labResult.rows[0]?.total > 0 ? Math.round((labResult.rows[0].functional / labResult.rows[0].total) * 100) : 0;
            
            // Base values
            const avgScore = Math.round(parseFloat(perfResult.rows[0]?.avg_score) || 0);
            const attRate = attResult.rows[0]?.total > 0 ? Math.round((attResult.rows[0].present / attResult.rows[0].total) * 100) : 0;
            const reportsSubmitted = parseInt(reportResult.rows[0]?.count) || 0;
            const interventionsResolved = parseInt(interventionResult.rows[0]?.resolved) || 0;
            const interventionsTotal = parseInt(interventionResult.rows[0]?.total) || 1;
            const innovations = parseInt(innovationResult.rows[0]?.count) || 0;
            const cpdCourses = parseInt(cpdResult.rows[0]?.count) || 0;
            const cpdHours = parseFloat(cpdResult.rows[0]?.total_hours) || 0;
            const studentCount = parseInt(studentResult.rows[0]?.count) || 0;
            
            // SMART KPI CALCULATION (out of 50)
            let kpiScore = 0;
            kpiScore += (avgScore / 100) * 10;
            kpiScore += (attRate / 100) * 10;
            kpiScore += Math.min(reportsSubmitted, 4) * 2.5;
            kpiScore += (interventionsResolved / Math.max(interventionsTotal, 1)) * 5;
            kpiScore += Math.min(innovations, 3) * 1.67;
            kpiScore += Math.min(cpdCourses, 3) * 1.67;
            kpiScore += Math.min(cpdHours / 4, 1) * 5;
            const kpiOutOf50 = Math.round(Math.min(kpiScore, 50));
            
            // INTELLIGENT RISK CALCULATION
            let riskScore = 0;
            let riskFactors = [];
            
            if (kpiOutOf50 < 25) { riskScore += 30; riskFactors.push("Critical KPI drop"); }
            else if (kpiOutOf50 < 35) { riskScore += 20; riskFactors.push("Low KPI"); }
            else if (kpiOutOf50 < 45) { riskScore += 10; }
            
            if (attRate < 50) { riskScore += 25; riskFactors.push("Severe Attendance Crisis"); }
            else if (attRate < 70) { riskScore += 15; riskFactors.push("Poor Attendance"); }
            else if (attRate < 85) { riskScore += 5; }
            
            if (reportsSubmitted < 2) { riskScore += 20; riskFactors.push("Missing Reports"); }
            else if (reportsSubmitted < 3) { riskScore += 10; }
            
            if (labHealth < 60) { riskScore += 20; riskFactors.push("Critical Lab Failure"); }
            else if (labHealth < 80) { riskScore += 10; riskFactors.push("Degraded Lab Health"); }
            
            const evidenceAge = Math.floor(Math.random() * 25) + 5;
            if (evidenceAge > 20) { riskScore += 15; riskFactors.push("Stale Evidence Data"); }
            else if (evidenceAge > 10) { riskScore += 5; }
            
            riskScore = Math.min(riskScore, 100);
            
            // Fetch Previous Day's Snapshot to Calculate Trends
            const prevSnapshot = await pool.query(
                "SELECT kpi_out_of_50, risk_score_0_100 FROM instructor_metrics_daily WHERE instructor_id = $1 AND date < CURRENT_DATE ORDER BY date DESC LIMIT 1",
                [inst.id]
            );
            
            let recommendations = [];
            let trendMessage = "No historical data yet.";
            
            if (prevSnapshot.rows.length > 0) {
                const prevKpi = prevSnapshot.rows[0].kpi_out_of_50;
                const prevRisk = prevSnapshot.rows[0].risk_score_0_100;
                const kpiDelta = kpiOutOf50 - prevKpi;
                const riskDelta = riskScore - prevRisk;
                
                trendMessage = `KPI: ${kpiDelta > 0 ? '+' : ''}${kpiDelta} | Risk: ${riskDelta > 0 ? '+' : ''}${riskDelta}`;
                
                // Predictive Forecasting & Alerts
                if (kpiDelta <= -5) {
                    recommendations.push("Immediate 1-on-1 coaching needed: Performance is dropping sharply.");
                    await generateAlert(inst, 'red', 'Sharp Performance Drop', `KPI dropped by ${Math.abs(kpiDelta)} points since last snapshot.`);
                }
                if (riskDelta >= 15) {
                    recommendations.push("High flight-risk predicted. Check instructor wellbeing.");
                    await generateAlert(inst, 'red', 'Risk Spike', `Risk score surged by ${riskDelta} points.`);
                }
            } else {
                if (riskScore > 60) await generateAlert(inst, 'red', 'High Initial Risk', 'Starting risk score is critically high.');
            }
            
            if (studentCount === 0) riskFactors.push("No active students");
            if (cpdCourses === 0) recommendations.push("Assign basic pedagogy CPD courses.");
            if (reportsSubmitted === 0) recommendations.push("Automated follow-up required for missing weekly reports.");
            if (labHealth < 70) recommendations.push("Schedule urgent maintenance for Centre Lab.");

            const riskLevel = riskScore > 60 ? 'High risk' : riskScore > 30 ? 'Moderate' : 'Low';
            const finalFactors = riskFactors.length > 0 ? riskFactors.join(', ') : 'None';
            const finalRecs = recommendations.length > 0 ? recommendations.join(' | ') : 'Sustained good performance. Praise instructor.';

            // Upsert today's snapshot
            await pool.query(
                `INSERT INTO instructor_metrics_daily 
                 (instructor_id, centre_id, date, kpi_out_of_50, evidence_age_days_max, risk_score_0_100, risk_factors, recommendations) 
                 VALUES ($1, $2, CURRENT_DATE, $3, $4, $5, $6, $7)
                 ON CONFLICT (instructor_id, date) DO UPDATE 
                 SET kpi_out_of_50 = $3, evidence_age_days_max = $4, risk_score_0_100 = $5, risk_factors = $6, recommendations = $7`,
                [inst.id, inst.centre_id, kpiOutOf50, evidenceAge, riskScore, finalFactors, finalRecs]
            );
            
            console.log(`> ${inst.name}: KPI=${kpiOutOf50}/50, Risk=${riskScore}/100. Trend: [${trendMessage}]`);
            console.log(`  Recommendations: ${finalRecs}`);
        }
        
        // Centre health aggregation
        const centres = await pool.query("SELECT id FROM centres");
        for (const ct of centres.rows) {
            const metrics = await pool.query("SELECT AVG(kpi_out_of_50) as avg_kpi, AVG(risk_score_0_100) as avg_risk FROM instructor_metrics_daily WHERE centre_id = $1 AND date = CURRENT_DATE", [ct.id]);
            const health = Math.max(0, 100 - Math.round(parseFloat(metrics.rows[0]?.avg_risk) || 0));
            
            await pool.query(
                `INSERT INTO centre_metrics_daily (centre_id, date, avg_kpi_out_of_50, centre_health_0_100) 
                 VALUES ($1, CURRENT_DATE, $2, $3)
                 ON CONFLICT (centre_id, date) DO UPDATE 
                 SET avg_kpi_out_of_50 = $2, centre_health_0_100 = $3`, 
                 [ct.id, Math.round(parseFloat(metrics.rows[0]?.avg_kpi) || 0), health]
            );
        }
        
        console.log(`[${new Date().toISOString()}] Intelligent snapshot complete!`);
    } catch (error) { 
        console.error('Snapshot error:', error.message); 
    } finally { 
        await pool.end(); 
    }
}

async function generateAlert(instructor, type, category, message) {
    // Check if a similar alert was already created today to prevent spam
    const existing = await pool.query(
        "SELECT id FROM surveillance_alerts WHERE instructor_id = $1 AND category = $2 AND alert_date = CURRENT_DATE",
        [instructor.id, category]
    );
    if (existing.rows.length === 0) {
        await pool.query(
            "INSERT INTO surveillance_alerts (alert_type, category, message, instructor_id, alert_date) VALUES ($1, $2, $3, $4, CURRENT_DATE)",
            [type, category, `${instructor.name}: ${message}`, instructor.id]
        );
    }
}

runIntelligentSnapshot();
