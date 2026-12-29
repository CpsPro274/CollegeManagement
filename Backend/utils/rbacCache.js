const { Role, RolePermission } = require("../models");
const {
  PORTAL_KEYS,
  isValidPortal,
  isPermissionAllowedInPortal,
  inferLegacyPortalsForRole,
} = require("../models/constants");

const CACHE_TTL_MS = 60 * 1000;
const rolePermissionsCache = new Map(); // roleId (string) -> { portalPermissions, portals, permissions, expiresAt }

function createEmptyPortalPermissions() {
  return {
    student: new Set(),
    faculty: new Set(),
    admin: new Set(),
  };
}

function cloneRbacEntry(entry) {
  const portalPermissions = {
    student: new Set(entry?.portalPermissions?.student || []),
    faculty: new Set(entry?.portalPermissions?.faculty || []),
    admin: new Set(entry?.portalPermissions?.admin || []),
  };
  return {
    portalPermissions,
    portals: Array.isArray(entry?.portals) ? [...entry.portals] : [],
    permissions: new Set(entry?.permissions || []),
  };
}

/**
 * Loads portal-scoped and flat permission sets for a roleId, caching for 60 seconds.
 * @param {string|import("mongoose").Types.ObjectId} roleId
 * @returns {Promise<{ portalPermissions: { student: Set<string>, faculty: Set<string>, admin: Set<string> }, portals: string[], permissions: Set<string> }>}
 */
async function getPortalPermissionsForRole(roleId) {
  if (!roleId) return cloneRbacEntry(null);
  const key = String(roleId);
  const now = Date.now();
  const cached = rolePermissionsCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cloneRbacEntry(cached);
  }

  const role = await Role.findOne({
    _id: roleId,
    isActive: true,
    isDeleted: { $ne: true },
  })
    .select("_id code")
    .lean();

  if (!role) {
    const empty = cloneRbacEntry(null);
    rolePermissionsCache.set(key, { ...empty, expiresAt: now + CACHE_TTL_MS });
    return cloneRbacEntry(empty);
  }

  const mappings = await RolePermission.find({ roleId })
    .populate({
      path: "permissionId",
      match: { isActive: true },
      select: "key isActive",
    })
    .lean();

  const portalPermissions = createEmptyPortalPermissions();
  const legacyKeys = [];
  for (const mapping of mappings) {
    const perm = mapping.permissionId;
    if (!perm || perm.isActive === false || !perm.key) continue;
    if (!isValidPortal(mapping.portal)) {
      legacyKeys.push(perm.key);
    }
  }

  for (const mapping of mappings) {
    const perm = mapping.permissionId;
    if (!perm || perm.isActive === false || !perm.key) continue;
    if (isValidPortal(mapping.portal)) {
      if (isPermissionAllowedInPortal(mapping.portal, perm.key)) {
        portalPermissions[mapping.portal].add(perm.key);
      }
      continue;
    }
    const inferred = inferLegacyPortalsForRole(role.code, perm.key, legacyKeys);
    for (const portal of inferred) {
      portalPermissions[portal].add(perm.key);
    }
  }

  const permissions = new Set();
  const portals = [];
  for (const portal of PORTAL_KEYS) {
    if (portalPermissions[portal].size > 0) {
      portals.push(portal);
      for (const permKey of portalPermissions[portal]) {
        permissions.add(permKey);
      }
    }
  }

  const entry = { portalPermissions, portals, permissions };
  rolePermissionsCache.set(key, {
    ...entry,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });

  return cloneRbacEntry(entry);
}

/**
 * Loads flat active permission keys for a roleId, caching the result for 60 seconds.
 * @param {string|import("mongoose").Types.ObjectId} roleId
 * @returns {Promise<Set<string>>}
 */
async function getPermissionsForRole(roleId) {
  const { permissions } = await getPortalPermissionsForRole(roleId);
  return permissions;
}

/**
 * Resolves effective roleId, portalPermissions, portals, and flat permissions for a user,
 * falling back to legacy role/adminType code.
 * @param {{ roleId?: any, role?: string, adminType?: string }} user
 * @returns {Promise<{ roleId: string|null, portalPermissions: { student: Set<string>, faculty: Set<string>, admin: Set<string> }, portals: string[], permissions: Set<string> }>}
 */
async function resolvePermissionsForUser(user) {
  if (!user) return { roleId: null, ...cloneRbacEntry(null) };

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

  const resolved = resolvedRoleId
    ? await getPortalPermissionsForRole(resolvedRoleId)
    : cloneRbacEntry(null);

  return { roleId: resolvedRoleId, ...resolved };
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
  getPortalPermissionsForRole,
  getPermissionsForRole,
  resolvePermissionsForUser,
  invalidateRolePermissions,
  clearRbacCache,
};
