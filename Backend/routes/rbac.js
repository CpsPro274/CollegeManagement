const express = require("express");
const mongoose = require("mongoose");
const { Permission, Role, RolePermission, User } = require("../models");
const {
  PORTALS,
  PORTAL_KEYS,
  PORTAL_LABELS,
  PORTAL_PERMISSION_KEYS,
  isValidPortal,
  isPermissionAllowedInPortal,
  inferLegacyPortalsForRole,
} = require("../models/constants");
const { requireAuth } = require("../middleware/auth");
const { requirePermission } = require("../middleware/rbac");
const { invalidateRolePermissions } = require("../utils/rbacCache");
const { emitToUsers } = require("../utils/sseBus");
const { logger } = require("../utils/logger");

const router = express.Router();

router.use(requireAuth, requirePermission("rbac:manage", "admin"));

function normalizeRoleCode(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function buildPortalsMetadata() {
  return {
    portals: PORTALS.map((portal) => ({
      ...portal,
      permissionKeys: [...PORTAL_PERMISSION_KEYS[portal.key]],
    })),
    portalLabels: { ...PORTAL_LABELS },
    portalPermissionKeys: Object.fromEntries(
      PORTAL_KEYS.map((portal) => [portal, [...PORTAL_PERMISSION_KEYS[portal]]])
    ),
  };
}

function createEmptyPortalBuckets() {
  return { student: [], faculty: [], admin: [] };
}

function summarizeRoleMappings(role, mappings) {
  const portalPermissions = createEmptyPortalBuckets();
  const portalPermissionIds = createEmptyPortalBuckets();
  const portalSeen = {
    student: new Set(),
    faculty: new Set(),
    admin: new Set(),
  };
  const uniquePerms = new Map();

  const legacyKeys = [];
  for (const m of mappings) {
    if (!m.permissionId || isValidPortal(m.portal)) continue;
    legacyKeys.push(m.permissionId.key);
  }

  for (const m of mappings) {
    const p = m.permissionId;
    if (!p) continue;
    const pid = String(p._id);
    if (!uniquePerms.has(pid)) {
      uniquePerms.set(pid, {
        _id: p._id,
        key: p.key,
        resource: p.resource,
        action: p.action,
        description: p.description,
      });
    }

    const targetPortals = isValidPortal(m.portal)
      ? isPermissionAllowedInPortal(m.portal, p.key)
        ? [m.portal]
        : []
      : inferLegacyPortalsForRole(role.code, p.key, legacyKeys);

    for (const portal of targetPortals) {
      if (portalSeen[portal].has(pid)) continue;
      portalSeen[portal].add(pid);
      portalPermissions[portal].push(p.key);
      portalPermissionIds[portal].push(pid);
    }
  }

  const permsList = Array.from(uniquePerms.values());
  const portals = PORTAL_KEYS.filter((portal) => portalPermissions[portal].length > 0);

  return {
    portals,
    portalPermissions,
    portalPermissionIds,
    permissionCount: permsList.length,
    permissions: permsList,
    permissionIds: permsList.map((p) => String(p._id)),
    permissionKeys: permsList.map((p) => p.key),
  };
}

async function resolvePermissionsInput(items, fieldLabel) {
  if (!Array.isArray(items)) {
    const err = new Error(`${fieldLabel} must be an array`);
    err.statusCode = 400;
    throw err;
  }
  if (items.length === 0) return [];

  const idSet = new Set();
  const keySet = new Set();
  for (const raw of items) {
    const val = String(raw || "").trim();
    if (!val) {
      const err = new Error(`Empty value in ${fieldLabel}`);
      err.statusCode = 400;
      throw err;
    }
    if (mongoose.Types.ObjectId.isValid(val)) {
      idSet.add(val);
    } else if (val.includes(":")) {
      keySet.add(val.toLowerCase());
    } else {
      const err = new Error(`Invalid permission identifier '${val}' in ${fieldLabel}`);
      err.statusCode = 400;
      throw err;
    }
  }

  const orFilters = [];
  if (idSet.size > 0) orFilters.push({ _id: { $in: Array.from(idSet) } });
  if (keySet.size > 0) orFilters.push({ key: { $in: Array.from(keySet) } });

  const docs = await Permission.find({ isActive: true, $or: orFilters })
    .select("_id key")
    .lean();

  const deduped = new Map();
  for (const doc of docs) {
    deduped.set(String(doc._id), doc);
  }
  return Array.from(deduped.values());
}

function validatePortalPermissions(portal, permissions) {
  const disallowed = permissions.filter((p) => !isPermissionAllowedInPortal(portal, p.key));
  if (disallowed.length > 0) {
    const err = new Error(
      `Permissions not valid for ${portal} portal: ${disallowed.map((p) => p.key).join(", ")}`
    );
    err.statusCode = 400;
    throw err;
  }
}

async function preserveUntouchedLegacyRolePermissions(role, portalsToReplace, grantedBy) {
  const legacyDocs = await RolePermission.find({
    roleId: role._id,
    portal: { $nin: PORTAL_KEYS },
  })
    .populate({
      path: "permissionId",
      match: { isActive: true },
      select: "_id key",
    })
    .lean();

  if (legacyDocs.length === 0) return;

  const legacyKeys = legacyDocs.map((d) => d.permissionId?.key).filter(Boolean);
  const preserveOps = [];
  for (const doc of legacyDocs) {
    if (!doc.permissionId) continue;
    const targets = inferLegacyPortalsForRole(role.code, doc.permissionId.key, legacyKeys);
    for (const targetPortal of targets) {
      if (portalsToReplace.includes(targetPortal)) continue;
      preserveOps.push({
        updateOne: {
          filter: {
            roleId: role._id,
            permissionId: doc.permissionId._id,
            portal: targetPortal,
          },
          update: {
            $setOnInsert: {
              roleId: role._id,
              permissionId: doc.permissionId._id,
              portal: targetPortal,
              grantedBy: doc.grantedBy || grantedBy || null,
            },
          },
          upsert: true,
        },
      });
    }
  }

  if (preserveOps.length > 0) {
    await RolePermission.bulkWrite(preserveOps);
  }
}

async function findUsersAffectedByRole(role) {
  const queryConditions = [{ roleId: role._id }];
  if (role.code === "student" || role.code === "faculty") {
    queryConditions.push({
      $and: [
        { $or: [{ roleId: null }, { roleId: { $exists: false } }] },
        { role: role.code },
      ],
    });
  } else if (role.code === "super_admin") {
    queryConditions.push({
      $and: [
        { $or: [{ roleId: null }, { roleId: { $exists: false } }] },
        { role: "admin", $or: [{ adminType: "super_admin" }, { adminType: null }] },
      ],
    });
  } else if (
    role.code === "org_admin" ||
    role.code === "institute_admin" ||
    role.code === "college_admin"
  ) {
    queryConditions.push({
      $and: [
        { $or: [{ roleId: null }, { roleId: { $exists: false } }] },
        { role: "admin", adminType: role.code },
      ],
    });
  }

  return User.find({
    isActive: true,
    isDeleted: { $ne: true },
    $or: queryConditions,
  })
    .select("_id")
    .lean();
}

// GET /api/rbac/permissions
router.get("/permissions", async (req, res) => {
  try {
    const permissions = await Permission.find({ isActive: true })
      .sort({ resource: 1, action: 1 })
      .lean();
    return res.json({ permissions, ...buildPortalsMetadata() });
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

    const mappingsByRole = new Map();
    for (const m of mappings) {
      if (!m.permissionId) continue;
      const rid = String(m.roleId);
      if (!mappingsByRole.has(rid)) mappingsByRole.set(rid, []);
      mappingsByRole.get(rid).push(m);
    }

    const enriched = roles.map((role) => ({
      ...role,
      ...summarizeRoleMappings(role, mappingsByRole.get(String(role._id)) || []),
    }));

    return res.json({ roles: enriched, ...buildPortalsMetadata() });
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

    const body = req.body || {};
    const { portal, portalPermissions, permissionIds, permissionKeys } = body;
    const portalUpdates = new Map(); // portal -> Array<{ _id, key }>
    let updatedPortal = null;
    let isLegacyFlatUpdate = false;

    if (portal !== undefined) {
      if (!isValidPortal(portal)) {
        return res.status(400).json({
          message: `Invalid portal '${portal}'. Expected one of: ${PORTAL_KEYS.join(", ")}`,
        });
      }
      const rawItems = Array.isArray(permissionIds) ? permissionIds : permissionKeys;
      if (!Array.isArray(rawItems)) {
        return res.status(400).json({
          message: "permissionIds or permissionKeys array is required when portal is specified",
        });
      }
      const resolved = await resolvePermissionsInput(
        rawItems,
        Array.isArray(permissionIds) ? "permissionIds" : "permissionKeys"
      );
      validatePortalPermissions(portal, resolved);
      portalUpdates.set(portal, resolved);
      updatedPortal = portal;
    } else if (portalPermissions !== undefined) {
      if (!portalPermissions || typeof portalPermissions !== "object" || Array.isArray(portalPermissions)) {
        return res.status(400).json({
          message: "portalPermissions must be an object keyed by portal",
        });
      }
      const entries = Object.entries(portalPermissions);
      if (entries.length === 0) {
        return res.status(400).json({
          message: "portalPermissions must include at least one portal",
        });
      }
      for (const [portalKey, rawItems] of entries) {
        if (!isValidPortal(portalKey)) {
          return res.status(400).json({
            message: `Invalid portal '${portalKey}'. Expected one of: ${PORTAL_KEYS.join(", ")}`,
          });
        }
        const resolved = await resolvePermissionsInput(rawItems, `portalPermissions.${portalKey}`);
        validatePortalPermissions(portalKey, resolved);
        portalUpdates.set(portalKey, resolved);
      }
    } else if (Array.isArray(permissionIds) || Array.isArray(permissionKeys)) {
      isLegacyFlatUpdate = true;
      const rawItems = Array.isArray(permissionIds) ? permissionIds : permissionKeys;
      const resolved = await resolvePermissionsInput(
        rawItems,
        Array.isArray(permissionIds) ? "permissionIds" : "permissionKeys"
      );
      const resolvedKeys = resolved.map((p) => p.key);
      for (const pKey of PORTAL_KEYS) {
        portalUpdates.set(pKey, []);
      }
      for (const perm of resolved) {
        const targets = inferLegacyPortalsForRole(role.code, perm.key, resolvedKeys);
        for (const targetPortal of targets) {
          portalUpdates.get(targetPortal).push(perm);
        }
      }
    } else {
      return res.status(400).json({
        message: "Provide { portal, permissionIds } or { portalPermissions } to update role permissions",
      });
    }

    if (role.code === "super_admin" && portalUpdates.has("admin")) {
      const adminPerms = portalUpdates.get("admin") || [];
      if (!adminPerms.some((p) => p.key === "rbac:manage")) {
        return res.status(400).json({
          message: "rbac:manage permission is locked for Super Admin in the Admin Portal",
        });
      }
    }

    const portalsToReplace = Array.from(portalUpdates.keys());
    if (isLegacyFlatUpdate) {
      await RolePermission.deleteMany({ roleId: role._id });
    } else {
      await preserveUntouchedLegacyRolePermissions(role, portalsToReplace, req.user.userId);
      await RolePermission.deleteMany({
        roleId: role._id,
        $or: [{ portal: { $in: portalsToReplace } }, { portal: { $nin: PORTAL_KEYS } }],
      });
    }

    const docsToInsert = [];
    for (const [targetPortal, perms] of portalUpdates.entries()) {
      const seenIds = new Set();
      for (const perm of perms) {
        const pid = String(perm._id);
        if (seenIds.has(pid)) continue;
        seenIds.add(pid);
        docsToInsert.push({
          roleId: role._id,
          permissionId: perm._id,
          portal: targetPortal,
          grantedBy: req.user.userId,
        });
      }
    }

    if (docsToInsert.length > 0) {
      await RolePermission.insertMany(docsToInsert);
    }

    invalidateRolePermissions(role._id);

    const updatedMappings = await RolePermission.find({ roleId: role._id })
      .populate({
        path: "permissionId",
        match: { isActive: true },
        select: "_id key resource action description",
      })
      .lean();
    const summary = summarizeRoleMappings(role, updatedMappings);

    const activeUsers = await findUsersAffectedByRole(role);

    emitToUsers(
      activeUsers.map((u) => u._id),
      "rbac_update",
      {
        roleId: String(role._id),
        ...(updatedPortal ? { portal: updatedPortal } : {}),
      }
    );

    logger.audit("rbac.role_permissions_updated", req, {
      roleId: String(role._id),
      code: role.code,
      ...(updatedPortal ? { portal: updatedPortal } : { portals: portalsToReplace }),
      permissionCount: summary.permissionCount,
    });

    return res.json({
      message: "Role permissions updated",
      roleId: String(role._id),
      ...(updatedPortal ? { portal: updatedPortal } : {}),
      portals: summary.portals,
      portalPermissions: summary.portalPermissions,
      portalPermissionIds: summary.portalPermissionIds,
      permissionCount: summary.permissionCount,
      permissionIds: summary.permissionIds,
      permissionKeys: summary.permissionKeys,
    });
  } catch (err) {
    if (err?.statusCode === 400) {
      return res.status(400).json({ message: err.message });
    }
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
