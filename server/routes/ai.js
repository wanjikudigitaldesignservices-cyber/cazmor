const express = require('express');
const router = express.Router();
const { query } = require('../database/db');
const { authenticateToken } = require('../middleware/auth');
const { GoogleGenAI } = require('@google/genai');

router.use(authenticateToken);

router.post('/generate', async (req, res) => {
    try {
        const { conversation_type, messages } = req.body;
        if (!conversation_type || !messages) { 
            return res.status(400).json({ error: 'Conversation type and messages are required' }); 
        }

        if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === 'your-google-gemini-api-key') {
            return res.status(500).json({ error: 'GEMINI_API_KEY is missing or invalid in the .env file.' });
        }

        // Initialize Google GenAI Client
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

        // Fetch System Context to make the AI "read the system fully"
        let systemContext = `You are a highly intelligent, expert Cisco Networking Academy AI assistant. 
You are speaking to ${req.user.name} (${req.user.role}).`;

        try {
            // Fetch Centre Health
            const centreMetrics = await query(
                "SELECT centre_health_0_100 FROM centre_metrics_daily WHERE centre_id = $1 ORDER BY date DESC LIMIT 1",
                [req.user.centre_id]
            );
            if (centreMetrics.rows.length > 0) {
                systemContext += `\nThe overall health of their Centre is ${centreMetrics.rows[0].centre_health_0_100}/100.`;
            }

            // If Instructor, fetch personal metrics
            if (req.user.role === 'instructor') {
                const myMetrics = await query(
                    "SELECT kpi_out_of_50, risk_score_0_100, risk_factors, recommendations FROM instructor_metrics_daily WHERE instructor_id = $1 ORDER BY date DESC LIMIT 1",
                    [req.user.id]
                );
                if (myMetrics.rows.length > 0) {
                    const m = myMetrics.rows[0];
                    systemContext += `\nYour current KPI is ${m.kpi_out_of_50}/50 and Risk Score is ${m.risk_score_0_100}/100.`;
                    if (m.risk_factors !== 'None') {
                        systemContext += `\nActive risk factors: ${m.risk_factors}.`;
                    }
                    if (m.recommendations) {
                        systemContext += `\nSystem recommendations for you: ${m.recommendations}.`;
                    }
                }
            }

            // Fetch upcoming classes
            const upcomingClasses = await query(
                "SELECT module_name, date, start_time FROM classes_scheduled WHERE instructor_id = $1 AND date >= CURRENT_DATE ORDER BY date ASC, start_time ASC LIMIT 3",
                [req.user.id]
            );
            if (upcomingClasses.rows.length > 0) {
                systemContext += `\nUpcoming classes: ` + upcomingClasses.rows.map(c => `${c.module_name} on ${c.date.toISOString().split('T')[0]} at ${c.start_time}`).join(', ');
            }
        } catch (dbErr) {
            console.error("Error fetching context:", dbErr);
            // Non-fatal, just continue with less context
        }

        systemContext += `\n\nProvide an intelligent, analytical, and highly contextual response to their latest message based on this real-time system data. Do not just output static templates. Provide real advice. Keep formatting clean with markdown.`;

        // Map frontend messages to Gemini API format
        const history = messages.slice(0, -1).map(m => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }]
        }));

        const lastMessage = messages[messages.length - 1].content;

        // Call Gemini
        const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: [...history, { role: 'user', parts: [{ text: lastMessage }] }],
            config: {
                systemInstruction: systemContext,
                temperature: 0.7
            }
        });

        const aiResponse = response.text;

        // Save conversation
        await query(
            "INSERT INTO ai_conversations (conversation_type, user_id, centre_id, user_messages, ai_responses, generated_content) VALUES ($1, $2, $3, $4, $5, $6)", 
            [
                conversation_type, 
                req.user.id, 
                req.user.centre_id, 
                JSON.stringify(messages), 
                JSON.stringify([{ role: 'assistant', content: aiResponse }]), 
                aiResponse
            ]
        );

        res.json({ response: aiResponse, conversation_type: conversation_type });
    } catch (error) { 
        console.error("AI Error:", error);
        res.status(500).json({ error: 'Internal server error', details: error.message }); 
    }
});

module.exports = router;
