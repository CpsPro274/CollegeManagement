export const PORTALS = ["student", "faculty", "admin"];

export const PORTAL_LABELS = {
  student: "Student Portal",
  faculty: "Faculty Portal",
  admin: "Admin Portal",
};

export const PORTAL_HOME = {
  student: "/",
  faculty: "/",
  admin: "/admin",
};

const ROLE_DEFAULT_PERMISSIONS = {
  student: [
    "attendance:read",
    "ica:read",
    "tests:read",
    "tests:attempt",
    "timetable:read",
    "notifications:read",
    "notifications:update",
  ],
  faculty: [
    "attendance:read",
    "attendance:mark",
    "attendance:update",
    "attendance:notify",
    "ica:read",
    "ica:write",
    "tests:read",
    "tests:create",
    "tests:publish",
    "questions:read",
    "questions:write",
    "timetable:read",
    "notifications:read",
    "notifications:update",
  ],
  admin_sub: [
    "users:read",
    "users:manage",
    "hierarchy:read",
    "hierarchy:manage",
    "timetable:read",
    "timetable:manage",
    "attendance:read",
    "ica:read",
    "tests:read",
  ],
};

function hasPortalPermissionsMap(user) {
  return Boolean(
    user?.portalPermissions &&
      typeof user.portalPermissions === "object" &&
      PORTALS.some((p) => Array.isArray(user.portalPermissions[p]))
  );
}

/**
 * Return accessible portals in canonical order.
 * Prefers portalPermissions, falling back safely to portals or role.
 */
export function getUserPortals(user) {
  if (!user) return [];
  if (hasPortalPermissionsMap(user)) {
    return PORTALS.filter(
      (p) => Array.isArray(user.portalPermissions[p]) && user.portalPermissions[p].length > 0
    );
  }
  if (Array.isArray(user.portals)) {
    return PORTALS.filter((p) => user.portals.includes(p));
  }
  const rolePortal = user.role === "admin" ? "admin" : user.role;
  return PORTALS.includes(rolePortal) ? [rolePortal] : [];
}

function getEffectivePermissions(user) {
  if (!user) return null;
  if (Array.isArray(user.permissions)) {
    return user.permissions;
  }
  if (hasPortalPermissionsMap(user)) {
    return PORTALS.flatMap((p) =>
      Array.isArray(user.portalPermissions[p]) ? user.portalPermissions[p] : []
    );
  }
  if (user.role === "admin") {
    if ((user.adminType || "super_admin") === "super_admin") {
      return "*";
    }
    return ROLE_DEFAULT_PERMISSIONS.admin_sub;
  }
  return ROLE_DEFAULT_PERMISSIONS[user.role] || [];
}

function getPortalEffectivePermissions(user, portal) {
  if (!user || !portal || !PORTALS.includes(portal)) return [];
  if (hasPortalPermissionsMap(user)) {
    const perms = user.portalPermissions[portal];
    return Array.isArray(perms) ? perms : [];
  }
  if (Array.isArray(user.portals)) {
    if (!user.portals.includes(portal)) return [];
    if (Array.isArray(user.permissions)) return user.permissions;
    if (user.role === "admin" && (user.adminType || "super_admin") === "super_admin") {
      return "*";
    }
    return ROLE_DEFAULT_PERMISSIONS[portal === "admin" ? "admin_sub" : portal] || [];
  }
  const rolePortal = user.role === "admin" ? "admin" : user.role;
  if (portal !== rolePortal) return [];
  if (Array.isArray(user.permissions)) return user.permissions;
  if (user.role === "admin") {
    return (user.adminType || "super_admin") === "super_admin"
      ? "*"
      : ROLE_DEFAULT_PERMISSIONS.admin_sub;
  }
  return ROLE_DEFAULT_PERMISSIONS[user.role] || [];
}

function hasPermission(perms, permission) {
  if (perms === "*") return true;
  return Array.isArray(perms) && perms.includes(permission);
}

function hasAnyPermission(perms, permissions) {
  if (perms === "*") return true;
  return Array.isArray(perms) && permissions.some((p) => perms.includes(p));
}

/**
 * Check whether a user has a specific permission key.
 * Falls back to role defaults when user.permissions is not yet populated.
 */
export function can(user, permission) {
  if (!user || !permission) return false;
  return hasPermission(getEffectivePermissions(user), permission);
}

/**
 * Check whether a user has at least one of the given permission keys.
 */
export function canAny(user, permissions) {
  if (!user || !Array.isArray(permissions) || permissions.length === 0) return false;
  return hasAnyPermission(getEffectivePermissions(user), permissions);
}

/**
 * Check whether a user has a specific permission key in a given portal.
 */
export function canInPortal(user, permission, portal) {
  if (!user || !permission || !portal) return false;
  return hasPermission(getPortalEffectivePermissions(user, portal), permission);
}

/**
 * Check whether a user has at least one permission key in a given portal.
 */
export function canAnyInPortal(user, permissions, portal) {
  if (!user || !portal || !Array.isArray(permissions) || permissions.length === 0) {
    return false;
  }
  return hasAnyPermission(getPortalEffectivePermissions(user, portal), permissions);
}

/**
 * Declarative permission gate component.
 */
export function Can({ user, permission, anyOf, portal, fallback = null, children }) {
  const allowed = portal
    ? permission
      ? canInPortal(user, permission, portal)
      : Array.isArray(anyOf)
        ? canAnyInPortal(user, anyOf, portal)
        : false
    : permission
      ? can(user, permission)
      : Array.isArray(anyOf)
        ? canAny(user, anyOf)
        : false;
  return allowed ? children : fallback;
}
