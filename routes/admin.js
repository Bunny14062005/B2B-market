const express = require("express");
const bcrypt = require("bcryptjs");

const pool = require("../config/db");
const authenticateUser = require("../middleware/auth");
const authorizeRole = require("../middleware/authorizeRole");

const router = express.Router();

const handleError = (res, error) => {
  if (error.code === "ER_DUP_ENTRY") {
    return res.status(409).json({
      success: false,
      message: "An account with this email already exists",
    });
  }

  console.error(error);

  return res.status(500).json({
    success: false,
    message: "Internal server error",
  });
};

// BUYER DASHBOARD
router.get(
  "/buyer/dashboard",
  authenticateUser,
  authorizeRole("buyer"),
  (req, res) => {
    return res.status(200).json({
      success: true,
      message: "Welcome to the buyer dashboard",
      buyer: {
        id: req.user.buyer_id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
      },
    });
  },
);

// VENDOR DASHBOARD
router.get(
  "/vendor/dashboard",
  authenticateUser,
  authorizeRole("vendor"),
  (req, res) => {
    return res.status(200).json({
      success: true,
      message: "Welcome to vendor dashboard",
      vendor: {
        id: req.user.vendor_id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
      },
    });
  },
);

// ADMIN DASHBOARD
router.get(
  "/admin/dashboard",
  authenticateUser,
  authorizeRole("admin"),
  (req, res) => {
    return res.status(200).json({
      success: true,
      message: "Welcome to admin dashboard",
      admin: {
        id: req.user.user_id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
      },
    });
  },
);

// CREATE ANOTHER ADMIN (ADMIN ONLY)
router.post(
  "/admin/admins",
  authenticateUser,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const { name, email, password, phone } = req.body;

      if (
        typeof name !== "string" ||
        typeof email !== "string" ||
        typeof password !== "string" ||
        typeof phone !== "string"
      ) {
        return res.status(400).json({
          success: false,
          message: "Name, email, password and phone are required",
        });
      }

      const cleanName = name.trim();
      const cleanEmail = email.trim().toLowerCase();
      const cleanPhone = phone.trim();

      if (!cleanName || !cleanEmail || !cleanPhone) {
        return res.status(400).json({
          success: false,
          message: "Fields cannot contain only spaces",
        });
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid email address",
        });
      }

      if (password.length < 8) {
        return res.status(400).json({
          success: false,
          message: "Password must contain at least 8 characters",
        });
      }

      const [existingUsers] = await pool.execute(
        "SELECT user_id FROM users WHERE email = ? LIMIT 1",
        [cleanEmail],
      );

      if (existingUsers.length > 0) {
        return res.status(409).json({
          success: false,
          message: "An account with this email already exists",
        });
      }

      const hashedPassword = await bcrypt.hash(password, 12);

      const [result] = await pool.execute(
        `INSERT INTO users
          (name, email, password, phone, role, buyer_id, vendor_id)
         VALUES (?, ?, ?, ?, 'admin', NULL, NULL)`,
        [cleanName, cleanEmail, hashedPassword, cleanPhone],
      );

      return res.status(201).json({
        success: true,
        message: "Admin account created successfully",
        admin: {
          id: result.insertId,
          name: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          role: "admin",
        },
      });
    } catch (error) {
      return handleError(res, error);
    }
  },
);

// GET ALL USERS (ADMIN ONLY)
router.get(
  "/admin/users",
  authenticateUser,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const { role } = req.query;

      let sql = `
        SELECT
          user_id,
          name,
          email,
          phone,
          role,
          buyer_id,
          vendor_id,
          is_active,
          created_at
        FROM users
      `;

      const values = [];

      if (role) {
        if (!["buyer", "vendor", "admin"].includes(role)) {
          return res.status(400).json({
            success: false,
            message: "Invalid role filter",
          });
        }

        sql += " WHERE role = ?";
        values.push(role);
      }

      sql += " ORDER BY created_at DESC";

      const [rows] = await pool.execute(sql, values);

      const users = rows.map((user) => ({
        id: user.user_id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        buyer: user.buyer_id,
        vendor: user.vendor_id,
        isActive: Boolean(user.is_active),
        createdAt: user.created_at,
      }));

      return res.status(200).json({
        success: true,
        count: users.length,
        users,
      });
    } catch (error) {
      return handleError(res, error);
    }
  },
);

// ACTIVATE OR DEACTIVATE A USER (ADMIN ONLY)
router.patch(
  "/admin/users/:id/status",
  authenticateUser,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const userId = Number(req.params.id);
      const { isActive } = req.body;

      if (!Number.isSafeInteger(userId) || userId < 1) {
        return res.status(400).json({
          success: false,
          message: "Invalid user ID",
        });
      }

      if (typeof isActive !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isActive must be true or false",
        });
      }

      if (userId === req.user.user_id && !isActive) {
        return res.status(400).json({
          success: false,
          message: "You cannot deactivate your own account",
        });
      }

      const [result] = await pool.execute(
        "UPDATE users SET is_active = ? WHERE user_id = ?",
        [isActive, userId],
      );

      if (result.affectedRows === 0) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      return res.status(200).json({
        success: true,
        message: `User account ${isActive ? "activated" : "deactivated"} successfully`,
      });
    } catch (error) {
      return handleError(res, error);
    }
  },
);

module.exports = router;
