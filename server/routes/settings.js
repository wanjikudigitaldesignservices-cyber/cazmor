const express = require('express');
const router = express.Router();
const { query } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const upload = require('../middleware/upload');
const fs = require('fs');
const path = require('path');
const archiver = require('archiver');
const { stringify } = require('csv-stringify/sync');
router.use(authenticateToken);

router.get('/profile', async (req, res) => {
    try {
        const result = await query("SELECT id, name, email, phone, centre_id, role, status, photo_url, created_at FROM users WHERE id = $1", [req.user.id]);
        if (result.rows.length === 0) { return res.status(404).json({ error: 'User not found' }); }
        res.json(result.rows[0]);
    } catch (error) { res.status(500).json({ error: 'Internal server error' }); }
});

router.put('/profile', async (req, res) => {
    try {
        const { name, phone, photo_url } = req.body;
        const result = await query("UPDATE users SET name = COALESCE($1, name), phone = COALESCE($2, phone), photo_url = COALESCE($3, photo_url), updated_at = NOW() WHERE id = $4 RETURNING id, name, email, phone, centre_id, role, photo_url", [name, phone, photo_url, req.user.id]);
        res.json(result.rows[0]);
    } catch (error) { res.status(500).json({ error: 'Internal server error' }); }
});

router.get('/notifications', async (req, res) => {
    try {
        let result = await query("SELECT * FROM notification_preferences WHERE user_id = $1", [req.user.id]);
        if (result.rows.length === 0) { result = await query("INSERT INTO notification_preferences (user_id) VALUES ($1) RETURNING *", [req.user.id]); }
        res.json(result.rows[0]);
    } catch (error) { res.status(500).json({ error: 'Internal server error' }); }
});

router.put('/notifications', async (req, res) => {
    try {
        const { email_reminders, weekly_report_reminder, maintenance_alerts, uaf_expiry_reminders, student_at_risk_alerts } = req.body;
        const result = await query("UPDATE notification_preferences SET email_reminders = COALESCE($1, email_reminders), weekly_report_reminder = COALESCE($2, weekly_report_reminder), maintenance_alerts = COALESCE($3, maintenance_alerts), uaf_expiry_reminders = COALESCE($4, uaf_expiry_reminders), student_at_risk_alerts = COALESCE($5, student_at_risk_alerts) WHERE user_id = $6 RETURNING *", [email_reminders, weekly_report_reminder, maintenance_alerts, uaf_expiry_reminders, student_at_risk_alerts, req.user.id]);
        if (result.rows.length === 0) { const insertResult = await query("INSERT INTO notification_preferences (user_id, email_reminders, weekly_report_reminder, maintenance_alerts, uaf_expiry_reminders, student_at_risk_alerts) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *", [req.user.id, email_reminders, weekly_report_reminder, maintenance_alerts, uaf_expiry_reminders, student_at_risk_alerts]); return res.json(insertResult.rows[0]); }
        res.json(result.rows[0]);
    } catch (error) { res.status(500).json({ error: 'Internal server error' }); }
});

router.get('/system', async (req, res) => {
    try {
        let result = await query("SELECT * FROM system_settings WHERE user_id = $1", [req.user.id]);
        if (result.rows.length === 0) { result = await query("INSERT INTO system_settings (user_id) VALUES ($1) RETURNING *", [req.user.id]); }
        res.json(result.rows[0]);
    } catch (error) { res.status(500).json({ error: 'Internal server error' }); }
});

router.put('/system', async (req, res) => {
    try {
        const { language, theme, timezone } = req.body;
        const result = await query("UPDATE system_settings SET language = COALESCE($1, language), theme = COALESCE($2, theme), timezone = COALESCE($3, timezone) WHERE user_id = $4 RETURNING *", [language, theme, timezone, req.user.id]);
        if (result.rows.length === 0) { const insertResult = await query("INSERT INTO system_settings (user_id, language, theme, timezone) VALUES ($1, $2, $3, $4) RETURNING *", [req.user.id, language || 'en', theme || 'light', timezone || 'Africa/Nairobi']); return res.json(insertResult.rows[0]); }
        res.json(result.rows[0]);
    } catch (error) { res.status(500).json({ error: 'Internal server error' }); }
});

router.get('/export', requireRole('admin', 'super_admin'), async (req, res) => {
    try {
        const archive = archiver('zip', { zlib: { level: 9 } });
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename=cisco-data-export.zip');
        archive.pipe(res);
        const centreId = req.user.centre_id;
        const students = await query(centreId ? "SELECT * FROM students WHERE centre_id = $1" : "SELECT * FROM students", centreId ? [centreId] : []);
        archive.append(stringify(students.rows, { header: true }), { name: 'students.csv' });
        await archive.finalize();
    } catch (error) { res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/template', requireRole('super_admin', 'admin'), upload.single('template_csv'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'CSV file required' });
        const category = req.query.category || 'students';
        const validCategories = ['students', 'centres', 'users', 'classes', 'lab', 'performance'];
        if (!validCategories.includes(category)) return res.status(400).json({ error: 'Invalid category' });
        
        const uploadDir = process.env.UPLOAD_PATH || path.join(__dirname, '..', '..', 'uploads');
        const targetPath = path.join(uploadDir, 'templates', `global_${category}_template.csv`);
        fs.renameSync(req.file.path, targetPath);
        res.json({ message: 'Template uploaded successfully' });
    } catch (error) { res.status(500).json({ error: error.message }); }
});

router.get('/template', async (req, res) => {
    try {
        const category = req.query.category || 'students';
        const validCategories = ['students', 'centres', 'users', 'classes', 'lab', 'performance'];
        if (!validCategories.includes(category)) return res.status(400).json({ error: 'Invalid category' });

        const uploadDir = process.env.UPLOAD_PATH || path.join(__dirname, '..', '..', 'uploads');
        const targetPath = path.join(uploadDir, 'templates', `global_${category}_template.csv`);
        
        if (fs.existsSync(targetPath)) {
            res.download(targetPath, `${category}_import_template.csv`);
        } else {
            let csv = '';
            if (category === 'students') {
                csv = 'first_name,last_name,email,phone,stream,emergency_contact\nJohn,Doe,john@email.com,+254712345678,Love,+254733000000\nJane,Smith,jane@email.com,+254712345679,Joy,+254733000001';
            } else if (category === 'centres') {
                csv = 'name,location,admin_name,admin_email,admin_password\nNairobi Tech,Nairobi,Admin,admin@nairobi.tech,Pass123!\nMombasa Hub,Mombasa,Mombasa Admin,admin@mombasa.hub,Pass123!';
            } else if (category === 'users') {
                csv = 'name,email,password,role,centre_name\nAlice Instructor,alice@nairobi.tech,Pass123!,instructor,Nairobi Tech\nBob Admin,bob@nairobi.tech,Pass123!,admin,Nairobi Tech';
            } else if (category === 'classes') {
                csv = 'date,stream,class_type,module_number,instructor_email\n2026-06-20,Love,cisco,1,alice@nairobi.tech\n2026-06-21,Joy,cisco,2,alice@nairobi.tech';
            } else if (category === 'lab') {
                csv = 'device_category,brand,model,serial_number,workstation_number,equipment_type,status,notes\nlaptop,Dell,Latitude 5420,SN123456,,,available,\nworkstation,,,,WS-01,,functional,\nequipment,Cisco,Router 2901,CS1234,,Router,available,';
            } else if (category === 'performance') {
                csv = 'student_email,module_number,module_name,quiz_score,practical_score,exam_score\njohn@email.com,1,Networking Basics,85,90,88\njane@email.com,1,Networking Basics,90,95,92';
            }
            res.setHeader('Content-Type', 'text/csv');
            res.setHeader('Content-Disposition', `attachment; filename=${category}_import_template.csv`);
            res.send(csv);
        }
    } catch (error) { res.status(500).json({ error: error.message }); }
});

router.get('/development', async (req, res) => {
    try {
        const result = await query("SELECT * FROM professional_development WHERE user_id = $1 ORDER BY completion_date DESC", [req.user.id]);
        res.json(result.rows);
    } catch (error) { res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/development', async (req, res) => {
    try {
        const { course_name, provider, hours_completed, status, certificate_url, start_date, completion_date, notes } = req.body;
        const result = await query("INSERT INTO professional_development (user_id, course_name, provider, hours_completed, status, certificate_url, start_date, completion_date, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *", [req.user.id, course_name, provider, hours_completed, status || 'in-progress', certificate_url, start_date, completion_date, notes]);
        res.status(201).json(result.rows[0]);
    } catch (error) { res.status(500).json({ error: 'Internal server error' }); }
});

router.delete('/development/:id', async (req, res) => {
    try { await query("DELETE FROM professional_development WHERE id = $1 AND user_id = $2", [req.params.id, req.user.id]); res.json({ message: 'Deleted' }); } catch (error) { res.status(500).json({ error: 'Internal server error' }); }
});

module.exports = router;
