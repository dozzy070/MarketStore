// backend/routes/adminRoutes.js - Fixed vendors endpoint
import express from 'express';
import bcrypt from 'bcrypt';
import { authenticate, isAdmin } from '../middleware/authMiddleware.js';
import pool from '../db/db.js';
import { sendVendorApprovalEmail, sendVendorRejectionEmail } from '../services/emailService.js';
import { ensureStoreSchema } from '../models/store.model.js';


const router = express.Router();

// Apply admin middleware to all routes
router.use(authenticate, isAdmin);

/* ------------------------- USERS ------------------------- */

// Get all users
router.get('/users', async (req, res) => {
  const client = await pool.connect();
  try {
    console.log('📊 Fetching all users...');
    
    const result = await client.query(`
      SELECT 
        u.id, 
        u.full_name, 
        u.email, 
        u.phone_number, 
        u.location, 
        u.role,
        u.is_vendor, 
        u.is_admin, 
        u.verified, 
        u.created_at,
        CASE
          WHEN u.verified = true OR va.status = 'approved' THEN 'approved'
          ELSE va.status
        END AS vendor_status,
        va.business_name
      FROM users u
      LEFT JOIN LATERAL (
        SELECT status, business_name
        FROM vendor_applications
        WHERE user_id = u.id
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      ) va ON true
      ORDER BY u.created_at DESC
    `);
    
    console.log(`✅ Found ${result.rows.length} users`);
    res.json(result.rows);
  } catch (error) {
    console.error('❌ Get users error:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  } finally {
    client.release();
  }
});

// Update user role
router.patch('/users/:id/role', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  const { role } = req.body;

  if (!['user', 'vendor', 'admin'].includes(role)) {
    return res.status(400).json({ error: 'Invalid role' });
  }

  try {
    const result = await client.query(`
      UPDATE users
      SET role = $1, is_vendor = $2, is_admin = $3, updated_at = NOW()
      WHERE id = $4
      RETURNING id, full_name, email, role
    `, [role, role === 'vendor', role === 'admin', id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ 
      success: true, 
      message: `User role updated to ${role}`, 
      user: result.rows[0] 
    });
  } catch (error) {
    console.error('❌ Update role error:', error);
    res.status(500).json({ error: 'Failed to update role' });
  } finally {
    client.release();
  }
});

// Delete user
router.delete('/users/:id', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;

  try {
    const result = await client.query(
      'DELETE FROM users WHERE id = $1 RETURNING id', 
      [id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ success: true, message: 'User deleted successfully' });
  } catch (error) {
    console.error('❌ Delete user error:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  } finally {
    client.release();
  }
});

/* ------------------------- VENDORS ------------------------- */

// Get all vendors (including pending) - FIXED VERSION
router.get('/vendors', async (req, res) => {
  const client = await pool.connect();
  try {
    console.log('📊 Fetching all vendors...');
    
    // First, check if orders table has vendor_id column
    const hasVendorId = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.columns 
        WHERE table_name = 'orders' AND column_name = 'vendor_id'
      );
    `);
    
    // Build query based on available columns
    let totalSalesQuery;
    if (hasVendorId.rows[0].exists) {
      totalSalesQuery = `(
        SELECT COALESCE(SUM(o.total), 0) 
        FROM orders o 
        WHERE o.vendor_id = u.id AND o.status = 'delivered'
      ) AS total_sales`;
    } else {
      // If no vendor_id in orders, use 0
      totalSalesQuery = `0 AS total_sales`;
    }
    
    const result = await client.query(`
      SELECT 
        u.id,
        u.full_name AS owner_name,
        u.email,
        u.phone_number AS phone,
        u.location AS address,
        u.verified,
        u.created_at AS joined_date,
        COALESCE(va.business_name, u.full_name) AS business_name,
        CASE
          WHEN u.verified = true OR va.status = 'approved' THEN 'approved'
          ELSE COALESCE(va.status, 'pending')
        END AS status,
        COALESCE(va.documents, '[]') AS documents,
        COALESCE(va.description, u.bio, '') AS description,
        (
          SELECT COUNT(*) FROM products WHERE vendor_id = u.id
        ) AS products_count,
        ${totalSalesQuery}
      FROM users u
      LEFT JOIN LATERAL (
        SELECT business_name, status, documents, description
        FROM vendor_applications
        WHERE user_id = u.id
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      ) va ON true
      WHERE (u.role = 'vendor' OR u.is_vendor = true)
      ORDER BY 
        CASE
          WHEN u.verified = true OR va.status = 'approved' THEN 1
          WHEN COALESCE(va.status, 'pending') = 'pending' THEN 0
          ELSE 1
        END,
        u.created_at DESC
    `);
    
    console.log(`✅ Found ${result.rows.length} vendors`);
    console.log('Pending vendors:', result.rows.filter(v => v.status === 'pending').length);
    
    res.json({
      success: true,
      data: result.rows
    });
    
  } catch (error) {
    console.error('❌ Error fetching vendors:', error);
    console.error('Error details:', error.message);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch vendors',
      error: error.message 
    });
  } finally {
    client.release();
  }
});

// Get pending vendors count
router.get('/vendors/pending/count', async (req, res) => {
  const client = await pool.connect();
  try {
    const result = await client.query(`
      SELECT COUNT(*) AS count
      FROM users u
      LEFT JOIN LATERAL (
        SELECT status
        FROM vendor_applications
        WHERE user_id = u.id
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      ) va ON true
      WHERE (u.role = 'vendor' OR u.is_vendor = true)
        AND NOT u.verified
        AND COALESCE(va.status, 'pending') = 'pending'
    `);
    const count = parseInt(result.rows[0]?.count || 0, 10);
    console.log(`Found ${count} pending vendors`);
    
    res.json({ 
      success: true, 
      count 
    });
    
  } catch (error) {
    console.error('Error fetching pending vendors count:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch pending vendors count' });
  } finally {
    client.release();
  }
});

// Get single vendor details
router.get('/vendors/:id', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  
  try {
    const hasVendorId = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.columns 
        WHERE table_name = 'orders' AND column_name = 'vendor_id'
      );
    `);
    
    let totalSalesQuery;
    if (hasVendorId.rows[0].exists) {
      totalSalesQuery = `(
        SELECT COALESCE(SUM(o.total), 0) 
        FROM orders o 
        WHERE o.vendor_id = u.id AND o.status = 'delivered'
      ) AS total_sales`;
    } else {
      totalSalesQuery = `0 AS total_sales`;
    }
    
    const result = await client.query(`
      SELECT 
        u.id,
        u.full_name AS owner_name,
        u.email,
        u.phone_number AS phone,
        u.location AS address,
        u.verified,
        u.bio,
        u.created_at AS joined_date,
        COALESCE(va.business_name, u.full_name) AS business_name,
        CASE
          WHEN u.verified = true OR va.status = 'approved' THEN 'approved'
          ELSE COALESCE(va.status, 'pending')
        END AS status,
        va.documents,
        va.description,
        va.rejection_reason,
        (
          SELECT COUNT(*) FROM products WHERE vendor_id = u.id
        ) AS products_count,
        ${totalSalesQuery}
      FROM users u
      LEFT JOIN LATERAL (
        SELECT business_name, status, documents, description, rejection_reason
        FROM vendor_applications
        WHERE user_id = u.id
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      ) va ON true
      WHERE u.id = $1 AND (u.role = 'vendor' OR u.is_vendor = true)
    `, [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ 
        success: false, 
        message: 'Vendor not found' 
      });
    }
    
    res.json({
      success: true,
      data: result.rows[0]
    });
    
  } catch (error) {
    console.error('❌ Error fetching vendor:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch vendor details' 
    });
  } finally {
    client.release();
  }
});

// Approve vendor
router.put('/vendors/:id/approve', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  let transactionStarted = false;
  
  try {
    await ensureStoreSchema();
    await client.query('BEGIN');
    transactionStarted = true;
    
    console.log(`📝 Approving vendor ID: ${id}`);
    
    const applicationResult = await client.query(
      `SELECT business_name, business_address, business_phone, description
       FROM vendor_applications
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [id]
    );
    const application = applicationResult.rows[0] || {};

    // Update user to verified vendor
    const userResult = await client.query(
      `UPDATE users 
       SET verified = true, 
           is_vendor = true, 
           role = 'vendor', 
           updated_at = NOW()
       WHERE id = $1
        RETURNING id, full_name, email, verified, is_vendor, role`,
      [id]
    );
    
    if (userResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ 
        success: false, 
        message: 'User not found' 
      });
    }
    const user = userResult.rows[0];
    const storeName = application.business_name?.trim() || user.full_name;

    // Update vendor application status
    await client.query(
      `UPDATE vendor_applications 
       SET status = 'approved', 
           reviewed_at = NOW()
       WHERE user_id = $1
      `,
      [id]
    );

    const approvalState = await client.query(`
      SELECT u.verified, va.status AS application_status
      FROM users u
      LEFT JOIN LATERAL (
        SELECT status
        FROM vendor_applications
        WHERE user_id = u.id
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      ) va ON true
      WHERE u.id = $1
    `, [id]);

    if (
      !approvalState.rows[0]?.verified ||
      (approvalState.rows[0]?.application_status &&
        approvalState.rows[0].application_status !== 'approved')
    ) {
      throw new Error('Vendor approval did not persist to the database');
    }

    const storeResult = await client.query(`
      INSERT INTO vendor_stores (
        vendor_id, store_name, store_description, store_email, store_phone,
        store_address, slug, status, created_at, updated_at
      ) VALUES (
        $1::integer, $2, $3, $4, $5, $6,
        COALESCE(
          NULLIF(TRIM(BOTH '-' FROM REGEXP_REPLACE(LOWER($2), '[^a-z0-9]+', '-', 'g')), ''),
          'store'
        ) || '-' || $1::text,
        'draft', NOW(), NOW()
      )
      ON CONFLICT (vendor_id) DO UPDATE SET
        store_name = COALESCE(NULLIF(BTRIM(vendor_stores.store_name), ''), EXCLUDED.store_name),
        store_description = COALESCE(NULLIF(BTRIM(vendor_stores.store_description), ''), EXCLUDED.store_description),
        store_email = COALESCE(NULLIF(BTRIM(vendor_stores.store_email), ''), EXCLUDED.store_email),
        store_phone = COALESCE(NULLIF(BTRIM(vendor_stores.store_phone), ''), EXCLUDED.store_phone),
        store_address = COALESCE(NULLIF(BTRIM(vendor_stores.store_address), ''), EXCLUDED.store_address),
        slug = COALESCE(NULLIF(BTRIM(vendor_stores.slug), ''), EXCLUDED.slug),
        updated_at = NOW()
      RETURNING store_name, slug, status
    `, [
      user.id,
      storeName,
      application.description || '',
      user.email,
      application.business_phone || user.phone_number || '',
      application.business_address || user.location || ''
    ]);

    await client.query('COMMIT');
    transactionStarted = false;
    
    let emailSent = false;
    try {
      const emailResult = await sendVendorApprovalEmail(user, storeName);
      emailSent = emailResult.success;
      if (!emailSent) {
        console.error(`Vendor approval email was not sent to ${user.email}: ${emailResult.error}`);
      }
    } catch (emailError) {
      console.error(`Vendor approval email failed for ${user.email}:`, emailError);
    }
    console.log(`✅ Vendor approved: ${user.email}`);
    
    res.json({
      success: true,
      message: 'Vendor approved successfully',
      emailSent,
      vendor: {
        ...user,
        status: 'approved',
        application_status: approvalState.rows[0].application_status
      },
      store: storeResult.rows[0]
    });
    
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK');
    console.error('❌ Error approving vendor:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to approve vendor',
      error: error.message 
    });
  } finally {
    client.release();
  }
});

// Reject vendor
router.put('/vendors/:id/reject', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  const { reason } = req.body;
  let transactionStarted = false;
  
  try {
    await client.query('BEGIN');
    transactionStarted = true;

    const userResult = await client.query(
      `SELECT id, full_name, email FROM users WHERE id = $1`,
      [id]
    );
    const appResult = await client.query(
      `SELECT business_name FROM vendor_applications
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [id]
    );
    if (userResult.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const user = userResult.rows[0];
    const businessName = appResult.rows[0]?.business_name || user.full_name;
    await client.query(
      `UPDATE vendor_applications 
       SET status = 'rejected', 
           reviewed_at = NOW(), 
           rejection_reason = $1
       WHERE user_id = $2`,
      [reason || 'No reason provided', id]
    );
    
    // Update user to mark as not vendor
    await client.query(
      `UPDATE users 
       SET is_vendor = false, 
           verified = false,
           updated_at = NOW()
       WHERE id = $1`,
      [id]
    );
    
    await client.query('COMMIT');
    transactionStarted = false;
    
    sendVendorRejectionEmail(user, businessName, reason).catch(err =>
      console.error('Rejection email error:', err)
    );
    console.log(`✅ Vendor rejected: ${user.email}`);
    
    res.json({
      success: true,
      message: 'Vendor application rejected'
    });
    
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK');
    console.error('❌ Error rejecting vendor:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to reject vendor',
      error: error.message 
    });
  } finally {
    client.release();
  }
});

/* ------------------------- PRODUCTS ------------------------- */

// Get all products (admin view)
router.get('/products', async (req, res) => {
  const client = await pool.connect();
  try {
    const result = await client.query(`
      SELECT p.*, u.full_name AS vendor_name, c.name AS category_name
      FROM products p
      LEFT JOIN users u ON p.vendor_id = u.id
      LEFT JOIN categories c ON p.category_id = c.id
      ORDER BY p.created_at DESC
    `);
    res.json(result.rows);
  } catch (error) {
    console.error('❌ Get admin products error:', error);
    res.status(500).json({ error: 'Failed to fetch products' });
  } finally {
    client.release();
  }
});

// Get pending products count
router.get('/products/pending/count', async (req, res) => {
  const client = await pool.connect();
  try {
    let count = 0;
    
    const tableExists = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_name = 'products'
      );
    `);
    
    if (tableExists.rows[0].exists) {
      const hasStatus = await client.query(`
        SELECT EXISTS (
          SELECT FROM information_schema.columns 
          WHERE table_name = 'products' AND column_name = 'status'
        );
      `);
      
      if (hasStatus.rows[0].exists) {
        const result = await client.query(
          `SELECT COUNT(*) as count FROM products WHERE status = 'pending'`
        );
        count = parseInt(result.rows[0]?.count || 0);
      } else {
        const hasPublished = await client.query(`
          SELECT EXISTS (
            SELECT FROM information_schema.columns 
            WHERE table_name = 'products' AND column_name = 'published'
          );
        `);
        
        if (hasPublished.rows[0].exists) {
          const result = await client.query(
            `SELECT COUNT(*) as count FROM products WHERE published = false`
          );
          count = parseInt(result.rows[0]?.count || 0);
        }
      }
    }
    
    res.json({ success: true, count });
  } catch (error) {
    console.error('Error fetching pending products count:', error);
    res.json({ success: true, count: 0 });
  } finally {
    client.release();
  }
});

// Approve product
router.put('/products/:id/approve', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  
  try {
    const result = await client.query(`
      UPDATE products 
      SET status = 'published', published = true, updated_at = NOW()
      WHERE id = $1 
      RETURNING *
    `, [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }
    
    res.json({
      success: true,
      message: 'Product approved successfully',
      product: result.rows[0]
    });
  } catch (error) {
    console.error('❌ Error approving product:', error);
    res.status(500).json({ success: false, message: 'Failed to approve product' });
  } finally {
    client.release();
  }
});

// Delete product
router.delete('/products/:id', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  
  try {
    const result = await client.query(
      'DELETE FROM products WHERE id = $1 RETURNING id',
      [id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }
    
    res.json({ success: true, message: 'Product deleted successfully' });
  } catch (error) {
    console.error('❌ Error deleting product:', error);
    res.status(500).json({ success: false, message: 'Failed to delete product' });
  } finally {
    client.release();
  }
});

/* ------------------------- ORDERS ------------------------- */

// Get all orders
router.get('/orders', async (req, res) => {
  const client = await pool.connect();
  try {
    const result = await client.query(`
      SELECT o.*, u.full_name AS customer_name, u.email AS customer_email,
        u.phone_number AS customer_phone,
        COALESCE((
          SELECT json_agg(json_build_object(
            'id', oi.id,
            'product_id', oi.product_id,
            'product_name', p.name,
            'quantity', oi.quantity,
            'price', oi.price
          ))
          FROM order_items oi
          LEFT JOIN products p ON p.id = oi.product_id
          WHERE oi.order_id = o.id
        ), '[]'::json) AS items
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.id
      ORDER BY o.created_at DESC
    `);
    res.json(result.rows);
  } catch (error) {
    console.error('❌ Get admin orders error:', error);
    res.status(500).json({ error: 'Failed to fetch orders' });
  } finally {
    client.release();
  }
});

// Update order status
router.put('/orders/:id/status', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  const { status } = req.body;
  
  try {
    const result = await client.query(`
      UPDATE orders 
      SET status = $1, updated_at = NOW()
      WHERE id = $2 
      RETURNING *
    `, [status, id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    
    res.json({
      success: true,
      message: 'Order status updated',
      order: result.rows[0]
    });
  } catch (error) {
    console.error('❌ Error updating order:', error);
    res.status(500).json({ success: false, message: 'Failed to update order' });
  } finally {
    client.release();
  }
});

/* ------------------------- REVIEWS ------------------------- */

// Get all reviews
router.get('/reviews', async (req, res) => {
  const client = await pool.connect();
  try {
    console.log('Fetching all reviews...');
    
    const result = await client.query(`
      SELECT 
        r.*,
        u.full_name AS user_name,
        u.email AS user_email,
        p.name AS product_name,
        p.id AS product_id
      FROM reviews r
      LEFT JOIN users u ON r.user_id = u.id
      LEFT JOIN products p ON r.product_id = p.id
      ORDER BY r.created_at DESC
    `);
    
    console.log(`Found ${result.rows.length} reviews`);
    
    res.json({
      success: true,
      data: result.rows
    });
  } catch (error) {
    console.error('❌ Error fetching reviews:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch reviews',
      error: error.message 
    });
  } finally {
    client.release();
  }
});

// Get pending reviews count
router.get('/reviews/pending/count', async (req, res) => {
  const client = await pool.connect();
  try {
    let count = 0;
    
    const tableExists = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_name = 'reviews'
      );
    `);
    
    if (tableExists.rows[0].exists) {
      const hasStatus = await client.query(`
        SELECT EXISTS (
          SELECT FROM information_schema.columns 
          WHERE table_name = 'reviews' AND column_name = 'status'
        );
      `);
      
      if (hasStatus.rows[0].exists) {
        const result = await client.query(
          `SELECT COUNT(*) as count FROM reviews WHERE status = 'pending'`
        );
        count = parseInt(result.rows[0]?.count || 0);
      }
    }
    
    res.json({ success: true, count });
  } catch (error) {
    console.error('Error fetching pending reviews count:', error);
    res.json({ success: true, count: 0 });
  } finally {
    client.release();
  }
});

// Approve review
router.put('/reviews/:id/approve', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  
  try {
    const result = await client.query(`
      UPDATE reviews 
      SET status = 'approved', updated_at = NOW() 
      WHERE id = $1 
      RETURNING *
    `, [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Review not found' });
    }
    
    res.json({
      success: true,
      message: 'Review approved successfully',
      review: result.rows[0]
    });
  } catch (error) {
    console.error('❌ Error approving review:', error);
    res.status(500).json({ success: false, message: 'Failed to approve review' });
  } finally {
    client.release();
  }
});

// Reject review
router.put('/reviews/:id/reject', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  
  try {
    const result = await client.query(`
      UPDATE reviews 
      SET status = 'rejected', updated_at = NOW() 
      WHERE id = $1 
      RETURNING *
    `, [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Review not found' });
    }
    
    res.json({
      success: true,
      message: 'Review rejected successfully',
      review: result.rows[0]
    });
  } catch (error) {
    console.error('❌ Error rejecting review:', error);
    res.status(500).json({ success: false, message: 'Failed to reject review' });
  } finally {
    client.release();
  }
});

// Delete review
router.delete('/reviews/:id', async (req, res) => {
  const client = await pool.connect();
  const { id } = req.params;
  
  try {
    const result = await client.query(
      'DELETE FROM reviews WHERE id = $1 RETURNING id',
      [id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Review not found' });
    }
    
    res.json({
      success: true,
      message: 'Review deleted successfully'
    });
  } catch (error) {
    console.error('❌ Error deleting review:', error);
    res.status(500).json({ success: false, message: 'Failed to delete review' });
  } finally {
    client.release();
  }
});

/* ------------------------- ANALYTICS & DASHBOARD ------------------------- */

// Dashboard stats
router.get('/dashboard/stats', async (req, res) => {
  const client = await pool.connect();
  try {
    const [products, orders, users, revenue] = await Promise.all([
      client.query('SELECT COUNT(*) FROM products'),
      client.query('SELECT COUNT(*) FROM orders'),
      client.query("SELECT COUNT(*) FROM users WHERE role = 'user'"),
      client.query("SELECT COALESCE(SUM(total), 0) as total FROM orders WHERE status = 'delivered'")
    ]);

    res.json({
      totalProducts: parseInt(products.rows[0].count),
      totalOrders: parseInt(orders.rows[0].count),
      totalUsers: parseInt(users.rows[0].count),
      totalRevenue: parseFloat(revenue.rows[0].total)
    });
  } catch (error) {
    console.error('Dashboard stats error:', error);
    res.status(500).json({ error: 'Failed to fetch stats' });
  } finally {
    client.release();
  }
});

// Analytics
router.get('/analytics', async (req, res) => {
  const client = await pool.connect();
  try {
    console.log('📊 Fetching analytics data...');
    
    const now = new Date();
    const thirtyDaysAgo = new Date(now);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const sixtyDaysAgo = new Date(now);
    sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);
    
    // Get counts
    const totalUsers = await client.query("SELECT COUNT(*) FROM users WHERE role = 'user'");
    const newUsers = await client.query(
      "SELECT COUNT(*) FROM users WHERE role = 'user' AND created_at >= $1", 
      [thirtyDaysAgo]
    );
    const previousNewUsers = await client.query(
      "SELECT COUNT(*) FROM users WHERE role = 'user' AND created_at >= $1 AND created_at < $2",
      [sixtyDaysAgo, thirtyDaysAgo]
    );
    const totalVendors = await client.query(
      "SELECT COUNT(*) FROM users WHERE role = 'vendor' OR is_vendor = true"
    );
    const pendingVendors = await client.query(`
      SELECT COUNT(*)
      FROM users u
      LEFT JOIN LATERAL (
        SELECT status
        FROM vendor_applications
        WHERE user_id = u.id
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      ) va ON true
      WHERE (u.role = 'vendor' OR u.is_vendor = true)
        AND NOT u.verified
        AND COALESCE(va.status, 'pending') = 'pending'
    `);
    const totalProducts = await client.query("SELECT COUNT(*) FROM products");
    const productStatusColumn = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'products' AND column_name = 'status'
      ) AS exists
    `);
    const productPublishedColumn = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'products' AND column_name = 'published'
      ) AS exists
    `);
    let pendingProducts = 0;
    if (productStatusColumn.rows[0].exists) {
      const result = await client.query("SELECT COUNT(*) FROM products WHERE status = 'pending'");
      pendingProducts = parseInt(result.rows[0].count, 10);
    } else if (productPublishedColumn.rows[0].exists) {
      const result = await client.query('SELECT COUNT(*) FROM products WHERE published = false');
      pendingProducts = parseInt(result.rows[0].count, 10);
    }
    const totalOrders = await client.query("SELECT COUNT(*) FROM orders");
    const pendingOrders = await client.query("SELECT COUNT(*) FROM orders WHERE status = 'pending'");
    const currentRevenue = await client.query(
      "SELECT COALESCE(SUM(total), 0) AS revenue FROM orders WHERE status = 'delivered' AND created_at >= $1",
      [thirtyDaysAgo]
    );
    const previousRevenue = await client.query(
      "SELECT COALESCE(SUM(total), 0) AS revenue FROM orders WHERE status = 'delivered' AND created_at >= $1 AND created_at < $2",
      [sixtyDaysAgo, thirtyDaysAgo]
    );
    const totalRevenue = await client.query(
      "SELECT COALESCE(SUM(total), 0) AS revenue FROM orders WHERE status = 'delivered'"
    );
    const averageOrderValue = await client.query(
      'SELECT COALESCE(AVG(total), 0) AS average_order_value FROM orders'
    );
    const returningCustomers = await client.query(`
      WITH customer_orders AS (
        SELECT user_id, COUNT(*) AS order_count
        FROM orders
        WHERE user_id IS NOT NULL
        GROUP BY user_id
      )
      SELECT CASE
        WHEN COUNT(*) = 0 THEN 0
        ELSE ROUND(100.0 * COUNT(*) FILTER (WHERE order_count > 1) / COUNT(*), 1)
      END AS percentage
      FROM customer_orders
    `);
    const categoryCounts = await client.query(`
      SELECT c.name, COUNT(p.id)::int AS product_count
      FROM categories c
      LEFT JOIN products p ON p.category_id = c.id
      GROUP BY c.id, c.name
      ORDER BY product_count DESC, c.name ASC
    `);
    const totalCategorizedProducts = categoryCounts.rows.reduce(
      (sum, category) => sum + category.product_count,
      0
    );
    const categories = categoryCounts.rows.map((category) => ({
      name: category.name,
      count: totalCategorizedProducts
        ? Math.round((category.product_count / totalCategorizedProducts) * 1000) / 10
        : 0
    }));
    const recentOrders = await client.query(`
      SELECT o.id, o.total, o.status, o.created_at, u.full_name AS customer_name
      FROM orders o
      LEFT JOIN users u ON u.id = o.user_id
      ORDER BY o.created_at DESC
      LIMIT 5
    `);

    const getGrowth = (current, previous) => {
      const currentValue = Number(current);
      const previousValue = Number(previous);
      if (previousValue === 0) return currentValue > 0 ? 100 : 0;
      return Math.round(((currentValue - previousValue) / previousValue) * 1000) / 10;
    };
    
    // Monthly revenue
    const monthlyRevenue = [];
    for (let i = 5; i >= 0; i--) {
      const month = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const nextMonth = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
      
      const result = await client.query(
        "SELECT COALESCE(SUM(total), 0) as revenue FROM orders WHERE status = 'delivered' AND created_at >= $1 AND created_at < $2",
        [month, nextMonth]
      );
      monthlyRevenue.push({
        month: month.toLocaleString('default', { month: 'short' }),
        revenue: parseFloat(result.rows[0]?.revenue || 0)
      });
    }
    
    res.json({
      success: true,
      data: {
        summary: {
          users: { 
            total: parseInt(totalUsers.rows[0].count), 
            new: parseInt(newUsers.rows[0].count),
            growth: getGrowth(newUsers.rows[0].count, previousNewUsers.rows[0].count)
          },
          vendors: {
            total: parseInt(totalVendors.rows[0].count),
            pending: parseInt(pendingVendors.rows[0].count)
          },
          products: {
            total: parseInt(totalProducts.rows[0].count),
            pending: pendingProducts
          },
          orders: {
            total: parseInt(totalOrders.rows[0].count),
            pending: parseInt(pendingOrders.rows[0].count)
          },
          revenue: {
            total: parseFloat(totalRevenue.rows[0].revenue),
            growth: getGrowth(currentRevenue.rows[0].revenue, previousRevenue.rows[0].revenue)
          }
        },
        monthlyRevenue,
        categories,
        recentOrders: recentOrders.rows,
        metrics: {
          averageOrderValue: parseFloat(averageOrderValue.rows[0].average_order_value),
          returningCustomers: parseFloat(returningCustomers.rows[0].percentage)
        }
      }
    });
  } catch (error) {
    console.error('❌ Analytics error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch analytics' });
  } finally {
    client.release();
  }
});


export default router;