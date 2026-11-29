// backend/routes/activity.routes.js
import express from 'express';
import { authenticate } from '../middleware/authMiddleware.js';
import pool from '../db/db.js';

const router = express.Router();

// Get user activities
router.get('/', authenticate, async (req, res) => {
  let client;
  try {
    client = await pool.connect();
    const { limit = 50, offset = 0, type, startDate, endDate } = req.query;
    
    let query = `
      SELECT activity_logs.*, created_at AS timestamp, ip_address AS ip
      FROM activity_logs
      WHERE user_id = $1
    `;
    const params = [req.user.id];
    let paramIndex = 2;
    
    if (type && type !== 'all') {
      query += ` AND type = $${paramIndex}`;
      params.push(type);
      paramIndex++;
    }
    
    if (startDate) {
      query += ` AND created_at >= $${paramIndex}`;
      params.push(startDate);
      paramIndex++;
    }
    
    if (endDate) {
      query += ` AND created_at < $${paramIndex}::date + interval '1 day'`;
      params.push(endDate);
      paramIndex++;
    }
    
    query += ` ORDER BY created_at DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
    params.push(limit, offset);
    
    const result = await client.query(query, params);
    
    res.json({
      success: true,
      data: result.rows,
      pagination: {
        limit: parseInt(limit),
        offset: parseInt(offset),
        total: result.rows.length
      }
    });
    
  } catch (error) {
    console.error('Error fetching activities:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch activities' });
  } finally {
    if (client) client.release();
  }
});

// Log an activity (called from other routes)
export const logActivity = async (userId, type, description, details = null, req = null) => {
  const client = await pool.connect();
  try {
    const ip = req?.ip || req?.connection?.remoteAddress || null;
    const userAgent = req?.headers['user-agent'] || null;
    
    await client.query(
      `INSERT INTO activity_logs (user_id, type, description, details, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, type, description, details, ip, userAgent]
    );
  } catch (error) {
    console.error('Error logging activity:', error);
  } finally {
    client.release();
  }
};

// Export activities
router.get('/export', authenticate, async (req, res) => {
  let client;
  try {
    client = await pool.connect();
    const { type, search, startDate, endDate } = req.query;
    
    let query = `
      SELECT type, description, details, ip_address, user_agent, created_at 
      FROM activity_logs 
      WHERE user_id = $1
    `;
    const params = [req.user.id];
    let paramIndex = 2;
    
    if (type && type !== 'all') {
      query += ` AND type = $${paramIndex}`;
      params.push(type);
      paramIndex++;
    }

    if (search) {
      query += ` AND (description ILIKE $${paramIndex} OR details ILIKE $${paramIndex})`;
      params.push(`%${search}%`);
      paramIndex++;
    }

    if (startDate) {
      query += ` AND created_at >= $${paramIndex}`;
      params.push(startDate);
      paramIndex++;
    }
    
    if (endDate) {
      query += ` AND created_at < $${paramIndex}::date + interval '1 day'`;
      params.push(endDate);
      paramIndex++;
    }
    
    query += ` ORDER BY created_at DESC`;
    
    const result = await client.query(query, params);
    
    // Convert to CSV
    const headers = ['Type', 'Description', 'Details', 'IP Address', 'User Agent', 'Timestamp'];
    const escapeCsvCell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csvRows = [
      headers.map(escapeCsvCell).join(','),
      ...result.rows.map((row) => [
        row.type,
        row.description,
        row.details,
        row.ip_address,
        row.user_agent,
        row.created_at ? new Date(row.created_at).toISOString() : ''
      ].map(escapeCsvCell).join(','))
    ];
    const csv = csvRows.join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename=activity-log-${Date.now()}.csv`);
    res.send(csv);
    
  } catch (error) {
    console.error('Error exporting activities:', error);
    res.status(500).json({ success: false, message: 'Failed to export activities' });
  } finally {
    if (client) client.release();
  }
});

router.delete('/', authenticate, async (req, res) => {
  let client;
  try {
    client = await pool.connect();
    const result = await client.query(
      'DELETE FROM activity_logs WHERE user_id = $1',
      [req.user.id]
    );

    res.json({
      success: true,
      message: 'Activity log cleared',
      deletedCount: result.rowCount
    });
  } catch (error) {
    console.error('Error clearing activities:', error);
    res.status(500).json({ success: false, message: 'Failed to clear activity log' });
  } finally {
    if (client) client.release();
  }
});

export default router;