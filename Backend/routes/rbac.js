const express = require("express");
const mongoose = require("mongoose");
const { Permission, Role, RolePermission, User } = require("../models");
const { requireAuth } = require("../middleware/auth");
const { requirePermission } = require("../middleware/rbac");
const { invalidateRolePermissions } = require("../utils/rbacCache");
const { emitToUsers } = require("../utils/sseBus");
const { logger } = require("../utils/logger");

const router = express.Router();

router.use(requireAuth, requirePermission("rbac:manage"));

function normalizeRoleCode(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// GET /api/rbac/permissions
router.get("/permissions", async (req, res) => {
  try {
    const permissions = await Permission.find({ isActive: true })
      .sort({ resource: 1, action: 1 })
      .lean();
    return res.json({ permissions });
  } catch (err) {
    logger.error("Failed to list permissions", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Failed to load permissions" });
  }
});

// GET /api/rbac/roles
router.get("/roles", async (req, res) => {
  try {
    const roles = await Role.find({ isDeleted: { $ne: true } })
      .sort({ isSystem: -1, name: 1 })
      .lean();

    const roleIds = roles.map((r) => r._id);
    const mappings = await RolePermission.find({ roleId: { $in: roleIds } })
      .populate({
        path: "permissionId",
        match: { isActive: true },
        select: "_id key resource action description",
      })
      .lean();

    const permsByRole = new Map();
    for (const m of mappings) {
      if (!m.permissionId) continue;
      const rid = String(m.roleId);
      if (!permsByRole.has(rid)) permsByRole.set(rid, []);
      permsByRole.get(rid).push(m.permissionId);
    }

    const enriched = roles.map((role) => {
      const perms = permsByRole.get(String(role._id)) || [];
      return {
        ...role,
        permissionCount: perms.length,
        permissions: perms.map((p) => ({
          _id: p._id,
          key: p.key,
          resource: p.resource,
          action: p.action,
          description: p.description,
        })),
        permissionIds: perms.map((p) => String(p._id)),
        permissionKeys: perms.map((p) => p.key),
      };
    });

    return res.json({ roles: enriched });
  } catch (err) {
    logger.error("Failed to list roles", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Failed to load roles" });
  }
});

// POST /api/rbac/roles
router.post("/roles", async (req, res) => {
  try {
    const { code, name, description, isActive } = req.body || {};
    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ message: "Role name is required" });
    }

    const resolvedCode = normalizeRoleCode(code || name);
    if (!resolvedCode) {
      return res.status(400).json({ message: "Valid role code is required" });
    }

    const existing = await Role.findOne({
      code: resolvedCode,
      isDeleted: { $ne: true },
    })
      .select("_id")
      .lean();
    if (existing) {
      return res.status(409).json({ message: `Role code '${resolvedCode}' already exists` });
    }

    const role = await Role.create({
      code: resolvedCode,
      name: name.trim(),
      description: typeof description === "string" ? description.trim() : "",
      isSystem: false,
      isActive: typeof isActive === "boolean" ? isActive : true,
      isDeleted: false,
    });

    logger.audit("rbac.role_created", req, { roleId: String(role._id), code: role.code });
    return res.status(201).json({ role });
  } catch (err) {
    logger.error("Failed to create role", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Failed to create role" });
  }
});

// PATCH /api/rbac/roles/:id
router.patch("/roles/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid role id" });
    }

    const role = await Role.findOne({ _id: id, isDeleted: { $ne: true } });
    if (!role) {
      return res.status(404).json({ message: "Role not found" });
    }

    const { name, description, isActive } = req.body || {};
    if (typeof name === "string") {
      if (!name.trim()) {
        return res.status(400).json({ message: "Role name cannot be empty" });
      }
      role.name = name.trim();
    }
    if (typeof description === "string") {
      role.description = description.trim();
    }
    if (typeof isActive === "boolean") {
      if (!isActive && role.code === "super_admin") {
        return res.status(400).json({ message: "Super Admin role cannot be disabled" });
      }
      role.isActive = isActive;
    }

    await role.save();
    invalidateRolePermissions(role._id);

    logger.audit("rbac.role_updated", req, { roleId: String(role._id), code: role.code });
    return res.json({ role });
  } catch (err) {
    logger.error("Failed to update role", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Failed to update role" });
  }
});

// DELETE /api/rbac/roles/:id
router.delete("/roles/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid role id" });
    }

    const role = await Role.findOne({ _id: id, isDeleted: { $ne: true } });
    if (!role) {
      return res.status(404).json({ message: "Role not found" });
    }

    if (role.isSystem) {
      return res.status(400).json({ message: "System roles cannot be deleted" });
    }

    role.isDeleted = true;
    role.isActive = false;
    await role.save();
    invalidateRolePermissions(role._id);

    logger.audit("rbac.role_deleted", req, { roleId: String(role._id), code: role.code });
    return res.json({ message: "Role deleted", role });
  } catch (err) {
    logger.error("Failed to delete role", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Failed to delete role" });
  }
});

// PUT /api/rbac/roles/:id/permissions
router.put("/roles/:id/permissions", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid role id" });
    }

    const role = await Role.findOne({ _id: id, isDeleted: { $ne: true } });
    if (!role) {
      return res.status(404).json({ message: "Role not found" });
    }

    const { permissionIds, permissionKeys } = req.body || {};
    let permissions = [];

    if (Array.isArray(permissionIds)) {
      const validIds = permissionIds.filter((pid) => mongoose.Types.ObjectId.isValid(pid));
      if (validIds.length !== permissionIds.length) {
        return res.status(400).json({ message: "One or more permissionIds are invalid" });
      }
      if (validIds.length > 0) {
        permissions = await Permission.find({
          _id: { $in: validIds },
          isActive: true,
        })
          .select("_id key")
          .lean();
      }
    } else if (Array.isArray(permissionKeys)) {
      const keys = permissionKeys
        .map((k) => String(k || "").trim())
        .filter(Boolean);
      if (keys.length > 0) {
        permissions = await Permission.find({
          key: { $in: keys },
          isActive: true,
        })
          .select("_id key")
          .lean();
      }
    } else {
      return res.status(400).json({
        message: "permissionIds or permissionKeys array is required",
      });
    }

    await RolePermission.deleteMany({ roleId: role._id });

    if (permissions.length > 0) {
      const docs = permissions.map((p) => ({
        roleId: role._id,
        permissionId: p._id,
        grantedBy: req.user.userId,
      }));
      await RolePermission.insertMany(docs);
    }

    invalidateRolePermissions(role._id);

    const activeUsers = await User.find({
      roleId: role._id,
      isActive: true,
      isDeleted: { $ne: true },
    })
      .select("_id")
      .lean();

    emitToUsers(
      activeUsers.map((u) => u._id),
      "rbac_update",
      { roleId: String(role._id) }
    );

    logger.audit("rbac.role_permissions_updated", req, {
      roleId: String(role._id),
      code: role.code,
      permissionCount: permissions.length,
    });

    return res.json({
      message: "Role permissions updated",
      roleId: String(role._id),
      permissionCount: permissions.length,
      permissionIds: permissions.map((p) => String(p._id)),
      permissionKeys: permissions.map((p) => p.key),
    });
  } catch (err) {
    logger.error("Failed to update role permissions", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Failed to update role permissions" });
  }
});

// PATCH /api/rbac/users/:id/role
router.patch("/users/:id/role", async (req, res) => {
  try {
    const { id } = req.params;
    const { roleId } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid user id" });
    }
    if (!mongoose.Types.ObjectId.isValid(roleId)) {
      return res.status(400).json({ message: "Invalid roleId" });
    }

    const [user, role] = await Promise.all([
      User.findOne({ _id: id, isDeleted: { $ne: true } }),
      Role.findOne({ _id: roleId, isActive: true, isDeleted: { $ne: true } }),
    ]);

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    if (!role) {
      return res.status(404).json({ message: "Active role not found" });
    }

    user.roleId = role._id;
    await user.save();

    invalidateRolePermissions(role._id);
    emitToUsers([String(user._id)], "rbac_update", {
      userId: String(user._id),
      roleId: String(role._id),
    });

    logger.audit("rbac.user_role_assigned", req, {
      targetUserId: String(user._id),
      roleId: String(role._id),
      roleCode: role.code,
    });

    return res.json({
      message: "User role updated",
      user: {
        id: user._id,
        sapId: user.sapId,
        roleId: role._id,
      },
    });
  } catch (err) {
    logger.error("Failed to assign user role", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Failed to assign user role" });
  }
});

module.exports = router;
