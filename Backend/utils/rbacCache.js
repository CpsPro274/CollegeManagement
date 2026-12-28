const { Role, RolePermission } = require("../models");

const CACHE_TTL_MS = 60 * 1000;
const rolePermissionsCache = new Map(); // roleId (string) -> { permissions: Set<string>, expiresAt: number }

/**
 * Loads active permission keys for a roleId, caching the result for 60 seconds.
 * @param {string|import("mongoose").Types.ObjectId} roleId
 * @returns {Promise<Set<string>>}
 */
async function getPermissionsForRole(roleId) {
  if (!roleId) return new Set();
  const key = String(roleId);
  const now = Date.now();
  const cached = rolePermissionsCache.get(key);
  if (cached && cached.expiresAt > now) {
    return new Set(cached.permissions);
  }

  const role = await Role.findOne({
    _id: roleId,
    isActive: true,
    isDeleted: { $ne: true },
  })
    .select("_id")
    .lean();

  if (!role) {
    const empty = new Set();
    rolePermissionsCache.set(key, { permissions: empty, expiresAt: now + CACHE_TTL_MS });
    return new Set();
  }

  const mappings = await RolePermission.find({ roleId })
    .populate({
      path: "permissionId",
      match: { isActive: true },
      select: "key isActive",
    })
    .lean();

  const permissions = new Set();
  for (const mapping of mappings) {
    const perm = mapping.permissionId;
    if (perm && perm.isActive !== false && perm.key) {
      permissions.add(perm.key);
    }
  }

  rolePermissionsCache.set(key, {
    permissions,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });

  return new Set(permissions);
}

/**
 * Resolves effective roleId and permission set for a user, falling back to legacy role/adminType code.
 * @param {{ roleId?: any, role?: string, adminType?: string }} user
 * @returns {Promise<{ roleId: string|null, permissions: Set<string> }>}
 */
async function resolvePermissionsForUser(user) {
  if (!user) return { roleId: null, permissions: new Set() };

  let resolvedRoleId = user.roleId ? String(user.roleId) : null;
  if (!resolvedRoleId) {
    const fallbackCode = user.role === "admin" ? user.adminType || "super_admin" : user.role;
    if (fallbackCode) {
      const fallbackRole = await Role.findOne({
        code: fallbackCode,
        isActive: true,
        isDeleted: { $ne: true },
      })
        .select("_id")
        .lean();
      if (fallbackRole) {
        resolvedRoleId = String(fallbackRole._id);
      }
    }
  }

  const permissions = resolvedRoleId
    ? await getPermissionsForRole(resolvedRoleId)
    : new Set();

  return { roleId: resolvedRoleId, permissions };
}

/**
 * Evicts a single roleId from the RBAC permission cache.
 * @param {string|import("mongoose").Types.ObjectId} roleId
 */
function invalidateRolePermissions(roleId) {
  if (!roleId) return;
  rolePermissionsCache.delete(String(roleId));
}

/**
 * Clears the entire RBAC permission cache.
 */
function clearRbacCache() {
  rolePermissionsCache.clear();
}

module.exports = {
  getPermissionsForRole,
  resolvePermissionsForUser,
  invalidateRolePermissions,
  clearRbacCache,
};
