const express = require('express');
const router = express.Router();
const { query } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const upload = require('../middleware/upload');
const fs = require('fs');
const { parse } = require('csv-parse/sync');

router.use(authenticateToken);

router.get('/', async (req, res) => {
    try {
        var stream = req.query.stream, search = req.query.search, status = req.query.status;
        var sql = "SELECT s.*, c.name as centre_name, (SELECT AVG(total_score) FROM performance_scores ps WHERE ps.student_id = s.id) as avg_score, (SELECT ROUND(COUNT(CASE WHEN ar.status = 'P' THEN 1 END) * 100.0 / NULLIF(COUNT(ar.id), 0), 2) FROM attendance_records ar WHERE ar.student_id = s.id) as attendance_rate FROM students s LEFT JOIN centres c ON s.centre_id = c.id WHERE 1=1";
        var params = [], pc = 0;
        if (req.user.role === 'admin' || req.user.role === 'instructor') { pc++; sql += " AND s.centre_id = $" + pc; params.push(req.user.centre_id); }
        if (stream) { pc++; sql += " AND s.stream = $" + pc; params.push(stream); }
        if (status) { pc++; sql += " AND s.status = $" + pc; params.push(status); }
        if (search) { pc++; sql += " AND (s.first_name ILIKE $" + pc + " OR s.last_name ILIKE $" + pc + " OR s.email ILIKE $" + pc + ")"; params.push('%' + search + '%'); }
        sql += " ORDER BY s.first_name, s.last_name";
        var result = await query(sql, params);
        res.json(result.rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/:id', async (req, res) => {
    try {
        var result = await query("SELECT s.*, c.name as centre_name FROM students s LEFT JOIN centres c ON s.centre_id = c.id WHERE s.id = $1", [req.params.id]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
        var student = result.rows[0];
        var att = await query("SELECT * FROM attendance_records WHERE student_id = $1 ORDER BY date DESC LIMIT 30", [req.params.id]);
        var perf = await query("SELECT * FROM performance_scores WHERE student_id = $1 ORDER BY module_number", [req.params.id]);
        student.attendance = att.rows;
        student.performance = perf.rows;
        res.json(student);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/', requireRole('admin', 'instructor', 'super_admin'), async (req, res) => {
    try {
        var d = req.body;
        if (!d.first_name || !d.last_name) return res.status(400).json({ error: 'First and last name required' });
        var cid = req.user.centre_id || d.centre_id;
        var result = await query("INSERT INTO students (first_name,last_name,email,phone,stream,centre_id,emergency_contact,notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *", [d.first_name, d.last_name, d.email, d.phone, d.stream, cid, d.emergency_contact, d.notes]);
        res.status(201).json(result.rows[0]);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/:id', requireRole('admin', 'instructor', 'super_admin'), async (req, res) => {
    try {
        var d = req.body;
        var result = await query("UPDATE students SET first_name=COALESCE($1,first_name),last_name=COALESCE($2,last_name),email=COALESCE($3,email),phone=COALESCE($4,phone),stream=COALESCE($5,stream),status=COALESCE($6,status),emergency_contact=COALESCE($7,emergency_contact),notes=COALESCE($8,notes),updated_at=NOW() WHERE id=$9 RETURNING *", [d.first_name, d.last_name, d.email, d.phone, d.stream, d.status, d.emergency_contact, d.notes, req.params.id]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
        res.json(result.rows[0]);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/:id', requireRole('admin', 'super_admin'), async (req, res) => {
    try { await query("DELETE FROM students WHERE id=$1", [req.params.id]); res.json({ message: 'Deleted' }); } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/bulk-import', requireRole('admin', 'instructor', 'super_admin'), upload.single('csv'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'CSV file required' });
        var content = fs.readFileSync(req.file.path, 'utf8');
        if (content.charCodeAt(0) === 0xFEFF) content = content.slice(1);
        
        let records;
        try {
            records = parse(content, {
                columns: true,
                skip_empty_lines: true,
                trim: true
            });
        } catch (parseErr) {
            return res.status(400).json({ error: 'Invalid CSV format: ' + parseErr.message });
        }
        
        if (records.length === 0) {
            return res.status(400).json({ error: 'CSV file is empty or has no data rows' });
        }
        
        const firstRecord = records[0];
        const keys = Object.keys(firstRecord);
        let firstKey = keys.find(k => k.toLowerCase().includes('first') && k.toLowerCase().includes('name'));
        let lastKey = keys.find(k => k.toLowerCase().includes('last') && k.toLowerCase().includes('name'));
        let emailKey = keys.find(k => k.toLowerCase().includes('email'));
        let phoneKey = keys.find(k => k.toLowerCase().includes('phone'));
        let streamKey = keys.find(k => k.toLowerCase().includes('stream'));
        let emergencyKey = keys.find(k => k.toLowerCase().includes('emergency'));
        
        if (!firstKey || !lastKey) {
            return res.status(400).json({ error: 'Need first_name and last_name columns. Found: ' + keys.join(', ') });
        }
        
        var imported = 0, errors = [];
        var cid = req.user.centre_id || req.body.centre_id;
        
        for (var j = 0; j < records.length; j++) {
            var row = records[j];
            var fn = row[firstKey];
            var ln = row[lastKey];
            var em = emailKey ? row[emailKey] : '';
            var ph = phoneKey ? row[phoneKey] : '';
            var st = streamKey ? row[streamKey] : '';
            var ec = emergencyKey ? row[emergencyKey] : '';
            
            if (!fn || !ln) {
                errors.push({ row: j + 2, error: 'Missing name', data: fn + ' ' + ln });
                continue;
            }
            if (em && !em.includes('@')) em = '';
            
            try {
                await query("INSERT INTO students (first_name,last_name,email,phone,stream,centre_id,emergency_contact,status) VALUES ($1,$2,$3,$4,$5,$6,$7,'active') ON CONFLICT DO NOTHING", [fn, ln, em || null, ph || null, st || null, cid, ec || null]);
                imported++;
            } catch (err) {
                errors.push({ row: j + 2, error: err.message, data: fn + ' ' + ln });
            }
        }
        res.json({ message: 'Import done', imported: imported, errors: errors.slice(0, 5), total_errors: errors.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
