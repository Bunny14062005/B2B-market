const express = require("express");

const Category = require("../models/Category");
const pool = require("../config/db");
const authenticateUser = require("../middleware/auth");
const authorizeRole = require("../middleware/authorizeRole");

const router = express.Router();

const isValidId = (id) =>
  /^[1-9]\d*$/.test(String(id)) && Number.isSafeInteger(Number(id));

const isValidVendorId = (id) => isValidId(id);

const handleError = (res, error) => {
  if (error.code === "ER_DUP_ENTRY") {
    return res.status(409).json({
      success: false,
      message: "Category name already exists for this vendor",
    });
  }

  if (
    error.code === "ER_ROW_IS_REFERENCED_2" ||
    error.code === "ER_NO_REFERENCED_ROW_2"
  ) {
    return res.status(409).json({
      success: false,
      message:
        "Cannot complete this operation because related records exist or the vendor is invalid",
    });
  }

  console.error(error);

  return res.status(500).json({
    success: false,
    message: "Internal server error",
  });
};

const getVendorId = (req) => {
  if (req.user.role !== "vendor") {
    return null;
  }

  const vendorId = Number(req.user.vendor_id);

  return Number.isSafeInteger(vendorId) && vendorId > 0 ? vendorId : null;
};

const checkVendorAccount = (req, res) => {
  if (req.user.role === "vendor" && getVendorId(req) === null) {
    res.status(403).json({
      success: false,
      message: "Vendor account is not properly linked",
    });

    return false;
  }

  return true;
};

const findLinkedProducts = async (categoryId) => {
  const [products] = await pool.execute(
    `SELECT product_id
     FROM products
     WHERE category_id = ?
     LIMIT 1`,
    [categoryId],
  );

  return products.length > 0;
};

// CREATE CATEGORY — ADMIN AND VENDOR
router.post(
  "/",
  authenticateUser,
  authorizeRole("admin", "vendor"),
  async (req, res) => {
    try {
      if (!checkVendorAccount(req, res)) return;

      const { name, description = "" } = req.body;

      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Category name is required",
        });
      }

      if (typeof description !== "string") {
        return res.status(400).json({
          success: false,
          message: "Description must be valid text",
        });
      }

      // Vendors can create categories only for themselves.
      // Admins must select the vendor.
      const vendorId =
        req.user.role === "vendor" ? getVendorId(req) : req.body.vendor_id;

      if (!isValidVendorId(vendorId)) {
        return res.status(400).json({
          success: false,
          message: "A valid vendor must be selected",
        });
      }

      const [vendors] = await pool.execute(
        "SELECT vendor_id FROM vendors WHERE vendor_id = ? LIMIT 1",
        [Number(vendorId)],
      );

      if (vendors.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Vendor not found",
        });
      }

      const category = await Category.create({
        name: name.trim(),
        description: description.trim(),
        vendor_id: Number(vendorId),
      });

      return res.status(201).json({
        success: true,
        message: "Category created successfully",
        category,
      });
    } catch (error) {
      handleError(res, error);
    }
  },
);

// GET CATEGORIES — ADMIN SEES ALL, VENDOR SEES OWN
router.get(
  "/",
  authenticateUser,
  authorizeRole("admin", "vendor"),
  async (req, res) => {
    try {
      if (!checkVendorAccount(req, res)) return;

      const vendorId = getVendorId(req);
      const categories = await Category.findAll(vendorId);

      return res.status(200).json({
        success: true,
        count: categories.length,
        categories,
      });
    } catch (error) {
      handleError(res, error);
    }
  },
);

// GET CATEGORY BY ID — CHECK VENDOR OWNERSHIP
router.get(
  "/:id",
  authenticateUser,
  authorizeRole("admin", "vendor"),
  async (req, res) => {
    try {
      if (!checkVendorAccount(req, res)) return;

      const { id } = req.params;

      if (!isValidId(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID",
        });
      }

      const category = await Category.findById(Number(id));

      if (!category) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }

      if (
        req.user.role === "vendor" &&
        Number(category.vendor_id) !== getVendorId(req)
      ) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }

      return res.status(200).json({
        success: true,
        category,
      });
    } catch (error) {
      handleError(res, error);
    }
  },
);

// UPDATE CATEGORY — ADMIN AND OWNER VENDOR
router.put(
  "/:id",
  authenticateUser,
  authorizeRole("admin", "vendor"),
  async (req, res) => {
    try {
      if (!checkVendorAccount(req, res)) return;

      const { id } = req.params;

      if (!isValidId(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID",
        });
      }

      const categoryId = Number(id);
      const existingCategory = await Category.findById(categoryId);

      if (!existingCategory) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }

      // Vendors can update only their own categories.
      if (
        req.user.role === "vendor" &&
        Number(existingCategory.vendor_id) !== getVendorId(req)
      ) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }

      const { name, description } = req.body;

      const updatedName = name === undefined ? existingCategory.name : name;

      const updatedDescription =
        description === undefined
          ? existingCategory.description || ""
          : description;

      if (typeof updatedName !== "string" || !updatedName.trim()) {
        return res.status(400).json({
          success: false,
          message: "Category name is required",
        });
      }

      if (typeof updatedDescription !== "string") {
        return res.status(400).json({
          success: false,
          message: "Description must be valid text",
        });
      }

      let updatedVendorId = Number(existingCategory.vendor_id);

      // Only admins can change category ownership.
      if (req.user.role === "admin") {
        updatedVendorId =
          req.body.vendor_id === undefined
            ? updatedVendorId
            : req.body.vendor_id;

        if (!isValidVendorId(updatedVendorId)) {
          return res.status(400).json({
            success: false,
            message: "A valid vendor must be selected",
          });
        }

        const [vendors] = await pool.execute(
          "SELECT vendor_id FROM vendors WHERE vendor_id = ? LIMIT 1",
          [Number(updatedVendorId)],
        );

        if (vendors.length === 0) {
          return res.status(404).json({
            success: false,
            message: "Vendor not found",
          });
        }
      } else if (req.body.vendor_id !== undefined) {
        // Reject attempts by vendors to change category ownership.
        if (Number(req.body.vendor_id) !== getVendorId(req)) {
          return res.status(403).json({
            success: false,
            message: "You cannot change category ownership",
          });
        }
      }

      // Prevent reassignment when products are linked.
      if (Number(updatedVendorId) !== Number(existingCategory.vendor_id)) {
        const hasLinkedProducts = await findLinkedProducts(categoryId);

        if (hasLinkedProducts) {
          return res.status(409).json({
            success: false,
            message:
              "Cannot reassign this category because products are linked to it. Reassign or remove those products first.",
          });
        }
      }

      const category = await Category.update(categoryId, {
        name: updatedName.trim(),
        description: updatedDescription.trim(),
        vendor_id: Number(updatedVendorId),
      });

      return res.status(200).json({
        success: true,
        message: "Category updated successfully",
        category,
      });
    } catch (error) {
      handleError(res, error);
    }
  },
);

// DELETE CATEGORY — ADMIN AND OWNER VENDOR
router.delete(
  "/:id",
  authenticateUser,
  authorizeRole("admin", "vendor"),
  async (req, res) => {
    try {
      if (!checkVendorAccount(req, res)) return;

      const { id } = req.params;

      if (!isValidId(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID",
        });
      }

      const categoryId = Number(id);
      const category = await Category.findById(categoryId);

      if (!category) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }

      // Vendors can delete only their own categories.
      if (
        req.user.role === "vendor" &&
        Number(category.vendor_id) !== getVendorId(req)
      ) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }

      const hasLinkedProducts = await findLinkedProducts(categoryId);

      if (hasLinkedProducts) {
        return res.status(409).json({
          success: false,
          message:
            "Cannot delete this category because products are linked to it",
        });
      }

      await Category.delete(categoryId);

      return res.status(200).json({
        success: true,
        message: "Category deleted successfully",
      });
    } catch (error) {
      handleError(res, error);
    }
  },
);

module.exports = router;
